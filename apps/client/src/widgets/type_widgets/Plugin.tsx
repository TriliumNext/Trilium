import type { PluginNoteType } from "@triliumnext/commons/src/lib/plugin_ui.js";
import type { ComponentChildren } from "preact";
import { useEffect, useErrorBoundary, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { PluginNoteContext } from "../../services/plugin_ui";
import { getPluginNoteType, getSandboxedPluginOfMime } from "../../services/plugins";
import NoItems from "../react/NoItems";
import PluginFrame from "./PluginFrame";
import { TypeWidgetProps } from "./type_widget";

/**
 * Displays a note of type `plugin` with the component that an installed plugin provides for its
 * MIME type: in the page, or in a frame of its own for a plugin whose manifest sets `sandbox`.
 */
export default function Plugin(props: TypeWidgetProps) {
    const { noteId, mime } = props.note;
    const [ noteType, setNoteType ] = useState<PluginNoteType>();
    const sandboxedPlugin = getSandboxedPluginOfMime(mime);

    useEffect(() => {
        let stale = false;
        setNoteType(undefined);
        if (sandboxedPlugin) return;
        void getPluginNoteType(mime).then((loaded) => {
            // A component is a function, which a state setter would call.
            if (!stale) setNoteType(() => loaded);
        });
        return () => {
            stale = true;
        };
    }, [ mime, sandboxedPlugin ]);

    if (sandboxedPlugin) {
        return (
            <PluginNoteContext.Provider value={props}>
                <PluginFrame key={mime} plugin={sandboxedPlugin} />
            </PluginNoteContext.Provider>
        );
    }
    if (!noteType) return undefined;
    const NoteType = noteType;
    return (
        <PluginNoteContext.Provider value={props}>
            <PluginErrorBoundary noteId={noteId} mime={mime}>
                <NoteType />
            </PluginErrorBoundary>
        </PluginNoteContext.Provider>
    );
}

/**
 * Stands in for a note that this client cannot display: its type is unknown to this version of
 * Trilium, or it is of type `plugin` and no installed plugin provides its MIME type.
 */
export function Unsupported({ note }: TypeWidgetProps) {
    const text = note.type === "plugin"
        ? t("unsupported_note.missing-plugin", { mime: note.mime })
        : t("unsupported_note.unknown-type", { type: note.type });

    return <NoItems className="note-detail-unsupported" icon="bx bx-unlink" text={text} />;
}

/**
 * Shows the error of a plugin component that failed to render, so that it does not take the app
 * down with it. The component stays mounted from one note to the next, as a built-in type widget
 * does, and is rendered again for the next note after an error.
 */
function PluginErrorBoundary({ noteId, mime, children }: { noteId: string, mime: string, children: ComponentChildren }) {
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;
    // The note that the component failed on, which is the only one that shows the error.
    const failedNoteIdRef = useRef<string | undefined>(undefined);
    const [ error, resetError ] = useErrorBoundary((e) => {
        failedNoteIdRef.current = noteIdRef.current;
        console.error(`The plugin for '${mime}' failed to display a note`, e);
    });
    const isErrorShown = !!error && failedNoteIdRef.current === noteId;
    useEffect(() => {
        if (error && !isErrorShown) resetError();
    }, [ error, isErrorShown, resetError ]);
    if (!isErrorShown) return <>{children}</>;

    const message = error instanceof Error ? error.message : String(error);
    return <NoItems icon="bx bx-error" text={t("plugins.note-type-error", { mime, message })} />;
}
