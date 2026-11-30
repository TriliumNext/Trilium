import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import type { ScriptFNote } from "@triliumnext/commons/src/lib/script_api.js";
import type CodeMirror from "@triliumnext/codemirror";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { createContext } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useCallback, useContext } from "preact/hooks";

import { useColorScheme } from "../widgets/react/hooks/options.js";
import { OverlayControlButton } from "../widgets/react/OverlayControlGroup.js";
import type { TypeWidgetProps } from "../widgets/type_widgets/type_widget.js";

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
export const pluginUi: typeof ui = { ...ui, useNote, useColorScheme, SvgSplitEditor };
