#!/usr/bin/env bash
#
# Build an AppImage from the packaged Electron app.
#
# Usage: ./build-appimage.sh [arch]
#   arch: x64 or arm64 (default: x64)
#
# Prerequisites:
#   - The Electron app must already be packaged via `electron-forge make` or `electron-forge package`
#   - appimagetool must be available in PATH
#
# Environment variables:
#   TRILIUM_ARTIFACT_NAME_HINT: If set, used as the base name for the output file

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
FORGE_DIR="$DESKTOP_DIR/electron-forge"

ARCH="${1:-x64}"
EXECUTABLE_NAME="trilium"
PRODUCT_NAME="Trilium Notes"

# Map architecture names
case "$ARCH" in
    x64)   APPIMAGE_ARCH="x86_64" ;;
    arm64) APPIMAGE_ARCH="aarch64" ;;
    *)     echo "Unsupported architecture: $ARCH"; exit 1 ;;
esac

# Find the packaged app directory
PACKAGED_DIR="$DESKTOP_DIR/dist/out/$PRODUCT_NAME-linux-$ARCH"
if [ ! -d "$PACKAGED_DIR" ]; then
    echo "Error: Packaged app not found at $PACKAGED_DIR"
    echo "Run 'electron-forge make' or 'electron-forge package' first."
    exit 1
fi

echo "Building AppImage from: $PACKAGED_DIR"

# Create AppDir structure
APPDIR="$DESKTOP_DIR/dist/out/$PRODUCT_NAME.AppDir"
rm -rf "$APPDIR"
mkdir -p "$APPDIR"

# Copy the packaged app contents into the AppDir
cp -a "$PACKAGED_DIR"/. "$APPDIR/"

# Ship the app as a plain directory instead of app.asar: zsync reuses the squashfs blocks of
# files that did not change between releases, which one archive spanning the whole app defeats.
RESOURCES_DIR="$APPDIR/resources"
(cd "$DESKTOP_DIR" && pnpm exec asar extract "$RESOURCES_DIR/app.asar" "$RESOURCES_DIR/app")
rm -rf "$RESOURCES_DIR/app.asar" "$RESOURCES_DIR/app.asar.unpacked"
(cd "$DESKTOP_DIR" && pnpm exec tsx electron-forge/flip-fuses.ts "$APPDIR/$EXECUTABLE_NAME")

# `cp -a` carries the packaged dir's 0700 mode onto the AppDir, and appimagetool refuses an
# AppDir that other users cannot read.
chmod -R a+rX "$APPDIR"

# Create the AppRun entry point.
# Chromium's sandbox needs unprivileged user namespaces here, because the AppImage mounts `nosuid`
# and `chrome-sandbox` cannot be setuid. `unshare -Ur true` fails where they are blocked (Ubuntu's
# AppArmor restriction, Debian's `unprivileged_userns_clone=0`) or where `unshare` is missing, and
# Trilium then starts with `--no-sandbox` instead of aborting.
cat > "$APPDIR/AppRun" << 'APPRUN_EOF'
#!/bin/bash
HERE="$(dirname "$(readlink -f "$0")")"
NO_SANDBOX=(--no-sandbox)
for arg in "$@"; do
    [ "$arg" = --no-sandbox ] && NO_SANDBOX=()
done
if [ ${#NO_SANDBOX[@]} -gt 0 ] && unshare -Ur true 2>/dev/null; then
    NO_SANDBOX=()
fi
exec "$HERE/trilium" "${NO_SANDBOX[@]}" "$@"
APPRUN_EOF
chmod +x "$APPDIR/AppRun"

# The nightly CI patches this version to `<version>-test-<date>` before building.
VERSION=$(node -e "console.log(require('$DESKTOP_DIR/package.json').version)")
HOMEPAGE="https://github.com/TriliumNext/Trilium"

# AppImage managers such as AppManager read the X-AppImage-* keys to find and compare updates.
# The URL leads them to the latest stable release, so nightlies, which share the fixed `nightly`
# tag, carry no update URL and update through the zsync information alone.
# The zsync update information names the release and the .zsync asset of this architecture.
# appimagetool embeds it and writes the .zsync, which CI uploads with the AppImage.
UPDATE_URL_LINE="X-AppImage-UpdateURL=$HOMEPAGE"
UPDATE_TAG="latest"
if [[ "$VERSION" == *-test-* ]]; then
    UPDATE_URL_LINE=""
    UPDATE_TAG="nightly"
fi
UPDATE_INFORMATION="gh-releases-zsync|TriliumNext|Trilium|$UPDATE_TAG|TriliumNotes-*-linux-$ARCH.AppImage.zsync"

# Create the .desktop file
cat > "$APPDIR/$EXECUTABLE_NAME.desktop" << DESKTOP_EOF
[Desktop Entry]
Name=$PRODUCT_NAME
Comment=Build your personal knowledge base with Trilium Notes
Keywords=Trillium;
Exec=$EXECUTABLE_NAME %U
Icon=$EXECUTABLE_NAME
Type=Application
StartupNotify=true
StartupWMClass=$EXECUTABLE_NAME
Categories=Office;Utility;
MimeType=x-scheme-handler/trilium;
X-AppImage-Version=$VERSION
X-AppImage-Homepage=$HOMEPAGE
$UPDATE_URL_LINE
DESKTOP_EOF

# Copy the icon (AppImage expects it at the root of AppDir)
if [ -f "$FORGE_DIR/app-icon/png/256x256.png" ]; then
    cp "$FORGE_DIR/app-icon/png/256x256.png" "$APPDIR/$EXECUTABLE_NAME.png"
elif [ -f "$APPDIR/icon.png" ]; then
    cp "$APPDIR/icon.png" "$APPDIR/$EXECUTABLE_NAME.png"
else
    echo "Warning: No icon found"
fi

# Determine output filename
UPLOAD_DIR="$DESKTOP_DIR/upload"
mkdir -p "$UPLOAD_DIR"

if [ -n "${TRILIUM_ARTIFACT_NAME_HINT:-}" ]; then
    OUTPUT_NAME="${TRILIUM_ARTIFACT_NAME_HINT//\//-}.AppImage"
else
    OUTPUT_NAME="TriliumNotes-v${VERSION}-linux-${ARCH}.AppImage"
fi

OUTPUT_PATH="$UPLOAD_DIR/$OUTPUT_NAME"

# Build the AppImage
echo "Creating AppImage: $OUTPUT_PATH"
# appimagetool writes the .zsync into its working directory, so it runs in the upload directory.
(cd "$UPLOAD_DIR" && ARCH="$APPIMAGE_ARCH" appimagetool --updateinformation "$UPDATE_INFORMATION" "$APPDIR" "$OUTPUT_NAME")
if [ ! -f "$OUTPUT_PATH.zsync" ]; then
    echo "Error: appimagetool did not write $OUTPUT_PATH.zsync"
    exit 1
fi

# Clean up the AppDir
rm -rf "$APPDIR"

echo "AppImage created successfully: $OUTPUT_PATH"
