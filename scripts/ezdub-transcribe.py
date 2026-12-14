#!/usr/bin/env python3
"""EzDub — local auto-subtitles + speaker diarization (GTX 1650 Super friendly).

Pipeline (one process, models cached in --model-dir):

  1. faster-whisper (small ~500 MB / medium ~1.5 GB, int8 on GPU) transcribes
     the vocals track with a VAD filter. Language: auto | uk | en | ru.
     Whisper runs on CUDA when visible, otherwise CPU.
  2. Every whisper segment is embedded with a Wespeaker CAM++ voiceprint
     (~28 MB ONNX, always on CPU via sherpa-onnx — embeddings are cheap
     and this keeps whisper alone on the 4 GB GPU so nothing OOMs) and
     clustered with sklearn AgglomerativeClustering (cosine) into N speakers.
  3. Adjacent same-speaker segments with a small gap are merged so one
     replica line becomes one subtitle item.

Output: <outdir>/result.json
  {"language": "uk", "model": "medium", "speakers": 2,
   "segments": [{"start": 1.2, "end": 3.4, "speaker": "SPEAKER_00", "text": "..."}]}

Protocol — one JSON object per line on stdout (stderr carries logging):
  {"event": "progress", "progress": 0.0..1.0, "stage": "..."}
  {"event": "done", "result": "<abs path>", "language": "...", "speakers": N, "segments": M}
  {"event": "error", "message": "..."}

Usage:
  python3 ezdub-transcribe.py --input <vocals.wav> --outdir <dir> \\
      --model-dir <dir> [--device gpu|cpu] [--model small|medium] \\
      [--language auto|uk|en|ru] [--speakers 0..6]

  --speakers 0 means "auto" (up to 6 voices).
"""

import argparse
import json
import logging
import os
import sys
import traceback


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def progress(frac, stage):
    emit({"event": "progress", "progress": float(max(0.0, min(1.0, frac))), "stage": stage})


def fail(message):
    emit({"event": "error", "message": str(message)})
    sys.exit(1)


def force_stderr_logging():
    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
    root.addHandler(handler)
    root.setLevel(logging.WARNING)


logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
force_stderr_logging()

LANGS = ("auto", "uk", "en", "ru")
MODELS = ("small", "medium")
MERGE_GAP_SEC = 1.0
MERGE_MAX_CHARS = 300
MIN_SEGMENT_SEC = 0.3


def detect_cuda() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def transcribe(args, whisper_dir):
    from faster_whisper import WhisperModel

    use_cuda = args.device == "gpu" and detect_cuda()
    device = "cuda" if use_cuda else "cpu"
    compute = "int8_float16" if use_cuda else "int8"

    progress(0.03, f"Loading whisper-{args.model} ({device}, first run downloads weights)")
    model = WhisperModel(
        args.model,
        device=device,
        compute_type=compute,
        download_root=whisper_dir,
    )

    lang = None if args.language == "auto" else args.language
    progress(0.08, f"Transcribing ({'auto language' if lang is None else args.language})")
    segments_iter, info = model.transcribe(
        args.input,
        language=lang,
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
        condition_on_previous_text=True,
    )
    detected = (info.language or args.language) if args.language == "auto" else args.language
    duration = max(float(info.duration or 0.0), 0.001)

    raw = []
    for seg in segments_iter:
        text = (seg.text or "").strip()
        if text:
            raw.append(
                {
                    "start": float(seg.start),
                    "end": float(seg.end),
                    "text": text,
                    "nosp": float(getattr(seg, "no_speech_prob", 0.0) or 0.0),
                }
            )
        progress(0.08 + 0.57 * min(float(seg.end) / duration, 1.0), "Transcribing")

    # Drop likely non-speech leftovers, keep everything with real text.
    raw = [s for s in raw if not (s["nosp"] > 0.7 and len(s["text"]) < 12)]
    # Drop crumbs that only confuse the speaker clustering.
    raw = [s for s in raw if s["end"] - s["start"] >= MIN_SEGMENT_SEC or len(s["text"]) >= 8]
    for s in raw:
        s.pop("nosp", None)
    return raw, detected, device


SPEAKER_MODEL_URL = (
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
    "speaker-recongition-models/wespeaker_en_voxceleb_CAM++.onnx"
)
SPEAKER_MODEL_FILE = "wespeaker_en_voxceleb_CAM++.onnx"


def ensure_speaker_model(ecapa_dir):
    """Download the CAM++ voiceprint once into the model cache."""
    dest = os.path.join(ecapa_dir, SPEAKER_MODEL_FILE)
    if os.path.isfile(dest) and os.path.getsize(dest) > 1_000_000:
        return dest
    import urllib.request

    progress(0.67, "Downloading speaker model (first run, ~28 MB)")
    tmp = dest + ".part"
    try:
        req = urllib.request.Request(SPEAKER_MODEL_URL, headers={"User-Agent": "EzDub/1.0"})
        with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
            while True:
                buf = r.read(1 << 20)
                if not buf:
                    break
                f.write(buf)
        os.replace(tmp, dest)
    except Exception:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    return dest


def embed_segments(raw, ecapa_dir):
    """CAM++ voiceprint per segment (CPU, sherpa-onnx). Returns (vecs, idx) or None."""
    import numpy as np

    if len(raw) < 1:
        return None
    try:
        from faster_whisper.audio import decode_audio

        import sherpa_onnx
    except Exception as exc:
        raise RuntimeError(f"embedding backend not importable ({exc})")

    model_path = ensure_speaker_model(ecapa_dir)
    progress(0.68, "Loading speaker model (CAM++, CPU)")
    try:
        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=model_path, num_threads=2, provider="cpu"
        )
        extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
    except Exception as exc:
        raise RuntimeError(f"speaker model failed to load ({exc})")

    audio = decode_audio(args_input_global, sampling_rate=16000)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    sr = 16000

    vecs = []
    idx = []
    for i, s in enumerate(raw):
        a = max(0, int(s["start"] * sr))
        b = min(len(audio), int(s["end"] * sr))
        if b - a < int(0.4 * sr):
            continue  # too short to identify — inherits a neighbour's voice later
        chunk = audio[a:b].astype("float32")
        peak = float(abs(chunk).max()) if chunk.size else 0.0
        if peak < 1e-4:
            continue
        stream = extractor.create_stream()
        stream.accept_waveform(sr, chunk)
        emb = np.asarray(extractor.compute(stream), dtype="float32")
        n = float(np.linalg.norm(emb))
        if not np.isfinite(n) or n <= 0:
            continue
        vecs.append((emb / n).astype("float32"))
        idx.append(i)
        if i % 10 == 0:
            progress(0.72 + 0.1 * (i / max(len(raw), 1)), "Measuring voices")
    if not vecs:
        return None
    return vecs, idx


def cluster(vecs, idx, n_segments, want):
    import numpy as np
    from sklearn.cluster import AgglomerativeClustering

    X = np.stack(vecs)
    m = len(vecs)
    if m == 1 or want == 1:
        return {idx[0]: 0}
    if want >= 2:
        k = min(want, m)
        labels = AgglomerativeClustering(n_clusters=k, metric="cosine", linkage="average").fit_predict(X)
    else:
        labels = AgglomerativeClustering(
            n_clusters=None, metric="cosine", linkage="average", distance_threshold=0.55
        ).fit_predict(X)
        # Never explode into noise: cap auto mode at 6 voices.
        if len(set(labels.tolist())) > 6:
            labels = AgglomerativeClustering(n_clusters=6, metric="cosine", linkage="average").fit_predict(X)
    return dict(zip(idx, (int(v) for v in labels)))


def assign_and_merge(raw, by_idx):
    # Order voices by first appearance: SPEAKER_00 speaks first.
    order: dict[int, int] = {}
    for i, s in enumerate(raw):
        lab = by_idx.get(i)
        if lab is None:
            continue
        if lab not in order:
            order[lab] = len(order)
    # Short/silent crumbs inherit the nearest identified neighbour.
    for i, s in enumerate(raw):
        if i in by_idx:
            continue
        best = None
        for j in sorted(by_idx.keys(), key=lambda j: abs(j - i)):
            best = by_idx[j]
            break
        by_idx[i] = best if best is not None else 0
        if by_idx[i] not in order:
            order[by_idx[i]] = len(order)

    lab_to_name = {lab: f"SPEAKER_{k:02d}" for lab, k in order.items()}
    items = [
        {"start": s["start"], "end": s["end"], "speaker": lab_to_name[by_idx[i]], "text": s["text"]}
        for i, s in enumerate(raw)
    ]

    merged = []
    for it in items:
        prev = merged[-1] if merged else None
        if (
            prev
            and prev["speaker"] == it["speaker"]
            and it["start"] - prev["end"] <= MERGE_GAP_SEC
            and len(prev["text"]) + 1 + len(it["text"]) <= MERGE_MAX_CHARS
        ):
            prev["end"] = it["end"]
            prev["text"] = f"{prev['text']} {it['text']}"
        else:
            merged.append(dict(it))
    return merged


def main():
    global args_input_global
    parser = argparse.ArgumentParser(description="EzDub local subtitles + diarization")
    parser.add_argument("--input", required=True, help="input vocals audio (wav)")
    parser.add_argument("--outdir", required=True, help="directory for result.json")
    parser.add_argument("--model-dir", required=True, help="persistent model cache directory")
    parser.add_argument("--device", default="gpu", choices=("cpu", "gpu"))
    parser.add_argument("--model", default="medium", choices=MODELS)
    parser.add_argument("--language", default="auto", choices=LANGS)
    parser.add_argument("--speakers", type=int, default=0, help="0=auto, 1..6 fixed")
    args = parser.parse_args()

    if not os.path.isfile(args.input):
        fail(f"Input file not found: {args.input}")
    if args.model not in MODELS:
        fail(f"Unknown model '{args.model}' (small|medium).")
    if args.language not in LANGS:
        fail(f"Unknown language '{args.language}' (auto|uk|en|ru).")
    if not 0 <= args.speakers <= 6:
        fail("--speakers must be 0 (auto) or 1..6.")

    if args.device == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    os.makedirs(args.outdir, exist_ok=True)
    os.makedirs(args.model_dir, exist_ok=True)
    whisper_dir = os.path.join(args.model_dir, "whisper")
    ecapa_dir = os.path.join(args.model_dir, "ecapa")
    os.makedirs(whisper_dir, exist_ok=True)
    os.makedirs(ecapa_dir, exist_ok=True)
    args_input_global = args.input

    try:
        raw, detected, device = transcribe(args, whisper_dir)
        if not raw:
            fail("No speech recognized in this audio — try another language or a louder vocals track.")
        progress(0.66, f"Recognized {len(raw)} lines — measuring voices")

        emb = embed_segments(raw, ecapa_dir)
        progress(0.84, "Grouping voices")
        if emb is None:
            by_idx = {i: 0 for i in range(len(raw))}
        else:
            vecs, idx = emb
            by_idx = cluster(vecs, idx, len(raw), args.speakers)

        merged = assign_and_merge(raw, by_idx)
        speakers = len({m["speaker"] for m in merged})

        result = {
            "language": detected,
            "model": args.model,
            "device": device,
            "speakers": speakers,
            "segments": [
                {"start": round(m["start"], 3), "end": round(m["end"], 3), "speaker": m["speaker"], "text": m["text"]}
                for m in merged
            ],
        }
        out = os.path.join(args.outdir, "result.json")
        with open(out, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)

        progress(0.99, "Done")
        emit(
            {
                "event": "done",
                "result": os.path.abspath(out),
                "language": detected,
                "speakers": speakers,
                "segments": len(merged),
            }
        )
    except SystemExit:
        raise
    except Exception as exc:
        detail = traceback.format_exc(limit=6)
        fail(f"{exc}\n{detail}")


if __name__ == "__main__":
    main()
