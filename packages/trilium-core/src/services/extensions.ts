import {
    EXTENSION_MANIFEST_FILE, type ExtensionList, type ExtensionManifest, type ExtensionSource,
    type InstalledExtension, isValidSettingValue, parseExtensionManifest, resolveExtensionSettings
} from "@triliumnext/commons";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { NotFoundError, ValidationError } from "../errors";
import config from "./config.js";
import mimeService from "./import/mime.js";
import noteService from "./notes.js";
import { getSql } from "./sql/index.js";
import { decodeUtf8 } from "./utils/binary.js";
import { getZipProvider } from "./zip_provider.js";

/** The hidden note whose children are the installed extensions. */
export const EXTENSIONS_NOTE_ID = "_extensions";

const SOURCE_LABEL = "extensionSource";
const DOWNLOADS_LABEL = "extensionDownloads";
const RELEASE_DATE_LABEL = "extensionReleaseDate";
const INSTALLED_AT_LABEL = "extensionInstalledAt";
const SETTINGS_LABEL = "extensionSettings";
const DISABLED_LABEL = "extensionDisabled";

/** The largest package that is installed, unpacked or not. */
const MAX_PACKAGE_SIZE = 50 * 1024 * 1024;

const IMAGE_EXTENSIONS = /\.(png|svg|jpe?g|webp|gif)$/i;

/** What a release adds to a package: where it came from and what the source says about it. */
export interface ExtensionReleaseInfo {
    source: ExtensionSource;
    downloads?: number;
    releaseDate?: string;
}

/**
 * Installs an extension package, replacing an installed extension of the same ID but keeping its
 * settings and whether it is on.
 *
 * The extension becomes the note `_extension_<id>` under {@link EXTENSIONS_NOTE_ID}, which holds
 * the manifest. Each script and stylesheet becomes a child note with the label that makes Trilium
 * run it, as a hand-written script or CSS note has, and the logo is an attachment.
 */
export async function installExtension(zip: Uint8Array, release: ExtensionReleaseInfo): Promise<ExtensionManifest> {
    if (zip.length > MAX_PACKAGE_SIZE) {
        throw new ValidationError("The extension package is larger than 50 MB.");
    }
    const files = await readPackage(zip);
    const manifestFile = files.get(EXTENSION_MANIFEST_FILE);
    if (!manifestFile) {
        throw new ValidationError(`The package has no ${EXTENSION_MANIFEST_FILE}.`);
    }
    let manifest: ExtensionManifest;
    try {
        manifest = parseExtensionManifest(JSON.parse(decodeUtf8(manifestFile)), new Set(files.keys()));
    } catch (e) {
        throw new ValidationError(`The extension is not valid: ${e instanceof Error ? e.message : String(e)}`);
    }

    getSql().transactional(() => {
        const noteId = getExtensionNoteId(manifest.id);
        const existing = becca.getNote(noteId);
        const enabled = !existing?.hasOwnedLabel(DISABLED_LABEL);
        const storedSettings = existing ? readStoredSettings(existing) : {};
        const note = existing ?? noteService.createNewNote({
            noteId,
            parentNoteId: EXTENSIONS_NOTE_ID,
            title: manifest.name,
            type: "code",
            mime: "application/json",
            content: ""
        }).note;

        note.title = manifest.name;
        note.save();
        note.setContent(JSON.stringify(manifest, null, 4));
        setLabel(note, SOURCE_LABEL, JSON.stringify(release.source));
        setLabel(note, DOWNLOADS_LABEL, release.downloads === undefined ? undefined : String(release.downloads));
        setLabel(note, RELEASE_DATE_LABEL, release.releaseDate ?? manifest.releaseDate);
        setLabel(note, INSTALLED_AT_LABEL, new Date().toISOString());
        setLabel(note, SETTINGS_LABEL, JSON.stringify(resolveExtensionSettings(manifest, storedSettings)));
        setLabel(note, "iconClass", manifest.icon && !IMAGE_EXTENSIONS.test(manifest.icon) ? `bx ${manifest.icon}` : "bx bx-extension");

        for (const attachment of note.getAttachments()) {
            attachment.markAsDeleted();
        }
        if (manifest.icon && IMAGE_EXTENSIONS.test(manifest.icon)) {
            const content = files.get(manifest.icon);
            if (content) {
                note.saveAttachment({ role: "image", mime: mimeService.getMime(manifest.icon) || "image/png", title: manifest.icon, content });
            }
        }

        for (const child of note.getChildNotes()) {
            child.deleteNote();
        }
        for (const file of getFileNotes(manifest)) {
            const content = files.get(file.path);
            if (!content) continue;
            const child = noteService.createNewNote({
                parentNoteId: noteId,
                title: file.label === "appTheme" ? manifest.name : file.path,
                type: "code",
                mime: file.mime,
                content: decodeUtf8(content)
            }).note;
            child.setLabel(enabled || !file.canDisable ? file.label : `disabled:${file.label}`, file.value);
            if (file.base) child.setLabel("appThemeBase", file.base);
        }
        writeSettingsIntoStylesheets(note, manifest, resolveExtensionSettings(manifest, storedSettings));
    });

    return manifest;
}

/** Lists the installed extensions, leaving out a note whose manifest no longer parses. */
export function getInstalledExtensions(): ExtensionList {
    const extensions: InstalledExtension[] = [];
    for (const note of becca.getNote(EXTENSIONS_NOTE_ID)?.getChildNotes() ?? []) {
        const extension = toInstalledExtension(note);
        if (extension) extensions.push(extension);
    }
    extensions.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
    return { extensions, backendScriptingEnabled: config.Security.backendScriptingEnabled };
}

/** Turns a plugin on or off by renaming the labels of its notes, as the Content Manager does. */
export function setExtensionEnabled(id: string, enabled: boolean) {
    const note = getExtensionNoteOrThrow(id);
    getSql().transactional(() => {
        setLabel(note, DISABLED_LABEL, enabled ? undefined : "");
        for (const child of note.getChildNotes()) {
            for (const attribute of child.getOwnedAttributes()) {
                if (attribute.type !== "label") continue;
                const baseName = attribute.name.replace(/^disabled:/, "");
                if (![ "run", "widget", "appCss" ].includes(baseName)) continue;
                const name = enabled ? baseName : `disabled:${baseName}`;
                if (name === attribute.name) continue;
                const value = attribute.value;
                attribute.markAsDeleted();
                child.addLabel(name, value);
            }
        }
    });
}

/** Stores the settings of a plugin, keeping only the keys its manifest declares with a valid value. */
export function setExtensionSettings(id: string, values: Record<string, unknown>) {
    const note = getExtensionNoteOrThrow(id);
    const manifest = readManifest(note);
    if (!manifest) throw new NotFoundError(`Extension '${id}' has no valid manifest.`);
    for (const setting of manifest.settings ?? []) {
        if (setting.key in values && !isValidSettingValue(setting, values[setting.key])) {
            throw new ValidationError(`The value of the setting '${setting.key}' is not valid.`);
        }
    }
    const settings = resolveExtensionSettings(manifest, { ...readStoredSettings(note), ...values });
    getSql().transactional(() => {
        setLabel(note, SETTINGS_LABEL, JSON.stringify(settings));
        writeSettingsIntoStylesheets(note, manifest, settings);
    });
    return settings;
}

/** The settings of the extension that the script note `noteId` belongs to, for the script API. */
export function getExtensionSettingsOfScript(noteId: string) {
    const note = findExtensionNoteOf(becca.getNote(noteId));
    if (!note) return {};
    const manifest = readManifest(note);
    return manifest ? resolveExtensionSettings(manifest, readStoredSettings(note)) : {};
}

export function getExtensionSettings(id: string) {
    const note = getExtensionNoteOrThrow(id);
    const manifest = readManifest(note);
    return manifest ? resolveExtensionSettings(manifest, readStoredSettings(note)) : {};
}

export function uninstallExtension(id: string) {
    const note = getExtensionNoteOrThrow(id);
    getSql().transactional(() => note.deleteNote());
}

/** Where an installed extension came from, for an update. */
export function getExtensionSource(id: string): ExtensionSource {
    return readSource(getExtensionNoteOrThrow(id));
}

/** The values that select a theme extension in the `theme` option, with the note that holds it. */
export function getExtensionThemeNotes() {
    const notes: BNote[] = [];
    for (const extension of becca.getNote(EXTENSIONS_NOTE_ID)?.getChildNotes() ?? []) {
        for (const child of extension.getChildNotes()) {
            if (child.hasOwnedLabel("appTheme")) notes.push(child);
        }
    }
    return notes;
}

/**
 * The notes of the installed extensions that carry the label, which `attributes.getNotesWithLabel()`
 * misses: its search leaves out the hidden subtree.
 */
export function getExtensionNotesWithLabel(name: string, value?: string) {
    const notes: BNote[] = [];
    for (const extension of becca.getNote(EXTENSIONS_NOTE_ID)?.getChildNotes() ?? []) {
        for (const child of extension.getChildNotes()) {
            if (child.hasOwnedLabel(name, value)) notes.push(child);
        }
    }
    return notes;
}

export function getExtensionNoteId(id: string) {
    return `_extension_${id}`;
}

function toInstalledExtension(note: BNote): InstalledExtension | undefined {
    const manifest = readManifest(note);
    if (!manifest) return undefined;
    const icon = manifest.icon && IMAGE_EXTENSIONS.test(manifest.icon) ? note.getAttachmentByTitle(manifest.icon) : undefined;
    const downloads = Number(note.getOwnedLabelValue(DOWNLOADS_LABEL));
    const installedAt = note.getOwnedLabelValue(INSTALLED_AT_LABEL) ?? note.dateCreated ?? "";
    const theme = note.getChildNotes().find((child) => child.hasOwnedLabel("appTheme"));
    return {
        manifest,
        enabled: !note.hasOwnedLabel(DISABLED_LABEL),
        source: readSource(note),
        downloads: Number.isFinite(downloads) && note.getOwnedLabelValue(DOWNLOADS_LABEL) ? downloads : undefined,
        releaseDate: note.getOwnedLabelValue(RELEASE_DATE_LABEL) ?? installedAt,
        installedAt,
        iconUrl: icon?.attachmentId ? `api/attachments/${icon.attachmentId}/image/${encodeURIComponent(icon.title)}` : undefined,
        themeValue: theme?.getOwnedLabelValue("appTheme") ?? undefined,
        settings: resolveExtensionSettings(manifest, readStoredSettings(note))
    };
}

/** The notes that a manifest turns into, with the label that makes Trilium use each. */
function getFileNotes(manifest: ExtensionManifest) {
    const notes: { path: string, mime: string, label: string, value?: string, base?: string, canDisable: boolean }[] = [];
    if (manifest.theme) {
        notes.push({ path: manifest.theme, mime: "text/css", label: "appTheme", value: `extension-${manifest.id}`, base: manifest.themeBase, canDisable: false });
    }
    for (const path of manifest.frontend ?? []) {
        notes.push({ path, mime: "application/javascript;env=frontend", label: "run", value: "frontendStartup", canDisable: true });
    }
    for (const path of manifest.backend ?? []) {
        notes.push({ path, mime: "application/javascript;env=backend", label: "run", value: "backendStartup", canDisable: true });
    }
    for (const path of manifest.widgets ?? []) {
        notes.push({ path, mime: "application/javascript;env=frontend", label: "widget", canDisable: true });
    }
    for (const path of manifest.styles ?? []) {
        notes.push({ path, mime: "text/css", label: "appCss", canDisable: true });
    }
    return notes;
}

/**
 * Reads the files of a zip, with paths relative to its manifest: an archive of a repository puts
 * everything in one folder, which is stripped.
 */
async function readPackage(zip: Uint8Array) {
    const entries = new Map<string, Uint8Array>();
    let total = 0;
    await getZipProvider().readZipFile(zip, async (entry, readContent) => {
        if (entry.fileName.endsWith("/")) return;
        const content = await readContent();
        total += content.length;
        if (total > MAX_PACKAGE_SIZE) {
            throw new ValidationError("The unpacked extension is larger than 50 MB.");
        }
        entries.set(entry.fileName.replace(/\\/g, "/"), content);
    });

    const manifestPaths = [ ...entries.keys() ]
        .filter((path) => path === EXTENSION_MANIFEST_FILE || path.endsWith(`/${EXTENSION_MANIFEST_FILE}`))
        .sort((a, b) => a.split("/").length - b.split("/").length);
    const prefix = manifestPaths[0]?.slice(0, -EXTENSION_MANIFEST_FILE.length) ?? "";
    const files = new Map<string, Uint8Array>();
    for (const [ path, content ] of entries) {
        if (path.startsWith(prefix)) files.set(path.slice(prefix.length), content);
    }
    return files;
}

const SETTINGS_CSS_MARKER = "\n/* The settings of the extension, written by Trilium. */\n";

/**
 * Writes the settings that declare a `cssVariable` at the end of the stylesheets of the extension,
 * replacing what an earlier call wrote. A stylesheet whose content changes gets a new blob, and so a
 * new address that no cached copy answers.
 */
function writeSettingsIntoStylesheets(note: BNote, manifest: ExtensionManifest,
    settings: Record<string, string | number | boolean>) {
    const declarations = (manifest.settings ?? [])
        .filter((setting) => setting.cssVariable && setting.key in settings)
        .map((setting) => `    ${setting.cssVariable}: ${toCssValue(settings[setting.key])};`);
    for (const child of note.getChildNotes()) {
        const isStylesheet = child.getOwnedAttributes().some((attribute) => attribute.type === "label"
            && /^(disabled:)?(appTheme|appCss)$/.test(attribute.name));
        if (!isStylesheet) continue;
        const content = String(child.getContent());
        const original = content.split(SETTINGS_CSS_MARKER)[0];
        const written = declarations.length
            ? `${original}${SETTINGS_CSS_MARKER}:root:root:root {\n${declarations.join("\n")}\n}\n`
            : original;
        if (written !== content) child.setContent(written);
    }
}

/** A setting as a CSS value, without the characters that could end the declaration. */
function toCssValue(value: string | number | boolean) {
    if (typeof value === "boolean") return value ? "1" : "0";
    return String(value).replace(/[;{}<>\\]/g, "").trim() || "initial";
}

function readManifest(note: BNote): ExtensionManifest | undefined {
    const content = note.getContent();
    if (typeof content !== "string") return undefined;
    try {
        const raw = JSON.parse(content);
        // Every file it names was checked at install time, so the check only has to accept them.
        const files = new Set<string>();
        for (const key of [ "icon", "theme", "frontend", "backend", "widgets", "styles" ]) {
            for (const file of [ raw?.[key] ].flat()) {
                if (typeof file === "string") files.add(file);
            }
        }
        return parseExtensionManifest(raw, files);
    } catch {
        return undefined;
    }
}

function readStoredSettings(note: BNote): Record<string, unknown> {
    try {
        const value = JSON.parse(note.getOwnedLabelValue(SETTINGS_LABEL) ?? "{}");
        return value && typeof value === "object" ? value : {};
    } catch {
        return {};
    }
}

function readSource(note: BNote): ExtensionSource {
    try {
        const source = JSON.parse(note.getOwnedLabelValue(SOURCE_LABEL) ?? "");
        if (source && typeof source.kind === "string") return source;
    } catch {
        // An extension installed without a recorded source counts as installed from a file.
    }
    return { kind: "file" };
}

function findExtensionNoteOf(note: BNote | null | undefined): BNote | undefined {
    for (const parent of note?.getParentNotes() ?? []) {
        if (parent.getParentNotes().some((grandParent) => grandParent.noteId === EXTENSIONS_NOTE_ID)) {
            return parent;
        }
    }
    return undefined;
}

function getExtensionNoteOrThrow(id: string) {
    const note = becca.getNote(getExtensionNoteId(id));
    if (!note || !note.getParentNotes().some((parent) => parent.noteId === EXTENSIONS_NOTE_ID)) {
        throw new NotFoundError(`Extension '${id}' is not installed.`);
    }
    return note;
}

/** Sets a label to a value, or removes it for `undefined`. */
function setLabel(note: BNote, name: string, value: string | undefined) {
    if (value === undefined) {
        note.removeLabel(name);
    } else {
        note.setLabel(name, value);
    }
}
