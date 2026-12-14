# EzDub

_Software for making fun dubs_
---

## Installation
1. **Download the repo and enter project directory:**
```bash
git clone https://github.com/HarinezumiDev/EzDub && cd EzDub/
```
2. **Build the project:**
```bash
npm run build
```
3. **Run the project:**
```bash
npm start
```
4. **Open the link showed in terminal**

### NixOS
1. **Enter nix shell after step 1:**
```bash
nix develop
```
2. **Continue from step 2**

## Auto subtitles + speakers (local)

The **Auto Subs** button (timeline toolbar) transcribes the vocals track on
this machine and groups voices into speakers — no cloud, no API keys:

- **small** (~500 MB, fast) or **medium** (~1.5 GB, more accurate) whisper,
  int8 on the GPU so medium fits a 4 GB card like the GTX 1650 Super;
- languages: auto-detect, Ukrainian, English, Russian;
- voices: auto (up to 6) or a fixed count, via local CAM++ voiceprints;
- result review: rename voices, map each to a new/existing character, then
  either **Create clips** (new subtitled clips) or **Fill existing**
  (write text into overlapping clips with empty scripts).

Weights download once into `.ezdub-models/` (whisper + ~28 MB speaker
model). Python needs `faster-whisper` + `sherpa-onnx` — `nix develop`
installs them automatically.

## Tracks

The clip strip has up to 8 lanes (T1–T8). Clips on the **same** track still
cannot overlap, but clips on **different** tracks can — their recorded takes
layer over each other in playback and in the export mix:

- drag on a lane to create a clip there, or pick the target lane with the
  **Track N** dropdown (K creates a clip on the active track);
- right-click a clip → **Move to track** (moves the whole selection when
  several clips are selected);
- Detect Clips / Auto Subs place overlaps onto free tracks automatically.

## Mix levels

The Export dialog has **Recorded voice** and **Music & background** sliders
(0–300%). They apply to monitoring as well, and to both export formats —
WAV mixdown and MP4 (as amix weights). Levels persist across sessions.

## Clips & characters

- Multi-select clips: checkboxes, Ctrl+click to toggle, Shift+click for a
  range, Ctrl+A for all, Del deletes the selection (undo with Ctrl+Z).
- Characters can be deleted one by one or all at once — their clips become
  unassigned instead of being deleted.

## Developers
I made this software by testing GLM-5.3. After few prompts I downloaded the project and continued working on it by myself. I only fixed few thing and added few QoL features. EzDub became pretty comfortable tool for fun-dubbing different scenes so I decided to publish it here. Feel free to use it.

## LICENSE
Project is published under GPL (check LICENSE.txt)
