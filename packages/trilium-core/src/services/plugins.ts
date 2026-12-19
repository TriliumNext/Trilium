import {
    getPluginScriptFile, getPluginScriptSources, type InstalledPlugin, type ManagedPlugin, parsePluginManifest,
    PLUGIN_ENTRY_FILE, PLUGIN_MANIFEST_FILE, type PluginManifest, type PluginNoteTypeManifest
} from "@triliumnext/commons";

import becca from "../becca/becca.js";
import type BAttachment from "../becca/entities/battachment.js";
import type BNote from "../becca/entities/bnote.js";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import blobService from "./blob.js";
import config from "./config.js";
import mimeService from "./import/mime.js";
import noteService from "./notes.js";
import { getPlatform } from "./platform.js";
import { getSql } from "./sql/index.js";
import { decodeUtf8, wrapStringOrBuffer } from "./utils/binary.js";
import { extname } from "./utils/path.js";
import { getZipProvider } from "./zip_provider.js";

/** The hidden note whose children are the installed plugins. */
export const PLUGINS_NOTE_ID = "_plugins";

/**
 * The label of a plugin note that turns the plugin off while keeping it installed. It is on the
 * note, so it syncs and stays when the plugin is installed again in a newer version.
 */
export const PLUGIN_DISABLED_LABEL = "disabled";

/**
 * The largest attachment that {@link installPlugin} stores. A larger file of the package is stored
 * as parts of this size, so that each is under `MOBILE_SYNC_MAX_BLOB_CONTENT_SIZE` and reaches the
 * mobile app.
 */
export const PLUGIN_FILE_PART_SIZE = 8 * 1024 * 1024;

/** A file of the package of an installed plugin, as {@link getPluginFile} finds it. */
export interface PluginFile {
    /** Changes with the content: the blob ID of the attachment, or those of its parts. */
    version: string;
    getContent(): Uint8Array;
}

/**
 * Installs a plugin package, replacing an installed plugin of the same ID.
 *
 * A plugin is a child note of {@link PLUGINS_NOTE_ID} that holds the manifest as its content and
 * every other file of the package as an attachment.
 */
export async function installPlugin(zip: Uint8Array): Promise<PluginManifest> {
    assertPluginsEnabled();

    const files = new Map<string, Uint8Array>();
    await getZipProvider().readZipFile(zip, async (entry, readContent) => {
        if (!entry.fileName.endsWith("/")) {
            files.set(entry.fileName, await readContent());
        }
    });

    const manifest = readManifest(files.get(PLUGIN_MANIFEST_FILE));
    files.delete(PLUGIN_MANIFEST_FILE);
    if (!files.has(PLUGIN_ENTRY_FILE)) {
        throw new ValidationError(`The plugin package has no '${PLUGIN_ENTRY_FILE}'.`);
    }
    const scripts = [ PLUGIN_ENTRY_FILE, ...getPluginScriptSources(manifest).map(getPluginScriptFile) ];
    for (const file of scripts) {
        const content = files.get(file);
        if (!content) {
            throw new ValidationError(`The plugin package has no '${file}', which its manifest names.`);
        }
        if (content.length > PLUGIN_FILE_PART_SIZE) {
            throw new ValidationError(`The script '${file}' of the plugin package is larger than ${PLUGIN_FILE_PART_SIZE} bytes.`);
        }
    }
    const attachments = new Map<string, { mime: string, content: Uint8Array }>();
    for (const [ title, content ] of files) {
        if (content.length <= PLUGIN_FILE_PART_SIZE) {
            const mime = title.endsWith(".js") ? "text/javascript" : mimeService.getMime(title) || "application/octet-stream";
            attachments.set(title, { mime, content });
            continue;
        }
        const count = Math.ceil(content.length / PLUGIN_FILE_PART_SIZE);
        for (let index = 0; index < count; index++) {
            attachments.set(getPartTitle(title, index + 1, count), {
                mime: "application/octet-stream",
                content: content.subarray(index * PLUGIN_FILE_PART_SIZE, (index + 1) * PLUGIN_FILE_PART_SIZE)
            });
        }
    }

    getSql().transactional(() => {
        const noteId = getPluginNoteId(manifest.id);
        const note = becca.getNote(noteId) ?? noteService.createNewNote({
            noteId,
            parentNoteId: PLUGINS_NOTE_ID,
            title: manifest.name,
            type: "code",
            mime: "application/json",
            content: ""
        }).note;

        note.title = manifest.name;
        note.save();
        note.setContent(JSON.stringify(manifest, null, 4));

        for (const attachment of note.getAttachments()) {
            if (!attachments.has(attachment.title)) {
                attachment.markAsDeleted();
            }
        }
        for (const [ title, { mime, content } ] of attachments) {
            note.saveAttachment({ role: "file", mime, title, content }, "title");
        }
    });

    return manifest;
}

/**
 * The file `fileName` of the package of an installed plugin, such as the archive of a resource
 * that comes in the package, from its attachment or the attachments of its parts.
 *
 * @returns `null` when the file, or one of its parts, is not on this device or is a sync stub.
 */
export function getPluginFile(pluginId: string, fileName: string): PluginFile | null {
    const note = getInstalledPlugins().some(({ manifest }) => manifest.id === pluginId)
        ? becca.getNote(getPluginNoteId(pluginId))
        : null;
    if (!note) return null;

    const attachments = note.getAttachments();
    const whole = attachments.find((attachment) => attachment.title === fileName);
    const parts = whole ? [ whole ] : findParts(attachments, fileName);
    if (!parts || parts.some((part) => blobService.isSyncStub(part.blobId, part.contentLength ?? 0))) {
        return null;
    }
    return {
        version: parts.map((part) => part.blobId).join(","),
        getContent: () => joinParts(parts.map((part) => wrapStringOrBuffer(part.getContent())))
    };
}

/**
 * Whether the instance runs plugins, which `[Security] pluginsEnabled` of `config.ini` decides.
 * Without it the plugin notes stay in the database and sync, but nothing lists, runs or installs one.
 */
export function arePluginsEnabled() {
    return config.Security.pluginsEnabled;
}

/**
 * Lists the installed plugins, leaving out a note that is not a loadable plugin and a plugin that
 * carries {@link PLUGIN_DISABLED_LABEL}. Safe mode lists none, and neither does an instance where
 * {@link arePluginsEnabled} is `false`.
 */
export function getInstalledPlugins(): InstalledPlugin[] {
    if (!arePluginsEnabled() || getPlatform().getEnv("TRILIUM_SAFE_MODE")) {
        return [];
    }

    const plugins: InstalledPlugin[] = [];
    for (const { note, manifest } of readPluginNotes()) {
        const entry = note.getAttachmentByTitle(PLUGIN_ENTRY_FILE);
        if (!entry?.attachmentId || isPluginNoteDisabled(note)) {
            continue;
        }

        const scriptAttachmentIds: Record<string, string> = {};
        for (const file of getPluginScriptSources(manifest).map(getPluginScriptFile)) {
            const attachmentId = note.getAttachmentByTitle(file)?.attachmentId;
            if (attachmentId) scriptAttachmentIds[file] = attachmentId;
        }
        plugins.push({ manifest, entryAttachmentId: entry.attachmentId, scriptAttachmentIds });
    }
    return plugins;
}

/**
 * Lists every installed plugin for the plugin settings, disabled ones included. Unlike
 * {@link getInstalledPlugins} it lists them in safe mode too, so that a plugin that breaks the
 * app can be disabled or removed from there.
 */
export function listPlugins(): ManagedPlugin[] {
    if (!arePluginsEnabled()) {
        return [];
    }
    return readPluginNotes().map(({ note, manifest }) => ({ manifest, disabled: isPluginNoteDisabled(note) }));
}

/** Turns an installed plugin off, or on again, without removing it. */
export function setPluginDisabled(pluginId: string, disabled: boolean) {
    const note = getPluginNoteOrThrow(pluginId);
    getSql().transactional(() => note.toggleLabel(disabled, PLUGIN_DISABLED_LABEL));
}

/**
 * Removes an installed plugin with its files. Its notes stay and show as unsupported until a
 * plugin that displays them is installed.
 */
export function removePlugin(pluginId: string) {
    const note = getPluginNoteOrThrow(pluginId);
    getSql().transactional(() => note.deleteNote());
}

/**
 * Changes with the plugin notes: their manifests, files and {@link PLUGIN_DISABLED_LABEL}. A cache
 * of what the installed plugins declare compares it to know when to read them again.
 */
export function getPluginNotesVersion() {
    return (becca.getNote(PLUGINS_NOTE_ID)?.getChildNotes() ?? [])
        .map((note) => `${note.noteId}:${note.blobId}:${isPluginNoteDisabled(note) ? "off" : "on"}`)
        .join(",");
}

/**
 * The icon classes that an installed plugin gives to notes of type `plugin` and the given MIME
 * type, if a manifest names one.
 */
export function getPluginNoteTypeIcon(mime: string) {
    const icon = getPluginNoteTypes()?.byMime.get(mime)?.icon;
    return icon ? `bx ${icon}` : undefined;
}

/**
 * The extension, without the dot, of the file that holds a note of type `plugin` and the given
 * MIME type: the first that its manifest lists.
 */
export function getPluginNoteTypeExtension(mime: string) {
    return getPluginNoteTypes()?.byMime.get(mime)?.extensions?.[0];
}

/**
 * The MIME type of the plugin note type whose manifest lists the extension of `fileName`. Where
 * two plugins list the same extension, the plugin note that comes first under `_plugins` wins.
 */
export function getPluginNoteTypeOfFile(fileName: string) {
    const extension = extname(fileName).slice(1).toLowerCase();
    return extension ? getPluginNoteTypes()?.byExtension.get(extension) : undefined;
}

/**
 * The note types of the installed plugins. A note entity reads them for every plugin note it gives
 * an icon to, so the manifests are parsed once and again only after a plugin is installed or changed.
 */
function getPluginNoteTypes() {
    if (!arePluginsEnabled()) {
        return undefined;
    }

    const version = getPluginNotesVersion();
    if (pluginNoteTypes?.version !== version) {
        const byMime = new Map<string, PluginNoteTypeManifest>();
        const byExtension = new Map<string, string>();
        for (const { note, manifest } of readPluginNotes()) {
            if (isPluginNoteDisabled(note)) continue;
            for (const noteType of manifest.noteTypes ?? []) {
                byMime.set(noteType.mime, noteType);
                for (const extension of noteType.extensions ?? []) {
                    if (!byExtension.has(extension)) byExtension.set(extension, noteType.mime);
                }
            }
        }
        pluginNoteTypes = { version, byMime, byExtension };
    }
    return pluginNoteTypes;
}

let pluginNoteTypes: {
    version: string,
    byMime: Map<string, PluginNoteTypeManifest>,
    byExtension: Map<string, string>
} | undefined;

function getPluginNoteId(pluginId: string) {
    return `_plugin_${pluginId}`;
}

function assertPluginsEnabled() {
    if (!arePluginsEnabled()) {
        throw new ForbiddenError(
            "Plugins are disabled. Set [Security] pluginsEnabled=true in config.ini or "
            + "TRILIUM_SECURITY_PLUGINS_ENABLED=true to enable."
        );
    }
}

function getPluginNoteOrThrow(pluginId: string) {
    assertPluginsEnabled();
    const noteId = getPluginNoteId(pluginId);
    const note = becca.getNote(PLUGINS_NOTE_ID)?.getChildNotes().find((child) => child.noteId === noteId);
    if (!note) {
        throw new NotFoundError(`The plugin '${pluginId}' is not installed.`);
    }
    return note;
}

function isPluginNoteDisabled(note: BNote) {
    return note.hasOwnedLabel(PLUGIN_DISABLED_LABEL);
}

/** The children of {@link PLUGINS_NOTE_ID} that hold a valid manifest, each with its manifest. */
function readPluginNotes() {
    const plugins: { note: BNote, manifest: PluginManifest }[] = [];
    for (const note of becca.getNote(PLUGINS_NOTE_ID)?.getChildNotes() ?? []) {
        const content = note.getContent();
        if (typeof content !== "string") continue;
        try {
            plugins.push({ note, manifest: parsePluginManifest(JSON.parse(content)) });
        } catch {
            // The note does not hold a valid manifest, so it is not a plugin.
        }
    }
    return plugins;
}

function getPartTitle(fileName: string, index: number, count: number) {
    return `${fileName}.part${index}of${count}`;
}

/**
 * The attachments of the parts of `fileName`, in order.
 *
 * @returns `null` unless every part is there, all of the same count.
 */
function findParts(attachments: BAttachment[], fileName: string) {
    const first = attachments.find((attachment) => attachment.title.startsWith(`${fileName}.part1of`));
    const count = Number(first?.title.slice(`${fileName}.part1of`.length));
    if (!Number.isInteger(count) || count < 2) return null;

    const byTitle = new Map(attachments.map((attachment) => [ attachment.title, attachment ]));
    const parts: BAttachment[] = [];
    for (let index = 1; index <= count; index++) {
        const part = byTitle.get(getPartTitle(fileName, index, count));
        if (!part) return null;
        parts.push(part);
    }
    return parts;
}

function joinParts(parts: Uint8Array[]) {
    if (parts.length === 1) return parts[0];
    const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
    }
    return joined;
}

function readManifest(file: Uint8Array | undefined) {
    if (!file) {
        throw new ValidationError(`The plugin package has no '${PLUGIN_MANIFEST_FILE}'.`);
    }

    try {
        return parsePluginManifest(JSON.parse(decodeUtf8(file)));
    } catch (e) {
        throw new ValidationError((e as Error).message);
    }
}
