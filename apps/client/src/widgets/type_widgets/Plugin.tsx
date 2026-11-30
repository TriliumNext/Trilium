import "./Plugin.css";

import { useLayoutEffect, useRef } from "preact/hooks";

import { t } from "../../services/i18n";
import { getPluginNoteType } from "../../services/plugins";
import toastService from "../../services/toast";
import NoItems from "../react/NoItems";
import { TypeWidgetProps } from "./type_widget";

/** Displays a note of type `plugin` through the note type that an installed plugin provides for its MIME type. */
export default function Plugin({ note }: TypeWidgetProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const { noteId, mime } = note;

    // A layout effect, so that the plugin releases the note while the container is still in the document.
    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        let unmounted = false;
        let dispose: void | (() => void);
        getPluginNoteType(mime).then((noteType) => {
            if (!unmounted) {
                dispose = noteType?.mount(container);
            }
        }).catch((e) => {
            console.error(`The plugin note type '${mime}' failed to display note '${noteId}'`, e);
            toastService.showError(t("plugins.note-type-error", { mime, message: e instanceof Error ? e.message : String(e) }));
        });

        return () => {
            unmounted = true;
            dispose?.();
            container.replaceChildren();
        };
    }, [ noteId, mime ]);

    return <div ref={containerRef} className="note-detail-plugin-content" />;
}

/**
 * Stands in for a note that this client cannot display: its type is unknown to this version of
 * Trilium, or it is of type `plugin` and no installed plugin provides its MIME type.
 */
export function Unsupported({ note }: TypeWidgetProps) {
    const text = note.type === "plugin"
        ? t("unsupported_note.missing-plugin", { mime: note.mime })
        : t("unsupported_note.unknown-type", { type: note.type });

    return <NoItems className="note-detail-unsupported" icon="bx bx-plug" text={text} />;
}
