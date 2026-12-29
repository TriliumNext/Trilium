#!/usr/bin/env bash

set -e  # Fail on any command error

# Debug output
echo "Matrix Arch: $MATRIX_ARCH"

# Detect architecture from matrix input, fallback to system architecture
if [ -n "$MATRIX_ARCH" ]; then
    ARCH=$MATRIX_ARCH
else
    ARCH=$(uname -m)
    # Convert system architecture to our naming convention
    case $ARCH in
        x86_64) ARCH="x64" ;;
        aarch64) ARCH="arm64" ;;
    esac
fi

# Debug output
echo "Selected Arch: $ARCH"

# Every platform but Linux is packaged without a Node.js runtime.
PLATFORM=${TARGET_PLATFORM:-linux}
echo "Selected platform: $PLATFORM"

script_dir=$(realpath $(dirname $0))

# Set Node.js version and architecture-specific filename
NODE_VERSION=$(cat "../../.nvmrc")
BUILD_DIR="$script_dir/../dist"
DIST_DIR="$script_dir/../out"

NODE_FILENAME=node-v${NODE_VERSION}-linux-${ARCH}

if [ "$PLATFORM" = "linux" ]; then
    echo "Downloading Node.js runtime $NODE_FILENAME..."
    cd $BUILD_DIR
    wget -qO- https://nodejs.org/dist/v${NODE_VERSION}/${NODE_FILENAME}.tar.xz | tar xfJ -
    mv $NODE_FILENAME node
    cd ..
fi


rm -rf $BUILD_DIR/node/lib/node_modules/{npm,corepack} \
    $BUILD_DIR/node/bin/{npm,npx,corepack} \
    $BUILD_DIR/node/CHANGELOG.md \
    $BUILD_DIR/node/include/node \
    $BUILD_DIR/node_modules/electron* \
    $BUILD_DIR/electron*.{js,map}

if [ "$PLATFORM" = "linux" ]; then
    printf "#!/bin/sh\nexec ./node/bin/node main.mjs\n" > $BUILD_DIR/trilium.sh
else
    # nodejs.org has no FreeBSD builds, so the server runs on the node24 package.
    cat > $BUILD_DIR/trilium.sh << 'EOF'
#!/bin/sh
if ! command -v node > /dev/null 2>&1; then
    echo "Trilium needs Node.js, which is not installed or not in the PATH." >&2
    echo "To install it, run as root: pkg install node24" >&2
    exit 1
fi
exec node main.mjs
EOF
fi
chmod 755 $BUILD_DIR/trilium.sh

VERSION=`jq -r ".version" package.json`

ARCHIVE_NAME="TriliumNotes-Server-${VERSION}-${PLATFORM}-${ARCH}"
echo "Creating Archive $ARCHIVE_NAME..."

rm -rf $DIST_DIR
mkdir -p $DIST_DIR
cp -r "$BUILD_DIR" "$DIST_DIR/$ARCHIVE_NAME"
cd $DIST_DIR
tar cJf "$ARCHIVE_NAME.tar.xz" "$ARCHIVE_NAME"
rm -rf "$ARCHIVE_NAME"

echo "Server Build Completed!"