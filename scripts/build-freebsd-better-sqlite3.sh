#!/bin/sh
#
# Compiles better-sqlite3 on FreeBSD, for which upstream ships no prebuild.
#
# Usage: ./build-freebsd-better-sqlite3.sh <output file>
#
# Runs on the FreeBSD host itself and needs the node24, npm-node24, python3 and gmake
# packages. The addon uses Node-API, so it does not depend on the Node.js version.

set -eu

output="$(realpath "$(dirname "$1")")/$(basename "$1")"
repo_root="$(realpath "$(dirname "$0")/..")"
version="$(node -p 'require(process.argv[1]).dependencies["better-sqlite3"]' "$repo_root/apps/server/package.json")"

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
cd "$work_dir"

echo "Compiling better-sqlite3 $version for $(node -p '`${process.platform}-${process.arch}`')"
npm init -y > /dev/null
npm install --ignore-scripts --no-audit --no-fund "better-sqlite3@$version"
cd node_modules/better-sqlite3

# binding.gyp hides the bundled SQLite only on Linux. Without these flags, the addon can
# bind to the SQLite that FreeBSD's node executable loads.
export LDFLAGS="-Wl,-Bsymbolic -Wl,--exclude-libs,ALL"
export npm_config_force_build=1
node "$(npm root -g)/npm/node_modules/node-gyp/bin/node-gyp.js" rebuild --release --nodedir=/usr/local

addon="$PWD/build/Release/better_sqlite3.node"
strip --strip-unneeded "$addon"

if nm -D --defined-only "$addon" | grep ' sqlite3_'; then
    echo "The addon exports the SQLite symbols above." >&2
    exit 1
fi

expected="$(sed -n 's/^#define SQLITE_VERSION  *"\(.*\)"/\1/p' deps/sqlite3/sqlite3.h)"
node -e '
const [ addon, expected ] = process.argv.slice(1);
const db = new (require("."))(":memory:", { nativeBinding: addon });
const { v } = db.prepare("select sqlite_version() v").get();
db.exec("create virtual table t using fts5(x)");
db.close();
console.log(`Addon SQLite ${v}, Node.js SQLite ${process.versions.sqlite}`);
if (v !== expected) throw new Error(`Expected the bundled SQLite ${expected}`);
' "$addon" "$expected"

cp "$addon" "$output"
ls -l "$output"
