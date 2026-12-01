import { t } from "../../services/i18n";
import { PluginNoteContext } from "../../plugins/plugin_host";
import { getPluginOfMime } from "../../plugins/plugins";
import NoItems from "../react/NoItems";
import PluginFrame from "./PluginFrame";
import { TypeWidgetProps } from "./type_widget";

/**
 * Displays a note of type `plugin` with the plugin that provides its MIME type, which runs in a
 * sandboxed frame. `NoteDetail` routes a note that no installed plugin displays to
 * {@link Unsupported} instead.
 */
export default function Plugin(props: TypeWidgetProps) {
    const { mime } = props.note;
    const plugin = getPluginOfMime(mime);
    if (!plugin) return undefined;

    return (
        <PluginNoteContext.Provider value={props}>
            <PluginFrame key={mime} plugin={plugin} />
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
