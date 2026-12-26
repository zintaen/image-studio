#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
[[ $(uname -sm) == "Darwin arm64" ]] || { echo "Cần Mac Apple Silicon."; exit 1; }
xcrun --find swiftc >/dev/null
if ! command -v uv >/dev/null; then
  if command -v brew >/dev/null; then brew install uv
  else echo "Cài uv theo README rồi chạy lại."; exit 1; fi
fi
zsh setup/runtime.sh
ComfyUI/.venv/bin/python setup/weights.py "${1:-INT8}"
zsh macos/build.sh
app="$HOME/Applications/Image Studio.app"
link="$HOME/Desktop/Image Studio.app"
if [[ -d "$HOME/Desktop" && ! -e "$link" && ! -L "$link" ]]; then ln -s "$app" "$link"; fi
open "$app"
