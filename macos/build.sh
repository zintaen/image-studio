#!/bin/zsh
set -eu
script_dir="${0:A:h}"
cd "$script_dir"
bundle="${STUDIO_BUNDLE:-$HOME/Applications/Image Studio.app}"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
export MACOSX_DEPLOYMENT_TARGET=14.0
version=$(tr -d '[:space:]' < "$script_dir/../VERSION" 2>/dev/null || true)
version=${version:-0.0.0}
build_number=$(printf %s "$version" | tr -d '.')
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
swiftc -swift-version 5 main.swift -o "$build/Image Studio"
swiftc -swift-version 5 prompt.swift -o "$build/prompt-helper"
mv "$build/Image Studio" "$build/prompt-helper" "$bundle/Contents/MacOS/"
cat > "$bundle/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.imagestudio.mac</string>
<key>CFBundleExecutable</key><string>Image Studio</string>
<key>CFBundleName</key><string>Image Studio</string>
<key>CFBundleDisplayName</key><string>Image Studio</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$build_number</string>
<key>CFBundleIconFile</key><string>Studio</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
if [[ -f Studio.icns ]];then cp Studio.icns "$bundle/Contents/Resources/";fi
printf %s "${STUDIO_PROJECT:-${PWD:h}}" > "$bundle/Contents/Resources/project.txt"
codesign --force --sign - "$bundle"
