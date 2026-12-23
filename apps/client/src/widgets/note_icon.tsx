import "./note_icon.css";

import { t } from "i18next";

import FNote from "../entities/fnote";
import attributes from "../services/attributes";
import { useNoteIcon } from "./react/hooks/note";
import { useNoteContext } from "./react/hooks/note_context";
import { IconPickerButton } from "./react/IconPickerButton";

/**
 * The icon of the note being read, and the way to change it: the shared picking button, made to
 * write what it gives back onto the note (see {@link IconPickerButton}, which is also what decides
 * whether the picker hangs under the button or takes a screen of its own).
 */
export default function NoteIcon() {
    const { note, viewScope } = useNoteContext();
    const icon = useNoteIcon(note);

    const isDisabled = viewScope?.viewMode !== "default"
        || note?.isMetadataReadOnly;
    const iconLabels = note ? getIconLabels(note) : [];

    return (
        // ReactWrappedWidget moves this root out of its render container. Keep it stable so a keyed
        // picker replacement is inserted into the live layout rather than the detached container.
        <div className="note-icon-root">
            <IconPickerButton
                key={note?.noteId}
                icon={icon ?? "bx bx-empty"}
                title={t("note_icon.change_note_icon")}
                disabled={isDisabled}
                onSelect={(picked) => {
                    if (!note) return;
                    if (!note.hasOwnedLabel("workspace")) {
                        void attributes.setLabel(note.noteId, "iconClass", picked);
                        return;
                    }
                    void attributes.setLabel(note.noteId, "workspaceIconClass", picked);
                    // An #iconClass outranks #workspaceIconClass, so the picked icon would not show
                    // while the note still has one, set before it became a workspace.
                    for (const label of iconLabels) {
                        if (label.name === "iconClass") {
                            void attributes.removeAttributeById(label.noteId, label.attributeId);
                        }
                    }
                }}
                // Nothing to reset while the note wears the icon its type gives it.
                onReset={iconLabels.length ? () => {
                    for (const label of iconLabels) {
                        attributes.removeAttributeById(label.noteId, label.attributeId);
                    }
                } : undefined}
            />
        </div>
    );
}

function getIconLabels(note: FNote) {
    return note.getOwnedLabels()
        .filter((label) => ["workspaceIconClass", "iconClass"]
            .includes(label.name));
}
