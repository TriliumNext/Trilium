/**
 * Builds the sounds that the plugin ships, into `vendor/dist/soundfont.zip`, which the manifest
 * names: one MP3 for each note of each instrument in `soundfont.json`, from the soundfont that
 * abcjs downloads by default, at the commit recorded there.
 *
 * The archive is reproducible: the files are stored as they are, sorted and dated 1980-01-01, so
 * it depends only on that commit and on the list of instruments. Its SHA-256 is recorded in
 * `soundfont.json` and checked on every build.
 *
 *     node vendor/build.ts            builds the archive and checks its SHA-256
 *     node vendor/build.ts --update   builds it and records its SHA-256
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const vendorDir = dirname(fileURLToPath(import.meta.url));
const configPath = join(vendorDir, "soundfont.json");
const NOTICE = "TRILIUM-NOTICE.txt";

const config = JSON.parse(readFileSync(configPath, "utf8")) as {
    repository: string;
    commit: string;
    soundfont: string;
    instruments: string[];
    archiveSha256: string;
};

/** The names of the 88 keys of a piano, A0 to C8, as the soundfont names its files. */
const PITCHES = [ "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B" ];
const NOTES: string[] = [];
for (let midi = 21; midi <= 108; midi++) {
    NOTES.push(`${PITCHES[midi % 12]}${Math.floor(midi / 12) - 1}`);
}

const files: OutputFile[] = [ storedFile(NOTICE, Buffer.from(notice(), "utf8")) ];
for (const instrument of config.instruments) {
    for (const note of NOTES) {
        const name = `${instrument}-mp3/${note}.mp3`;
        files.push(storedFile(name, await getSound(name)));
    }
}
files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const archive = writeZip(files);
const sha256 = createHash("sha256").update(archive).digest("hex");
const outputPath = join(vendorDir, "dist", "soundfont.zip");
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, archive);
console.log(`${outputPath}\n${files.length} files, ${(archive.length / 1048576).toFixed(2)} MiB, SHA-256 ${sha256}`);

if (process.argv.includes("--update")) {
    writeFileSync(configPath, `${JSON.stringify({ ...config, archiveSha256: sha256 }, null, 4)}\n`);
} else if (sha256 !== config.archiveSha256) {
    throw new Error(`The archive does not match soundfont.json (${config.archiveSha256 || "none recorded"}). `
        + "Run with --update after a change to the commit or to the instruments.");
}

interface OutputFile {
    name: string;
    crc: number;
    data: Buffer;
}

/** One file of the soundfont, from the cache or downloaded at the recorded commit. */
async function getSound(name: string) {
    const cachePath = join(vendorDir, ".cache", config.commit, config.soundfont, name);
    if (existsSync(cachePath)) return readFileSync(cachePath);

    const url = `${config.repository.replace("github.com", "raw.githubusercontent.com")}/${config.commit}/${config.soundfont}/${name}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The download of ${url} failed: ${response.status} ${response.statusText}`);
    const data = Buffer.from(await response.arrayBuffer());
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, data);
    return data;
}

function notice() {
    return [
        `These sounds are from the ${config.soundfont} soundfont, as pre-rendered for MIDI.js at`,
        `${config.repository} (commit ${config.commit}).`,
        "",
        "They are generated from FluidR3_GM.sf2, by Frank Wen, and released under the Creative",
        "Commons Attribution 3.0 license: https://creativecommons.org/licenses/by/3.0/us/",
        "",
        "Trilium did not change them. Its music sheet plugin ships, with vendor/build.ts, only the",
        `sounds of these instruments: ${config.instruments.join(", ")}.`,
        ""
    ].join("\n");
}

function storedFile(name: string, data: Buffer): OutputFile {
    return { name, crc: crc32(data), data };
}

/** A ZIP archive of `files`, stored and in their order, with no timestamps, attributes or extra fields. */
function writeZip(files: OutputFile[]) {
    const DOS_DATE_1980_01_01 = 0x21;
    const parts: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const name = Buffer.from(file.name, "utf8");
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(10, 4);
        local.writeUInt16LE(DOS_DATE_1980_01_01, 12);
        local.writeUInt32LE(file.crc, 14);
        local.writeUInt32LE(file.data.length, 18);
        local.writeUInt32LE(file.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        parts.push(local, name, file.data);

        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50, 0);
        header.writeUInt16LE(10, 4);
        header.writeUInt16LE(10, 6);
        header.writeUInt16LE(DOS_DATE_1980_01_01, 14);
        header.writeUInt32LE(file.crc, 16);
        header.writeUInt32LE(file.data.length, 20);
        header.writeUInt32LE(file.data.length, 24);
        header.writeUInt16LE(name.length, 28);
        header.writeUInt32LE(offset, 42);
        central.push(header, name);
        offset += local.length + name.length + file.data.length;
    }
    const centralSize = central.reduce((size, part) => size + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([ ...parts, ...central, end ]);
}
