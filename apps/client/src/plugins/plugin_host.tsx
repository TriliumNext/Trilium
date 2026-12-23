/**
 * @module
 * What the page does for the frame of a plugin that displays a note: the hooks of the plugin API
 * that need the note, the session or the server, which the frame cannot reach. `PluginFrame.tsx`
 * calls them for the note on display and sends what they return to the frame, where the same
 * hooks of `frame/plugin_frame.tsx` hand it to the plugin.
 */

import { toLanguageTag } from "@triliumnext/commons/src/lib/i18n.js";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import type { PluginManifest, PluginOptionScope, PluginOptionValues } from "@triliumnext/commons";
import {
    getPluginResourceId, hasPluginPermission, isBundledResource, PLUGIN_MIME_PATTERN
} from "@triliumnext/commons/src/lib/plugin_manifest.js";
import { parsePluginOptionName } from "@triliumnext/commons/src/lib/plugin_options.js";
import type * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { getCurrentLanguage } from "../services/i18n.js";
import { getNoteImageUrl } from "../services/image_urls.js";
import server from "../services/server.js";
import utils from "../services/utils.js";
import { useEditorSpacedUpdate } from "../widgets/react/hooks/editor.js";
import { useTriliumEvent } from "../widgets/react/hooks/events.js";
import { useEffectiveReadOnly } from "../widgets/react/hooks/note_context.js";
import type { TypeWidgetProps } from "../widgets/type_widgets/type_widget.js";
import { getPluginManifestOfMime } from "./plugins.js";

/** What the type widget of the note gives to the members below. */
export const PluginNoteContext = createContext<TypeWidgetProps | null>(null);

function useTypeWidgetProps() {
    const props = useContext(PluginNoteContext);
    if (!props) {
        throw new Error("This can be used only inside the type widget of a plugin note.");
    }
    return props;
}

export function useResource(id: string): ui.PluginResource {
    const { note } = useTypeWidgetProps();
    const manifest = getPluginManifestOfMime(note.mime);
    const resource = manifest?.resources?.find((candidate) => candidate.id === id);
    if (!manifest || !resource) {
        throw new Error(`The manifest of the plugin declares no resource '${id}'.`);
    }
    const managerId = getPluginResourceId(manifest.id, id);
    const [ status, setStatus ] = useState<ui.PluginResource["status"]>("checking");
    // The key that the URLs of the files carry, which only the server knows how to make.
    const [ key, setKey ] = useState<string>();

    const check = useCallback(async () => {
        try {
            const access = await server.getWithSilentErrors<{ installed: boolean, key: string }>(
                `plugins/${manifest.id}/resources/${id}?root=${encodeURIComponent(getAppRoot())}`);
            setKey(access.key);
            setStatus(access.installed ? "installed" : "missing");
            return access.installed;
        } catch {
            // The standalone and mobile apps have no resource manager.
            setStatus("unsupported");
            return false;
        }
    }, [ manifest.id, id ]);
    useEffect(() => {
        void check();
    }, [ check ]);

    return useMemo(() => ({
        status,
        url: status === "installed" && key
            ? `${getAppRoot()}api/plugins/${manifest.id}/resources/${id}/${key}/${toBase64Url(getAppRoot())}/`
            : undefined,
        size: isBundledResource(resource) ? 0 : resource.size,
        async download() {
            // A resource from the package is never downloaded, and is there once the plugin has synced.
            if (isBundledResource(resource)) return check();
            // Someone else can have downloaded it since the last check.
            if (await check()) return true;
            // Imported on demand, as the dialog service brings in the keyboard shortcuts.
            const { requireResources } = await import("../services/dialog.js");
            const installed = await requireResources([ managerId ]);
            await check();
            return installed;
        }
    }), [ status, key, manifest.id, id, resource, managerId, check ]);
}

export function usePluginOptions(scope: PluginOptionScope): ui.PluginOptions {
    const { note } = useTypeWidgetProps();
    const pluginId = getPluginManifestOfMime(note.mime)?.id;
    if (!pluginId) {
        throw new Error("No installed plugin displays this note.");
    }
    const [ values, setValues ] = useState<Record<string, string>>();

    // Only the read started last is applied: an older one can answer after it, or after a write.
    const latestRead = useRef(0);
    const readsInFlight = useRef(0);
    const load = useCallback(async () => {
        const id = ++latestRead.current;
        readsInFlight.current++;
        try {
            const options = await server.get<PluginOptionValues>(`plugins/${pluginId}/options`);
            if (id === latestRead.current) setValues(options[scope]);
        } finally {
            readsInFlight.current--;
        }
    }, [ pluginId, scope ]);
    useEffect(() => {
        setValues(undefined);
        void load();
    }, [ load ]);
    // Another tab or device wrote an option of this scope.
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getPluginOptionNames().some((name) => {
            const option = parsePluginOptionName(name);
            return option?.pluginId === pluginId && option.scope === scope;
        })) {
            void load();
        }
    });

    return useMemo(() => ({
        status: values ? "ready" : "loading",
        values: values ?? {},
        async set(key: string, value: string) {
            const path = `plugins/${pluginId}/options/${scope}/${encodeURIComponent(key)}`;
            await server.put(path, { value });
            setValues((current) => {
                const next = { ...current };
                if (value) {
                    next[key] = value;
                } else {
                    delete next[key];
                }
                return next;
            });
            // A read that started before the write holds the value from before it.
            if (readsInFlight.current > 0) void load();
        }
    }), [ values, pluginId, scope, load ]);
}

/**
 * The address of the app as this client reaches it, ending in `/`. The server limits the files
 * of a resource to it, and cannot know it itself behind a proxy.
 */
function getAppRoot() {
    return new URL(".", document.baseURI).href;
}

function toBase64Url(text: string) {
    return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function useNoteContent(editor: ui.NoteContentEditor): ui.NoteContentHandle {
    const { note, noteContext } = useTypeWidgetProps();
    const readOnly = useEffectiveReadOnly(note, noteContext);
    const spacedUpdate = useEditorSpacedUpdate({
        note,
        noteContext,
        noteType: "plugin",
        onContentChange: (content) => editor.onContentChange(content),
        async getData() {
            const toSave = await editor.getContent();
            if (!toSave) return undefined;
            const { content, preview } = toSave;
            return {
                content,
                attachments: preview === undefined ? undefined : [ {
                    role: "image",
                    title: NOTE_TYPE_IMAGE_ATTACHMENTS.plugin,
                    mime: "image/svg+xml",
                    content: preview,
                    position: 0
                } ]
            };
        }
    });

    const scheduleSave = useCallback(() => {
        if (!readOnly) spacedUpdate.scheduleUpdate();
    }, [ readOnly, spacedUpdate ]);
    return useMemo(() => ({ scheduleSave, readOnly }), [ scheduleSave, readOnly ]);
}

export function useLanguage() {
    return toLanguageTag(getCurrentLanguage());
}

export function useNotePreview(): ui.NotePreview {
    const { note } = useTypeWidgetProps();
    const [ preview, setPreview ] = useState<ui.NotePreview>({ status: "checking" });

    // The component stays mounted from one note to the next, so the answer for an earlier note,
    // or an earlier one for this note, can arrive after a later request was made.
    const latestRequest = useRef(0);
    const refresh = useCallback(async () => {
        const request = ++latestRequest.current;
        const attachments = await note.getAttachments();
        if (request !== latestRequest.current) return;
        const picture = attachments.find((attachment) => attachment.title === NOTE_TYPE_IMAGE_ATTACHMENTS.plugin);
        setPreview(picture
            ? { status: "saved", url: getNoteImageUrl(note.noteId, note.title, `blobId=${picture.blobId}`) }
            : { status: "missing" });
    }, [ note ]);
    useEffect(() => {
        setPreview({ status: "checking" });
        void refresh();
    }, [ refresh ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttachmentRows().some((row) => row.ownerId === note.noteId)) void refresh();
    });

    return preview;
}

/** The largest file that a plugin can hand to {@link downloadPluginFile}, in bytes. */
export const MAX_PLUGIN_DOWNLOAD_SIZE = 100 * 1024 * 1024;

/**
 * Saves a file that the frame of a plugin handed over, as the frame is sandboxed without
 * downloads. The file goes through a `data:` URL, as the click that asked for it happened in the
 * frame and leaves the page no user activation, without which a `blob:` download is blocked.
 *
 * @throws when the manifest does not ask for the `downloads` permission, or the file is invalid.
 */
export async function downloadPluginFile(manifest: PluginManifest, file: ui.DownloadedFile) {
    if (!hasPluginPermission(manifest, "downloads")) {
        throw new Error(`The plugin '${manifest.id}' cannot save files, as its manifest does not ask for the permission 'downloads'.`);
    }

    const { name, mime, data } = (file ?? {}) as Partial<ui.DownloadedFile>;
    if (typeof data !== "string" && !(data instanceof Blob)) {
        throw new Error("A file to save needs its data as a Blob or a string.");
    }
    const type = typeof mime === "string" && PLUGIN_MIME_PATTERN.test(mime) ? mime : "application/octet-stream";
    const blob = new Blob([ data ], { type });
    if (blob.size > MAX_PLUGIN_DOWNLOAD_SIZE) {
        throw new Error(`A file that a plugin saves can have at most ${MAX_PLUGIN_DOWNLOAD_SIZE} bytes.`);
    }

    utils.triggerDownload(getDownloadName(name), await readAsDataUrl(blob));
}

/** The last part of a file name that a plugin gave, without the characters that no file name holds. */
function getDownloadName(name: unknown) {
    const lastPart = typeof name === "string" ? name.split(/[\\/]/).pop() ?? "" : "";
    // eslint-disable-next-line no-control-regex
    const cleaned = lastPart.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim().slice(0, 200);
    return cleaned.replace(/^\.+/, "") || "download";
}

function readAsDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
        reader.readAsDataURL(blob);
    });
}
