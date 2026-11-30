import type { PluginNoteType } from "@triliumnext/commons/src/lib/plugin_ui.js";
import type { ComponentChildren } from "preact";
import { useEffect, useErrorBoundary, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { PluginNoteContext } from "../../services/plugin_ui";
import { getPluginNoteType } from "../../services/plugins";
import NoItems from "../react/NoItems";
import { TypeWidgetProps } from "./type_widget";

/** Displays a note of type `plugin` with the component that an installed plugin provides for its MIME type. */
export default function Plugin(props: TypeWidgetProps) {
    const { noteId, mime } = props.note;
    const [ noteType, setNoteType ] = useState<PluginNoteType>();

    useEffect(() => {
        let stale = false;
        setNoteType(undefined);
        void getPluginNoteType(mime).then((loaded) => {
            // A component is a function, which a state setter would call.
            if (!stale) setNoteType(() => loaded);
        });
        return () => {
            stale = true;
        };
    }, [ mime ]);

    if (!noteType) return undefined;
    const NoteType = noteType;
    return (
        <PluginNoteContext.Provider value={props}>
            <PluginErrorBoundary key={noteId} mime={mime}>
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

/** Shows the error of a plugin component that failed to render, so that it does not take the app down with it. */
function PluginErrorBoundary({ mime, children }: { mime: string, children: ComponentChildren }) {
    const [ error ] = useErrorBoundary((e) => console.error(`The plugin for '${mime}' failed to display a note`, e));
    if (!error) return <>{children}</>;

    const message = error instanceof Error ? error.message : String(error);
    return <NoItems icon="bx bx-error" text={t("plugins.note-type-error", { mime, message })} />;
}
