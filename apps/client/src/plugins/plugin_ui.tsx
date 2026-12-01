import { toLanguageTag } from "@triliumnext/commons/src/lib/i18n.js";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import type { PluginOptionScope, PluginOptionValues } from "@triliumnext/commons";
import { getPluginResourceId, isBundledResource } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import { parsePluginOptionName } from "@triliumnext/commons/src/lib/plugin_options.js";
import type CodeMirror from "@triliumnext/codemirror";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { createContext } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { getCurrentLanguage } from "../services/i18n.js";
import { getNoteImageUrl } from "../services/image_urls.js";
import server from "../services/server.js";
import { useEditorSpacedUpdate } from "../widgets/react/hooks/editor.js";
import { useTriliumEvent } from "../widgets/react/hooks/events.js";
import { useEffectiveReadOnly } from "../widgets/react/hooks/note_context.js";
import { useColorScheme } from "../widgets/react/hooks/options.js";
import { OverlayControlButton } from "../widgets/react/OverlayControlGroup.js";
import type { TypeWidgetProps } from "../widgets/type_widgets/type_widget.js";
import { usePluginHighlighting } from "./plugin_sandbox.js";
import { getPluginManifestOfMime } from "./plugins.js";

/** What the type widget of the note gives to the note type component of a plugin and to the members below. */
export const PluginNoteContext = createContext<TypeWidgetProps | null>(null);

function useTypeWidgetProps() {
    const props = useContext(PluginNoteContext);
    if (!props) {
        throw new Error("This can be used only inside the note type component of a plugin.");
    }
    return props;
}

function useNote(): ui.PluginNote {
    return useTypeWidgetProps().note;
}

// The classes of the `Button` component, which is not used itself: it brings in the keyboard
// shortcuts, which must not load with the UI runtime.
function Button({ text, onClick, primary, disabled }: ui.ButtonProps) {
    return (
        <button type="button" className={primary ? "btn btn-primary" : "btn btn-secondary"} disabled={disabled} onClick={() => onClick()}>
            {text}
        </button>
    );
}

function useResource(id: string): ui.PluginResource {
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
            // Imported on demand, as the dialog service brings in the keyboard shortcuts.
            const { requireResources } = await import("../services/dialog.js");
            const installed = await requireResources([ managerId ]);
            await check();
            return installed;
        }
    }), [ status, key, manifest.id, id, resource, managerId, check ]);
}

function usePluginOptions(scope: PluginOptionScope): ui.PluginOptions {
    const { note } = useTypeWidgetProps();
    const pluginId = getPluginManifestOfMime(note.mime)?.id;
    if (!pluginId) {
        throw new Error("No installed plugin displays this note.");
    }
    const [ values, setValues ] = useState<Record<string, string>>();

    const load = useCallback(async () => {
        const options = await server.get<PluginOptionValues>(`plugins/${pluginId}/options`);
        setValues(options[scope]);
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
        }
    }), [ values, pluginId, scope ]);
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

function useNoteContent(editor: ui.NoteContentEditor): ui.NoteContentHandle {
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

function useLanguage() {
    return toLanguageTag(getCurrentLanguage());
}

function useNotePreview(): ui.NotePreview {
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

// Loaded on demand, as it brings in the zoom and pan library. It offers the zoom and pan keys
// only, without the keys of image notes that move between the images of a folder.
const LazyImageViewer = lazy(async () => {
    const [ { default: Viewer }, { ZOOM_PAN_HINTS } ] = await Promise.all([
        import("../widgets/react/ImageViewer.js"),
        import("../widgets/react/zoom_pan_keyboard.js")
    ]);
    return { default: (props: ui.ImageViewerProps) => <Viewer {...props} shortcutHints={ZOOM_PAN_HINTS} /> };
});

function ImageViewer(props: ui.ImageViewerProps) {
    return (
        <Suspense fallback={null}>
            <LazyImageViewer {...props} />
        </Suspense>
    );
}

// Loaded on demand, as the split editor brings in the code editor.
const LazySvgSplitEditor = lazy(() => import("../widgets/type_widgets/helpers/SvgSplitEditor.js"));

function SvgSplitEditor({ renderSvg, liveSvg, placeholder, samples, followsColorScheme, previewActions }: ui.SvgSplitEditorProps) {
    const props = useTypeWidgetProps();
    const [ editor, setEditor ] = useState<CodeMirror | null>(null);
    usePluginHighlighting(editor, props.note.mime);

    return (
        <Suspense fallback={null}>
            <LazySvgSplitEditor
                {...props}
                attachmentTitle={NOTE_TYPE_IMAGE_ATTACHMENTS.plugin}
                renderSvg={renderSvg}
                liveSvg={liveSvg}
                pictureAsImage
                followsColorScheme={followsColorScheme}
                noteType="plugin"
                placeholder={placeholder}
                samples={samples}
                editorRef={setEditor}
                previewControls={previewActions?.map((action) => <OverlayControlButton key={action.title} {...action} />)}
            />
        </Suspense>
    );
}

/** The module that plugins import as `@triliumnext/plugin-sdk/ui`. Its type keeps it complete. */
export const pluginUi: typeof ui = {
    ...ui, useNote, useNoteContent, useNotePreview, ImageViewer, useColorScheme, useLanguage, useResource,
    usePluginOptions, SvgSplitEditor, Button
};
