import type { PluginManifest } from "@triliumnext/commons";
import { parsePluginManifest, PLUGIN_MANIFEST_FILE } from "@triliumnext/commons/src/lib/plugin_manifest.js";

import { t } from "../services/i18n";

/** The largest manifest that {@link readPluginPackageManifest} decompresses. */
const MAX_MANIFEST_SIZE = 1024 * 1024;

/**
 * Reads the manifest of a plugin package, which the server checks again on install. Only the end
 * of the archive and the manifest itself are read, however large the package is.
 *
 * @throws Error with a message for the user when the file is no plugin package.
 */
export async function readPluginPackageManifest(file: Blob): Promise<PluginManifest> {
    let content: Uint8Array | null;
    try {
        content = await readZipEntry(file, PLUGIN_MANIFEST_FILE, MAX_MANIFEST_SIZE);
    } catch {
        throw new Error(t("plugin_settings.install_dialog.not_a_package"));
    }
    if (!content) {
        throw new Error(t("plugin_settings.install_dialog.no_manifest"));
    }

    let value: unknown;
    try {
        value = JSON.parse(new TextDecoder().decode(content));
    } catch {
        throw new Error(t("plugin_settings.install_dialog.invalid_manifest"));
    }
    return parsePluginManifest(value);
}

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;
const MAX_ZIP_COMMENT_SIZE = 0xffff;

/**
 * The content of the file `name` of a zip archive, from its central directory. Handles the stored
 * and deflated entries that `trilium-plugin build` writes, not ZIP64 or encryption.
 *
 * @returns `null` when the archive has no such file.
 * @throws Error when the archive is malformed, uses another compression or the file is over `maxSize`.
 */
async function readZipEntry(file: Blob, name: string, maxSize: number): Promise<Uint8Array | null> {
    const tailStart = Math.max(0, file.size - END_OF_CENTRAL_DIRECTORY_SIZE - MAX_ZIP_COMMENT_SIZE);
    const tail = await readView(file, tailStart, file.size);
    let end = -1;
    for (let offset = tail.byteLength - END_OF_CENTRAL_DIRECTORY_SIZE; offset >= 0; offset--) {
        if (tail.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) {
            end = offset;
            break;
        }
    }
    if (end < 0) throw new Error("No end of central directory.");

    const entryCount = tail.getUint16(end + 10, true);
    const directorySize = tail.getUint32(end + 12, true);
    const directoryOffset = tail.getUint32(end + 16, true);
    const directory = await readView(file, directoryOffset, directoryOffset + directorySize);
    const decoder = new TextDecoder();

    let position = 0;
    for (let index = 0; index < entryCount; index++) {
        if (directory.getUint32(position, true) !== CENTRAL_DIRECTORY_ENTRY) {
            throw new Error("Malformed central directory.");
        }
        const method = directory.getUint16(position + 10, true);
        const compressedSize = directory.getUint32(position + 20, true);
        const size = directory.getUint32(position + 24, true);
        const nameLength = directory.getUint16(position + 28, true);
        const extraLength = directory.getUint16(position + 30, true);
        const commentLength = directory.getUint16(position + 32, true);
        const localHeaderOffset = directory.getUint32(position + 42, true);
        const entryName = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + position + 46, nameLength));

        if (entryName === name) {
            if (size > maxSize) throw new Error("Entry too large.");
            const local = await readView(file, localHeaderOffset, localHeaderOffset + 30);
            if (local.getUint32(0, true) !== LOCAL_FILE_HEADER) throw new Error("Malformed local header.");
            const dataStart = localHeaderOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
            const data = file.slice(dataStart, dataStart + compressedSize);
            if (method === 0) return new Uint8Array(await data.arrayBuffer());
            if (method === 8) {
                const inflated = data.stream().pipeThrough(new DecompressionStream("deflate-raw"));
                return new Uint8Array(await new Response(inflated).arrayBuffer());
            }
            throw new Error(`Unsupported compression method ${method}.`);
        }
        position += 46 + nameLength + extraLength + commentLength;
    }
    return null;
}

/** The bytes from `start` to `end` of `file`, refusing a range that the file does not hold. */
async function readView(file: Blob, start: number, end: number) {
    if (start < 0 || end > file.size || end < start) throw new Error("Out of range.");
    return new DataView(await file.slice(start, end).arrayBuffer());
}
