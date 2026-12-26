#!/bin/zsh
set -eu
cd "${0:A:h}/.."
plugin=ComfyUI/custom_nodes/ComfyUI-GGUF
comfy_rev=42fcf290e59d10fc02f0ffeda9a2be8232402b88
gguf_rev=6ea2651e7df66d7585f6ffee804b20e92fb38b8a
verify_checkout(){
  if [[ ! -d "$1" ]];then
    git init "$1"
    git -C "$1" remote add origin "$2"
  fi
  if ! git -C "$1" rev-parse --verify HEAD >/dev/null 2>&1; then
    git -C "$1" fetch --depth=1 origin "$3"
    git -C "$1" checkout --detach "$3"
  fi
  [[ "$(git -C "$1" rev-parse HEAD)" = "$3" ]] || { echo "Version mismatch in $1"; exit 1; }
}
verify_checkout ComfyUI https://github.com/Comfy-Org/ComfyUI.git $comfy_rev
verify_checkout "$plugin" https://github.com/city96/ComfyUI-GGUF.git $gguf_rev
patch="$PWD/benchmark/gguf.patch"
if ! git -C "$plugin" apply --reverse --check "$patch" 2>/dev/null; then
 git -C "$plugin" apply --check "$patch"
 git -C "$plugin" apply "$patch"
fi
if [[ ! -d ComfyUI/.venv ]];then
 uv venv --python 3.12 ComfyUI/.venv
fi
uv pip install --python ComfyUI/.venv/bin/python -r setup/macos-arm64.txt
uv pip check --python ComfyUI/.venv/bin/python
