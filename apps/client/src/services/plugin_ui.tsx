import type { ResourcesStatusResponse } from "@triliumnext/commons";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import { getPluginResourceId } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import type { ScriptFNote } from "@triliumnext/commons/src/lib/script_api.js";
import type CodeMirror from "@triliumnext/codemirror";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { createContext } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useCallback, useContext, useEffect, useMemo, useState } from "preact/hooks";

import { useEditorSpacedUpdate } from "../widgets/react/hooks/editor.js";
import { useEffectiveReadOnly } from "../widgets/react/hooks/note_context.js";
import { useColorScheme } from "../widgets/react/hooks/options.js";
import { OverlayControlButton } from "../widgets/react/OverlayControlGroup.js";
import type { TypeWidgetProps } from "../widgets/type_widgets/type_widget.js";
import { getPluginManifestOfMime } from "./plugins.js";
import server from "./server.js";

/** What the type widget of the note gives to the note type component of a plugin and to the members below. */
export const PluginNoteContext = createContext<TypeWidgetProps | null>(null);

function useTypeWidgetProps() {
    const props = useContext(PluginNoteContext);
    if (!props) {
        throw new Error("This can be used only inside the note type component of a plugin.");
    }
    return props;
}

function useNote() {
    // `ScriptFNote` is the documented part of `FNote`, which TypeScript does not see as a subtype of it.
    return useTypeWidgetProps().note as unknown as ScriptFNote;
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

    const check = useCallback(async () => {
        try {
            const { resources } = await server.getWithSilentErrors<ResourcesStatusResponse>(`resources?ids=${managerId}`);
            setStatus(resources[0]?.installed ? "installed" : "missing");
        } catch {
            // The standalone and mobile apps have no resource manager.
            setStatus("unsupported");
        }
    }, [ managerId ]);
    useEffect(() => {
        void check();
    }, [ check ]);

    return useMemo(() => ({
        status,
        url: status === "installed"
            ? new URL(`api/plugins/${manifest.id}/resources/${id}/${resource.sha256.slice(0, 12)}/`, document.baseURI).href
            : undefined,
        size: resource.size,
        async download() {
            // Imported on demand, as the dialog service brings in the keyboard shortcuts.
            const { requireResources } = await import("./dialog.js");
            const installed = await requireResources([ managerId ]);
            await check();
            return installed;
        }
    }), [ status, manifest.id, id, resource.sha256, resource.size, managerId, check ]);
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

// Loaded on demand, as the split editor brings in the code editor.
const LazySvgSplitEditor = lazy(() => import("../widgets/type_widgets/helpers/SvgSplitEditor.js"));

function SvgSplitEditor({ renderSvg, renderPreview, placeholder, samples, highlight, followsColorScheme, previewActions }: ui.SvgSplitEditorProps) {
    const props = useTypeWidgetProps();
    const setupEditor = useCallback((editor: CodeMirror | null) => {
        editor?.setStreamLanguage(highlight ?? null);
    }, [ highlight ]);

    return (
        <Suspense fallback={null}>
            <LazySvgSplitEditor
                {...props}
                attachmentTitle={NOTE_TYPE_IMAGE_ATTACHMENTS.plugin}
                renderSvg={renderSvg}
                renderPreview={renderPreview}
                followsColorScheme={followsColorScheme}
                noteType="plugin"
                placeholder={placeholder}
                samples={samples}
                editorRef={setupEditor}
                previewControls={previewActions?.map((action) => <OverlayControlButton key={action.title} {...action} />)}
            />
        </Suspense>
    );
}

/** The module that plugins import as `@triliumnext/plugin-sdk/ui`. Its type keeps it complete. */
export const pluginUi: typeof ui = { ...ui, useNote, useNoteContent, useColorScheme, useResource, SvgSplitEditor };
