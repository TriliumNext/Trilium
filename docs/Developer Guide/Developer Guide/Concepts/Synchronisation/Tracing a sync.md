# Tracing a sync
`pnpm dev:sync-trace` records a complete initial sync between two local server instances and writes every request and response to a file, together with a page that lays them out as a sequence.

```
pnpm dev:sync-trace [--from-db <document.db>] [--out <dir>] [--port-base <port>]
                    [--idle <ms>] [--timeout <s>] [--max-string <chars>]
                    [--throttle <bandwidth>,<rtt>] [--compress gzip|br|zstd[:<level>]]
                    [--cpu-prof]
```

## Simulating a network

Over loopback, a request costs about 1 ms and bandwidth is practically unlimited, which hides what latency and transfer cost a real client. `--throttle 100mbit,50ms` makes the proxy behave like a link of that bandwidth (`kbit`, `mbit` or `gbit`) and round-trip time:

*   half the round trip is added before a request reaches the server, and the other half before its response starts;
*   request and response bodies are paced by one link per direction, shared by every request in flight, so concurrent requests split the bandwidth as on a real connection instead of each getting all of it.

The recorded timings include the simulated transfer, and the viewer shows the link in its header.

`--compress gzip`, `br` or `zstd`, optionally with a level (`zstd:3`; the defaults are gzip 6, brotli 4 and zstd 3), measures an encoding without changing the client or the server. The proxy compresses every JSON response of at least 1 KB, which is what the server's `compression` middleware would pick, sends the compressed bytes through the throttled link, decompresses them, and hands the client the original body. Blobs (`application/octet-stream`) pass uncompressed. A response's time then includes compressing, transferring the compressed size and decompressing; a real client decompresses while the body still arrives, so this slightly overstates it. Each compressed exchange records its encoding and both times, and `wireBytes` holds the compressed size.

`--cpu-prof` runs both instances with Node's CPU profiler and writes a `.cpuprofile` per process to `profiles/server/` and `profiles/client/` in the output directory when they exit. Chrome DevTools (Performance panel) and VS Code open these files. With `--from-db`, the boot that replaces the password writes a profile too, the older one in `profiles/server/`.

## Tracing an existing database

`--from-db <path>` makes instance A serve a snapshot of an existing database instead of the demo document. The original file is only read, through SQLite's backup API, so it can stay open in a running Trilium. In the snapshot, the tool:

*   clears `syncServerHost`, `syncProxy` and `mfaMethod`, which are not synced, so that A never syncs with the database's own sync server and does not ask for a second factor;
*   replaces the password, through `/api/password/reset` and `/set-password` during one boot with authentication off, then restarts A with authentication on. Protected notes stay encrypted with a key nothing can decrypt anymore, which sync does not need.

Both instances listen on `127.0.0.1` only and skip backups. The output directory holds two full copies of the database and the trace in plain text, so it is created readable by its owner only.

Strings longer than `--max-string` characters (2,000 by default; `0` keeps everything) are shortened when they are recorded, so that blob content is neither held in memory nor written to `trace.json`. The trace still records the full size of every request and response.

## What it does

1.  Starts instance A (the sync server) in a new data directory, creates a new document with the demo content through `/api/setup/new-document`, and sets its password.
2.  Starts a recording HTTP proxy in front of A.
3.  Starts instance B (the sync client) in another empty data directory and calls `/api/setup/sync-from-server` on it with the proxy as the sync server. From there on, B runs its own setup and sync code unchanged: it fetches the seed, then runs rounds of login, push, pull, push, finished and hash check until the content hashes match.
4.  Waits until B reports an initialized database and the proxy has seen no traffic for `--idle` milliseconds (8 s by default). The wait is long enough to also record the run that B's sync timer starts 5 s after setup.
5.  Stops both instances and writes the output directory.

Both instances run from source (`apps/server/src/main.ts`) with `NODE_ENV=development`. The ports are `--port-base` (37850 by default) for the proxy and the next two for A and B. Vite's HMR server takes each instance's port + 10.

## Output

The output directory defaults to a new `trilium-sync-trace-<timestamp>` directory in the system temporary directory. `--out` replaces a directory only when an earlier trace wrote it, as its `.sync-trace` marker file shows; it refuses any other directory that is not empty, and one that holds the `--from-db` database. It contains:

| File | Contents |
| --- | --- |
| `index.html` | The viewer, with the trace embedded. Strings longer than 400 characters (blob content, mostly) are shortened in this copy. |
| `trace.json` | The full trace: every exchange with its headers and parsed bodies, and every log line of both instances with the time it was printed. |
| `server.log`, `client.log` | The raw output of A and B. |
| `server-data/`, `client-data/` | The data directories of both instances, which can be compared afterwards or started again with `TRILIUM_DATA_DIR`. |

The viewer groups the requests into rounds, one per `login()`. It shows the client's log lines between the requests, so that the work done between two requests (applying a pull batch, computing content hashes) is visible. Selecting a request shows what that step does in `sync.ts`, the query, the headers and the bodies. A pull or push request also shows a table of its entity changes, and a hash check shows the server's hash for each sector. **Open trace.json…** loads a full trace, or one from another recording.

A request body larger than 1 MB is sent in pages (`pageCount`, `pageIndex` and `requestId` headers). The trace keeps every page and stores the joined body on the last one.