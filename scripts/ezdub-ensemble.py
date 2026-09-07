#!/usr/bin/env python3
"""EzDub — "Maximum" tier separation: two neural networks working together.

Pipeline (the second network removes what the first one left behind):

  1. Kim Mel-Band Roformer  (vocals_mel_band_roformer.ckpt, by Kimberley Jensen)
       pass 1 on the full mix      -> vocals_1 + instrumental_1
  2. BS-Roformer ViperX-1297 (model_bs_roformer_ep_317_sdr_12.9755.ckpt)
       pass 2 on instrumental_1    -> residual vocals + instrumental_2
       (instrumental_2 is the final, cleanest accompaniment — the leftover
        leaked vocals that survived pass 1 are finally removed)
  3. final vocals = mix - instrumental_2
     final accompaniment = instrumental_2

Each network runs in its OWN child process (`--internal-pass 1|2`): the model
is loaded, used and released before the next one starts, so peak memory is
one model + the runtime instead of both models at once (important on smaller
hosts). The parent process orchestrates and never imports torch itself.

Models run through the `audio-separator` package, which downloads them
automatically into --model-dir on first use (~913 MB + ~640 MB) and picks the
GPU automatically when PyTorch CUDA is available. The caller can force CPU by
setting CUDA_VISIBLE_DEVICES="" in the environment.

Protocol — one JSON object per line on stdout (stderr carries python logging):
  {"event": "progress", "progress": 0.0..1.0, "stage": "Pass 1 of 2 — ..."}
  {"event": "done", "vocals": "<abs path>", "accompaniment": "<abs path>"}
  {"event": "error", "message": "..."}

Usage:
  python3 ezdub-ensemble.py --input <audio> --outdir <dir> \
      --model-dir <dir> [--device cpu|gpu]
"""

import argparse
import json
import logging
import os
import shutil
import subprocess
import sys
import traceback

# ---------------------------------------------------------------------------
# JSON-lines progress protocol (stdout stays pure JSON; logging goes to stderr)
# ---------------------------------------------------------------------------

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def progress(frac, stage):
    emit({"event": "progress", "progress": float(max(0.0, min(1.0, frac))), "stage": stage})

def fail(message):
    emit({"event": "error", "message": str(message)})
    sys.exit(1)

def force_stderr_logging():
    """Every logging handler goes to stderr so stdout stays machine-readable."""
    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
    root.addHandler(handler)
    root.setLevel(logging.WARNING)

# Set BEFORE importing audio_separator (it may configure logging on import).
logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
force_stderr_logging()

KIM_MODEL = "vocals_mel_band_roformer.ckpt"
BS_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"

# ---------------------------------------------------------------------------
# Pass workers (run in child processes; each loads ONE network)
# ---------------------------------------------------------------------------

def read_audio(path):
    import soundfile as sf

    data, sr = sf.read(path, always_2d=True, dtype="float32")
    return data, sr

def resolve_stems(output_files, custom_vocals, custom_instrumental):
    """Pick the vocals/instrumental output paths deterministically.

    audio-separator renames an output to "<custom_name>.<ext>" when the
    model's stem name matches a custom_output_names key, otherwise the
    default name is "<input>_(<Stem>)_<model>.<ext>". Vocal models use
    either (Vocals, Instrumental) or (Vocals, Other) as stem pairs.
    """
    vocals = None
    instrumental = None
    for p in output_files:
        lower = os.path.basename(p).lower()
        if lower.startswith(custom_vocals.lower()):
            vocals = p
        elif lower.startswith(custom_instrumental.lower()):
            instrumental = p
    if vocals is None or instrumental is None:
        # fallback: inspect the parenthesised stem token (the model name can
        # itself contain "vocals", so only the "_(stem)" token is reliable)
        instrumental_tokens = ("_(instrumental)", "_(other)", "_(karaoke)", "_(inst)", "_(no_vocals)")
        for p in output_files:
            lower = os.path.basename(p).lower()
            if vocals is None and "_(vocals)" in lower:
                vocals = p
            elif instrumental is None and any(tok in lower for tok in instrumental_tokens):
                instrumental = p
    return vocals, instrumental

def device_note():
    try:
        import torch

        if torch.cuda.is_available():
            return f"CUDA ({torch.cuda.get_device_name(0)})"
        return "CPU"
    except Exception:  # noqa: BLE001 — torch presence is audio-separator's business
        return "CPU"

def run_pass(args):
    """One neural network pass: load model, separate, exit (frees all memory)."""
    force_stderr_logging()
    if args.device == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""

    try:
        from audio_separator.separator import Separator
    except Exception as exc:  # noqa: BLE001 — report any import failure cleanly
        fail(
            "The audio-separator package on this host is not importable "
            f"(import error: {exc}). The base pip install lacks onnxruntime "
            "(audio_separator.separator imports it unconditionally, but pip "
            "only installs it as the [cpu] extra). Fix: re-enter `nix develop` "
            "with the updated flake.nix (it auto-installs missing packages), "
            "or run: pip install 'audio-separator[cpu]' in the project .venv."
        )
    force_stderr_logging()  # the package may have installed handlers on import

    is_kim = args.internal_pass == 1
    model = KIM_MODEL if is_kim else BS_MODEL
    work = os.path.join(args.outdir, "ensemble-pass1" if is_kim else "ensemble-pass2")
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work, exist_ok=True)

    voc_name = "pass1_vocals" if is_kim else "pass2_residual_vocals"
    instr_name = "pass1_instrumental" if is_kim else "pass2_instrumental"

    try:
        label = "Kim Mel-Band Roformer" if is_kim else "BS-Roformer ViperX-1297"
        size = "~913 MB" if is_kim else "~640 MB"
        progress(0.05, f"Loading network {1 if is_kim else 2} of 2 — {label} (first run downloads {size} of weights)")
        separator = Separator(
            output_dir=work,
            model_file_dir=args.model_dir,
            output_format="WAV",
        )
        separator.load_model(model_filename=model)

        progress(0.2, f"Separating with {label} ({device_note()})")
        outputs = separator.separate(
            args.input,
            {
                "Vocals": voc_name,
                "Instrumental": instr_name,
                # some vocal models (Kim Mel-Band Roformer) name the
                # accompaniment stem "Other" instead of "Instrumental"
                "Other": instr_name,
            },
        )
        # separate() returns bare basenames relative to output_dir
        outputs = [p if os.path.isabs(p) else os.path.join(work, p) for p in outputs]
        vocals, instrumental = resolve_stems(outputs, voc_name, instr_name)
        if not vocals or not instrumental:
            fail(f"The pass did not produce the expected stems: {outputs}")
        del separator

        progress(1.0, f"Pass {1 if is_kim else 2} of 2 complete")
        emit({"event": "done", "vocals": os.path.abspath(vocals), "instrumental": os.path.abspath(instrumental)})
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001 — single error channel for the runner
        detail = traceback.format_exc(limit=6)
        fail(f"{exc}\n{detail}")

# ---------------------------------------------------------------------------
# Orchestrator (this process stays light: no torch import)
# ---------------------------------------------------------------------------

def relay_child(proc, base, span, stage_prefix):
    """Relay a child pass's JSON events to stdout with remapped progress.

    The child is silent for minutes during inference (no JSON lines). The
    previous version blocked on readline and appeared stuck (e.g. 61% during
    pass 2). Now we use select() with a timeout and emit a steady nudge so
    the UI never looks frozen. Returns the child's done event (or raises).
    """
    import select
    import time

    done_event = None
    error_event = None
    max_emitted = base
    last_data_time = time.time()
    start_wait = time.time()
    while True:
        ready, _, _ = select.select([proc.stdout], [], [], 2.0)
        if ready:
            line = proc.stdout.readline()
            if line == "":
                if proc.poll() is not None:
                    break
                continue
            line = line.strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except ValueError:
                continue  # library noise on stdout — ignore
            if event.get("event") == "progress":
                local = float(event.get("progress", 0) or 0)
                stage = event.get("stage") or "Working"
                stage_text = stage if len(stage) > 24 else f"{stage_prefix}: {stage}"
                remapped = base + local * span
                if remapped > max_emitted:
                    max_emitted = remapped
                last_data_time = time.time()
                progress(remapped, stage_text)
            elif event.get("event") == "done":
                done_event = event
            elif event.get("event") == "error":
                error_event = event
            # check if child already exited and no more data
            if proc.poll() is not None:
                # drain remaining buffered lines
                remaining = proc.stdout.read()
                if remaining:
                    for extra in remaining.splitlines():
                        extra = extra.strip()
                        if not extra:
                            continue
                        try:
                            ev2 = json.loads(extra)
                        except ValueError:
                            continue
                        if ev2.get("event") == "done":
                            done_event = ev2
                        elif ev2.get("event") == "error":
                            error_event = ev2
                break
        else:
            # timeout — child silent, emit a small nudge so progress keeps moving
            if proc.poll() is not None:
                break
            if time.time() - last_data_time >= 10:
                # nudge toward the end of this pass but leave headroom for the real done event
                nudge_cap = base + span * 0.92
                nudge = min(nudge_cap, max_emitted + 0.004)
                if nudge > max_emitted:
                    max_emitted = nudge
                    elapsed = int(time.time() - start_wait)
                    progress(max_emitted, f"{stage_prefix}: Working (elapsed {elapsed}s)")
    code = proc.wait()
    if code != 0 or error_event:
        raise RuntimeError(error_event.get("message") if error_event else f"child process exited with code {code}")
    if not done_event:
        raise RuntimeError("child process finished without reporting results")
    return done_event

def spawn_pass(pass_number, input_path, args):
    cmd = [
        sys.executable,
        os.path.abspath(__file__),
        "--input",
        input_path,
        "--outdir",
        args.outdir,
        "--model-dir",
        args.model_dir,
        "--device",
        args.device,
        "--internal-pass",
        str(pass_number),
    ]
    return subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=sys.stderr,
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
        text=True,
    )

def final_vocals_from_mix(mix_path, instr_path):
    """final vocals = mix - instrumental_2 (phase-aligned waveform subtraction)."""
    import numpy as np

    mix, sr = read_audio(mix_path)
    instr, sr2 = read_audio(instr_path)
    if sr2 != sr:
        return None
    n = min(mix.shape[0], instr.shape[0])
    if n <= 0:
        return None
    mix = mix[:n]
    instr = instr[:n]
    channels = max(mix.shape[1], instr.shape[1])
    if mix.shape[1] < channels:
        mix = np.repeat(mix, channels, axis=1)
    if instr.shape[1] < channels:
        instr = np.repeat(instr, channels, axis=1)
    return (mix - instr).astype("float32"), sr

def write_wav16(path, data, sr):
    import soundfile as sf

    clipped = data.copy()
    for column in range(clipped.shape[1]):
        column_data = clipped[:, column]
        peak = float(abs(column_data).max()) if column_data.size else 0.0
        if peak > 1.0:
            column_data /= peak
    sf.write(path, clipped, sr, subtype="PCM_16")

def orchestrate(args):
    if not os.path.isfile(args.input):
        fail(f"Input file not found: {args.input}")
    os.makedirs(args.outdir, exist_ok=True)
    os.makedirs(args.model_dir, exist_ok=True)

    if args.device == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""

    # --- Pass 1: Kim Mel-Band Roformer on the full mix ----------------------
    progress(0.02, "Pass 1 of 2 — Kim Mel-Band Roformer is separating the vocals")
    proc = spawn_pass(1, args.input, args)
    done1 = relay_child(proc, base=0.02, span=0.48, stage_prefix="Pass 1 of 2")
    instr1 = done1["instrumental"]
    if not os.path.isfile(instr1):
        fail(f"Pass 1 finished but its output is missing: {instr1}")

    # --- Pass 2: BS-Roformer cleanup on the instrumental -------------------
    progress(0.52, "Pass 2 of 2 — BS-Roformer is removing the leftover vocals from the instrumental")
    proc = spawn_pass(2, instr1, args)
    done2 = relay_child(proc, base=0.54, span=0.36, stage_prefix="Pass 2 of 2")
    instr2 = done2["instrumental"]
    if not os.path.isfile(instr2):
        fail(f"Pass 2 finished but its output is missing: {instr2}")

    # --- Finalize --------------------------------------------------------
    progress(0.92, "Saving the final stems")
    accompaniment_path = os.path.join(args.outdir, "accompaniment.wav")
    vocals_path = os.path.join(args.outdir, "vocals.wav")

    try:
        vocals_result = final_vocals_from_mix(args.input, instr2)
    except Exception:  # noqa: BLE001 — numpy/soundfile hiccup → pass-1 fallback
        vocals_result = None
    if vocals_result is not None:
        write_wav16(vocals_path, vocals_result[0], vocals_result[1])
    else:
        # sample-rate mismatch or missing numpy/soundfile — fall back to the
        # pass-1 vocals stem (still a valid reference track)
        shutil.copyfile(done1["vocals"], vocals_path)
    shutil.copyfile(instr2, accompaniment_path)

    for work in ("ensemble-pass1", "ensemble-pass2"):
        shutil.rmtree(os.path.join(args.outdir, work), ignore_errors=True)

    progress(0.99, "Done")
    emit({"event": "done", "vocals": os.path.abspath(vocals_path), "accompaniment": os.path.abspath(accompaniment_path)})

def main():
    parser = argparse.ArgumentParser(description="EzDub dual-neural separation (Maximum tier)")
    parser.add_argument("--input", required=True, help="input audio file (wav)")
    parser.add_argument("--outdir", required=True, help="directory for vocals.wav / accompaniment.wav")
    parser.add_argument("--model-dir", required=True, help="persistent model cache directory")
    parser.add_argument("--device", default="cpu", choices=("cpu", "gpu"), help="requested device (GPU is used automatically when CUDA is visible)")
    parser.add_argument("--internal-pass", type=int, choices=(1, 2), default=None, help=argparse.SUPPRESS)
    args = parser.parse_args()

    if args.internal_pass:
        run_pass(args)
    else:
        try:
            orchestrate(args)
        except KeyboardInterrupt:
            fail("Cancelled")
        except SystemExit:
            raise
        except Exception as exc:  # noqa: BLE001 — single error channel for the runner
            fail(f"{exc}\n{traceback.format_exc(limit=4)}")

if __name__ == "__main__":
    main()
