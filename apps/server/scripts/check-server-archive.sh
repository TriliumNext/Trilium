#!/bin/sh
#
# Starts a packaged server, creates a database with the demo notes and restarts on it.
#
# Usage: ./check-server-archive.sh <TriliumNotes-Server-*.tar.xz>

set -eu

archive="$(realpath "$1")"
work_dir="$(mktemp -d)"
base_url=http://127.0.0.1:8080
pid=

export TRILIUM_DATA_DIR="$work_dir/data"
export TRILIUM_PORT=8080
export TRILIUM_HOST=127.0.0.1
mkdir "$TRILIUM_DATA_DIR"

finish() {
    status=$?
    [ -z "$pid" ] || kill "$pid" 2> /dev/null || true
    echo "--- server output"
    cat "$work_dir/server.out" 2> /dev/null || true
    exit "$status"
}
trap finish EXIT

fail() {
    echo "FAILED: $1" >&2
    exit 1
}

start_server() {
    ./trilium.sh >> "$work_dir/server.out" 2>&1 &
    pid=$!
    # An emulated VM takes minutes to start the server.
    for _ in $(seq 300); do
        kill -0 "$pid" 2> /dev/null || fail "the server exited"
        if curl -fsS "$base_url/api/health-check" 2> /dev/null | grep -q '"ok"'; then
            return
        fi
        sleep 1
    done
    fail "the server did not answer within 300 attempts"
}

expect_status() {
    response="$(curl -fsS "$base_url/api/setup/status")"
    echo "Setup status: $response"
    echo "$response" | grep -q "\"isInitialized\":$1" || fail "expected isInitialized to be $1"
}

tar -xf "$archive" -C "$work_dir"
cd "$work_dir"/TriliumNotes-Server-*

start_server
expect_status false

curl -fsS -X POST -H "Content-Type: application/json" -d '{}' "$base_url/api/setup/new-document"
expect_status true

page_type="$(curl -fsSL -o /dev/null -w '%{http_code} %{content_type}' "$base_url/")"
echo "Main page: $page_type"
case "$page_type" in
    "200 text/html"*) ;;
    *) fail "the main page did not load" ;;
esac

kill "$pid"
wait "$pid" || true
start_server
expect_status true

node -e '
const db = new (require("better-sqlite3"))(process.argv[1], {
    readonly: true,
    nativeBinding: `node_modules/better-sqlite3/prebuilds/${process.platform}-${process.arch}.node`
});
const { notes } = db.prepare("select count(*) notes from notes").get();
const integrity = db.pragma("integrity_check", { simple: true });
console.log(`Database: ${notes} notes, integrity ${integrity}`);
if (integrity !== "ok" || notes < 10) process.exit(1);
' "$TRILIUM_DATA_DIR/document.db"

echo "PASSED on $(uname -sr) with Node.js $(node --version)"
