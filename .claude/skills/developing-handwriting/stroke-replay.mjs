#!/usr/bin/env node
/**
 * Replays one stroke through the real stroke geometry of `ink_document.ts` and shows what it draws:
 * a table of its first and last samples, PNGs of its start and its end, and, for a stroke logged
 * by stroke-log.ts, how far each live frame stuck out of the finished stroke, with a PNG of the
 * worst frame. It runs a throwaway Vitest spec under apps/client/src/__stroke_replay__/, deleted
 * afterwards.
 *
 * Usage, from the repository root:
 *   node .claude/skills/developing-handwriting/stroke-replay.mjs                      # the last logged stroke
 *   node .claude/skills/developing-handwriting/stroke-replay.mjs --stroke 3            # the third last
 *   node .claude/skills/developing-handwriting/stroke-replay.mjs --log <file>          # another log
 *   node .claude/skills/developing-handwriting/stroke-replay.mjs --note <noteId>       # a saved stroke
 *   options: --data <dir> (default apps/server/data), --scale <px per unit> (default 40), --out <dir>
 *
 * A logged stroke is the input as the pen gave it, before the trimming of `LiveStroke.finish()`;
 * a saved stroke is what the note holds, read from the database of `pnpm server:start`.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const clientDir = join(root, "apps/client");
const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
};
const dataDir = resolve(option("--data") ?? join(root, "apps/server/data"));
const out = resolve(option("--out") ?? join(tmpdir(), "handwriting-stroke-replay"));
const stroke = Number(option("--stroke") ?? 1);
const scale = Number(option("--scale") ?? 40);
const noteId = option("--note");
mkdirSync(out, { recursive: true });

const input = { stroke, scale, out };
if (noteId) {
    const require = createRequire(join(root, "apps/server/package.json"));
    const Database = require("better-sqlite3");
    const db = new Database(join(dataDir, "document.db"), { readonly: true });
    const row = db.prepare("SELECT b.content FROM notes n JOIN blobs b ON b.blobId = n.blobId WHERE n.noteId = ?").get(noteId);
    if (!row) throw new Error(`No note ${noteId} in ${dataDir}.`);
    input.content = row.content.toString();
} else {
    const today = new Date().toISOString().slice(0, 10);
    const logFile = resolve(option("--log") ?? join(dataDir, "log", `trilium-${today}.log`));
    const logged = readFileSync(logFile, "utf8").split("\n")
        .map((line) => line.split("JS Info: [stroke-log] ")[1])
        .filter(Boolean);
    if (logged.length < stroke) throw new Error(`${logFile} holds ${logged.length} logged strokes.`);
    input.logged = JSON.parse(logged[logged.length - stroke]);
}
const inputFile = join(out, "input.json");
writeFileSync(inputFile, JSON.stringify(input));

const specDir = join(clientDir, "src/__stroke_replay__");
mkdirSync(specDir, { recursive: true });
copyFileSync(join(here, "stroke-replay.template.ts"), join(specDir, "replay.spec.ts"));
try {
    const result = spawnSync("pnpm", [ "exec", "vitest", "run", "src/__stroke_replay__/replay.spec.ts" ], {
        cwd: clientDir, shell: true, encoding: "utf8", env: { ...process.env, STROKE_REPLAY_IN: inputFile }
    });
    if (result.status !== 0) {
        process.stdout.write(result.stdout);
        process.stderr.write(result.stderr);
        process.exit(1);
    }
} finally {
    rmSync(specDir, { recursive: true, force: true });
}
process.stdout.write(readFileSync(join(out, "report.txt"), "utf8"));
console.log(`PNGs in ${out}`);
