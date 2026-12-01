import {
    getPluginScriptFile, getPluginScriptSources, type InstalledPlugin, parsePluginManifest, PLUGIN_ENTRY_FILE,
    PLUGIN_MANIFEST_FILE, type PluginManifest
} from "@triliumnext/commons";

import becca from "../becca/becca.js";
import { ForbiddenError, ValidationError } from "../errors";
import config from "./config.js";
import mimeService from "./import/mime.js";
import noteService from "./notes.js";
import { getPlatform } from "./platform.js";
import { getSql } from "./sql/index.js";
import { decodeUtf8 } from "./utils/binary.js";
import { getZipProvider } from "./zip_provider.js";

/** The hidden note whose children are the installed plugins. */
export const PLUGINS_NOTE_ID = "_plugins";

/**
 * Installs a plugin package, replacing an installed plugin of the same ID.
 *
 * A plugin is a child note of {@link PLUGINS_NOTE_ID} that holds the manifest as its content and
 * every other file of the package as an attachment.
 */
export async function installPlugin(zip: Uint8Array): Promise<PluginManifest> {
    if (!arePluginsEnabled()) {
        throw new ForbiddenError(
            "Plugins are disabled. Set [Security] pluginsEnabled=true in config.ini or "
            + "TRILIUM_SECURITY_PLUGINS_ENABLED=true to enable. WARNING: Plugins are not sandboxed and have full access to your notes."
        );
    }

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
    for (const file of getPluginScriptSources(manifest).map(getPluginScriptFile)) {
        if (!files.has(file)) {
            throw new ValidationError(`The plugin package has no '${file}', which its manifest names.`);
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
            if (!files.has(attachment.title)) {
                attachment.markAsDeleted();
            }
        }
        for (const [ title, content ] of files) {
            const mime = title.endsWith(".js") ? "text/javascript" : mimeService.getMime(title) || "application/octet-stream";
            note.saveAttachment({ role: "file", mime, title, content }, "title");
        }
    });

    return manifest;
}

/**
 * The attachment that holds the file `fileName` of the package of an installed plugin, such as
 * the archive of a resource that comes in the package.
 */
export function getPluginFile(pluginId: string, fileName: string) {
    if (!getInstalledPlugins().some(({ manifest }) => manifest.id === pluginId)) {
        return null;
    }
    return becca.getNote(getPluginNoteId(pluginId))?.getAttachmentByTitle(fileName) ?? null;
}

/**
 * Whether the instance runs plugins, which `[Security] pluginsEnabled` of `config.ini` decides.
 * Without it the plugin notes stay in the database and sync, but nothing lists, runs or installs one.
 */
export function arePluginsEnabled() {
    return config.Security.pluginsEnabled;
}

/**
 * Lists the installed plugins, leaving out a note that is not a loadable plugin. Safe mode lists
 * none, and neither does an instance where {@link arePluginsEnabled} is `false`.
 */
export function getInstalledPlugins(): InstalledPlugin[] {
    if (!arePluginsEnabled() || getPlatform().getEnv("TRILIUM_SAFE_MODE")) {
        return [];
    }

    const plugins: InstalledPlugin[] = [];
    for (const note of becca.getNote(PLUGINS_NOTE_ID)?.getChildNotes() ?? []) {
        const entry = note.getAttachmentByTitle(PLUGIN_ENTRY_FILE);
        const content = note.getContent();
        if (!entry?.attachmentId || typeof content !== "string") {
            continue;
        }

        try {
            const manifest = parsePluginManifest(JSON.parse(content));
            const scriptAttachmentIds: Record<string, string> = {};
            for (const file of getPluginScriptSources(manifest).map(getPluginScriptFile)) {
                const attachmentId = note.getAttachmentByTitle(file)?.attachmentId;
                if (attachmentId) scriptAttachmentIds[file] = attachmentId;
            }
            plugins.push({ manifest, entryAttachmentId: entry.attachmentId, scriptAttachmentIds });
        } catch {
            // The note does not hold a valid manifest, so it is not a plugin.
        }
    }
    return plugins;
}

/**
 * The icon classes that an installed plugin gives to notes of type `plugin` and the given MIME
 * type, if a manifest names one. A note entity reads it for every plugin note it gives an icon to,
 * so the manifests are parsed once and again only after a plugin is installed or changed.
 */
export function getPluginNoteTypeIcon(mime: string) {
    if (!arePluginsEnabled()) {
        return undefined;
    }

    const pluginNotes = becca.getNote(PLUGINS_NOTE_ID)?.getChildNotes() ?? [];
    const version = pluginNotes.map((note) => `${note.noteId}:${note.blobId}`).join(",");
    if (noteTypeIcons?.version !== version) {
        const icons = new Map<string, string>();
        for (const note of pluginNotes) {
            try {
                for (const { mime, icon } of parsePluginManifest(JSON.parse(String(note.getContent()))).noteTypes ?? []) {
                    if (icon) icons.set(mime, `bx ${icon}`);
                }
            } catch {
                // The note does not hold a valid manifest, so it is not a plugin.
            }
        }
        noteTypeIcons = { version, icons };
    }
    return noteTypeIcons.icons.get(mime);
}

let noteTypeIcons: { version: string, icons: Map<string, string> } | undefined;

function getPluginNoteId(pluginId: string) {
    return `_plugin_${pluginId}`;
}

function readManifest(file: Uint8Array | undefined) {
    if (!file) {
        throw new ValidationError(`The plugin package has no '${PLUGIN_MANIFEST_FILE}'.`);
    }

    try {
        return parsePluginManifest(JSON.parse(decodeUtf8(file)));
    } catch (e) {
        throw new ValidationError(e instanceof Error ? e.message : String(e));
    }
}
