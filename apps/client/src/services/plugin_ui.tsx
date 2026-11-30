import type { ScriptFNote } from "@triliumnext/commons/src/lib/script_api.js";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { createContext } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useContext } from "preact/hooks";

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

/** The title of the attachment that holds the picture a plugin drew of a note. */
const SVG_ATTACHMENT_TITLE = "plugin-export.svg";

// Loaded on demand, as the split editor brings in the code editor.
const LazySvgSplitEditor = lazy(() => import("../widgets/type_widgets/helpers/SvgSplitEditor.js"));

function SvgSplitEditor({ renderSvg, placeholder, samples }: ui.SvgSplitEditorProps) {
    const props = useTypeWidgetProps();

    return (
        <Suspense fallback={null}>
            <LazySvgSplitEditor
                {...props}
                attachmentTitle={SVG_ATTACHMENT_TITLE}
                renderSvg={renderSvg}
                noteType="plugin"
                placeholder={placeholder}
                samples={samples}
            />
        </Suspense>
    );
}

/** The module that plugins import as `@triliumnext/plugin-sdk/ui`. Its type keeps it complete. */
export const pluginUi: typeof ui = { ...ui, useNote, SvgSplitEditor };
