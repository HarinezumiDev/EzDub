{
  description = "EzDub development environment (Demucs + audio-separator, GPU-ready)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs {
        inherit system;
        config.allowUnfree = true;
      };
    in
    {
      devShells.${system}.default = pkgs.mkShell {
        buildInputs = with pkgs; [
          python311
          python311Packages.pip
          python311Packages.virtualenv
          ffmpeg
          stdenv.cc.cc.lib
          zlib
          glibc
          bun
        ];

        shellHook = ''
          # C/C++ runtime path for the pip wheels (torch and friends)
          export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath [
            pkgs.stdenv.cc.cc.lib
            pkgs.zlib
            pkgs.glibc
          ]}:$LD_LIBRARY_PATH"

          # NVIDIA userspace driver for pip-installed CUDA PyTorch. On NixOS the
          # proprietary driver keeps libcuda.so.1 in /run/opengl-driver/lib
          # (enabled with services.xserver.videoDrivers = [ "nvidia" ]); WSL2
          # keeps it in /usr/lib/wsl/lib. Without this path, torch reports
          # "Found no NVIDIA driver" even though nvidia-smi works.
          for _drvdir in /run/opengl-driver/lib /usr/lib/wsl/lib /usr/local/cuda/lib64; do
            if [ -d "$_drvdir" ]; then
              export LD_LIBRARY_PATH="$_drvdir:$LD_LIBRARY_PATH"
            fi
          done
          unset _drvdir

          # --- Python venv: demucs (High tier) + audio-separator[cpu] (Maximum tier)
          # The [cpu] extra is REQUIRED, not cosmetic: the base audio-separator
          # package does NOT pull onnxruntime (it is only declared as an extra),
          # yet audio_separator.separator hard-imports it at module load time.
          # A plain "pip install audio-separator" therefore passes a find_spec
          # probe and then breaks the Maximum tier with
          # "No module named 'onnxruntime'" exactly when a job starts.
          if [ ! -d ".venv" ]; then
            python -m venv .venv
          fi
          source .venv/bin/activate

          # --- GPU: plain "pip install demucs audio-separator" can resolve to a
          # CPU-only torch wheel, which makes every neural tier run on the CPU.
          # When an NVIDIA GPU is present, swap torch for the CUDA build picked
          # by the installed driver version. Idempotent: after the swap this is
          # a fast no-op check on every shell entry.
          if command -v nvidia-smi >/dev/null 2>&1; then
            if ! python -c "import torch; raise SystemExit(0 if torch.version.cuda else 1)" 2>/dev/null; then
              _drv_major="$(nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -n1 | cut -d. -f1)"
              _cuda_index=""
              if [ -n "$_drv_major" ]; then
                if [ "$_drv_major" -ge 560 ]; then _cuda_index="cu126"
                elif [ "$_drv_major" -ge 550 ]; then _cuda_index="cu124"
                elif [ "$_drv_major" -ge 525 ]; then _cuda_index="cu121"
                fi
              fi
              echo "NVIDIA GPU detected — installing the CUDA build of PyTorch (one-time, large download)..."
              pip uninstall -y torch || true
              if [ -n "$_cuda_index" ]; then
                if ! pip install torch --index-url "https://download.pytorch.org/whl/$_cuda_index"; then
                  echo "CUDA index $_cuda_index failed — falling back to the default wheel."
                  pip install torch
                fi
              else
                echo "Driver version $_drv_major is below 525 — too old for CUDA 12 wheels; installing the default (CPU) torch."
                echo "Update the NVIDIA driver, then re-enter this shell to get the CUDA build."
                pip install torch
              fi
              # Re-check the app packages against the new torch (no-op when satisfied)
              pip install demucs "audio-separator[cpu]"
              unset _drv_major _cuda_index
            fi
          fi

          # --- Idempotent repair, verified by IMPORT (not by pip exit codes):
          # a venv created by an older flake ("pip install demucs" only) or a
          # partial pip install passes no import check and gets exactly the
          # missing packages installed here. Re-entering this shell always
          # converges the venv to a working state.
          _missing=()
          python -c "import demucs" 2>/dev/null || _missing+=(demucs)
          python -c "from audio_separator.separator import Separator" 2>/dev/null || _missing+=("audio-separator[cpu]")
          python -c "import faster_whisper" 2>/dev/null || _missing+=(faster-whisper)
          python -c "import sherpa_onnx" 2>/dev/null || _missing+=(sherpa-onnx)
          if [ ''${#_missing[@]} -gt 0 ]; then
            echo "EzDub: installing missing Python packages: ''${_missing[*]}"
            if pip install "''${_missing[@]}"; then
              echo "EzDub: Python packages repaired."
            else
              echo "WARNING: pip could not install: ''${_missing[*]}"
              echo "The corresponding separation tiers will stay unavailable until this succeeds."
              echo "Fix the network/disk issue and re-enter this shell (nix develop)."
            fi
          fi
          unset _missing

          echo ""
          echo "EzDub Python environment ready:"
          python -c "import demucs" 2>/dev/null \
            && echo "  High tier (Demucs): ready" \
            || echo "  High tier (Demucs): MISSING — re-enter this shell to repair"
          python -c "from audio_separator.separator import Separator" 2>/dev/null \
            && echo "  Maximum tier (Kim Mel-Band Roformer + BS-Roformer): ready" \
            || echo "  Maximum tier (audio-separator): MISSING — re-enter this shell to repair"
          python -c "import faster_whisper, sherpa_onnx" 2>/dev/null \
            && echo "  Auto-subs (whisper + voiceprints): ready" \
            || echo "  Auto-subs (faster-whisper/sherpa-onnx): MISSING — re-enter this shell to repair"
          echo "Start the app with: bun install && bun run dev"
          if command -v nvidia-smi >/dev/null 2>&1; then
            echo -n "GPU check: "
            python -c "import torch; print('CUDA available on', torch.cuda.get_device_name(0)) if torch.cuda.is_available() else print('CUDA NOT available — see README -> GPU acceleration')" 2>/dev/null || echo "torch not importable yet"
          else
            echo "No NVIDIA GPU detected — the neural tiers will run on the CPU."
          fi
        '';
      };
    };
}
