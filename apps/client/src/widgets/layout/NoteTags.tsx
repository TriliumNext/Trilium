import "./NoteTags.css";

import { useCallback, useEffect, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import type FNote from "../../entities/fnote";
import attributes, { setLabelValues } from "../../services/attributes";
import { t } from "../../services/i18n";
import ActionButton from "../react/ActionButton";
import Chip from "../react/Chip";
import FormAutocomplete from "../react/FormAutocomplete";
import { useTriliumEvent } from "../react/hooks/events";
import { useNoteContext } from "../react/hooks/note_context";
import { useLabelValueSuggestions } from "../attribute_widgets/label_value_input";

/** The label that holds the tags of a note, one label for each tag. */
export const TAG_LABEL = "tag";

/**
 * The tags of the note, as pills under its title. A tag named `group/name` belongs to `group`, and
 * the tags of a group share one pill row with the group's name in front. Pressing a tag searches for
 * the notes that have it, and pressing a group's name searches for the notes with a tag of the group.
 */
export default function NoteTags() {
    const { note } = useNoteContext();
    const tags = useNoteTags(note);
    const [ adding, setAdding ] = useState(false);
    const [ draft, setDraft ] = useState("");
    const suggestions = useLabelValueSuggestions(TAG_LABEL);

    const save = useCallback((values: string[]) => {
        if (note) void setLabelValues(note, TAG_LABEL, values);
    }, [ note ]);

    const add = (value: string) => {
        const tag = normalizeTag(value);
        setDraft("");
        if (tag && !tags.includes(tag)) save([ ...tags, tag ]);
    };

    if (!note || note.noteId.startsWith("_")) return null;

    return (
        <div className={`note-tags ${tags.length ? "" : "empty"}`}>
            {groupTags(tags).map(({ group, names }) => (
                <div key={group ?? ""} className="note-tag-group">
                    {group && (
                        <button
                            type="button"
                            className="note-tag-group-name"
                            title={t("note_tags.search_group", { group })}
                            onClick={() => search(`#${TAG_LABEL} =* "${escapeQuote(group)}/"`)}
                        >
                            <span className="bx bx-purchase-tag" />{group}
                        </button>
                    )}
                    {names.map((name) => {
                        const tag = group ? `${group}/${name}` : name;
                        return (
                            <Chip
                                key={tag}
                                className="note-tag"
                                removeButtonText={t("note_tags.remove", { tag })}
                                onRemove={() => save(tags.filter((other) => other !== tag))}
                            >
                                <span
                                    role="button"
                                    tabIndex={0}
                                    title={t("note_tags.search_tag", { tag })}
                                    onClick={() => search(`#${TAG_LABEL} = "${escapeQuote(tag)}"`)}
                                >
                                    {!group && <span className="bx bx-hash" />}{name}
                                </span>
                            </Chip>
                        );
                    })}
                </div>
            ))}

            {adding ? (
                <FormAutocomplete
                    className="note-tag-input"
                    currentValue={draft}
                    placeholder={t("note_tags.placeholder")}
                    autoFocus
                    openOnFocus
                    source={async (query) => (await suggestions(query)).filter((value) => !tags.includes(value))}
                    onChange={setDraft}
                    onPick={add}
                    onKeyDown={(e) => {
                        if (e.defaultPrevented) return;
                        if (e.key === "Enter") {
                            e.preventDefault();
                            add(draft);
                        } else if (e.key === "Escape") {
                            setDraft("");
                            setAdding(false);
                        }
                    }}
                    onBlur={() => {
                        if (draft.trim()) add(draft);
                        setAdding(false);
                    }}
                />
            ) : (
                <ActionButton
                    className="note-tag-add"
                    icon="bx bx-purchase-tag-alt"
                    text={t("note_tags.add")}
                    onClick={() => setAdding(true)}
                />
            )}
        </div>
    );
}

function useNoteTags(note: FNote | null | undefined) {
    const read = useCallback(() => note
        ? note.getOwnedLabels(TAG_LABEL).map((label) => label.value).filter((value) => !!value)
        : [], [ note ]);
    const [ tags, setTags ] = useState(read);

    useEffect(() => setTags(read()), [ read ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some((row) => row.type === "label" && row.name === TAG_LABEL
            && attributes.isAffecting(row, note))) {
            setTags(read());
        }
    });
    return tags;
}

/**
 * Groups `tags` by what comes before their last `/`, ungrouped tags first, and each group in the
 * order its first tag has.
 */
export function groupTags(tags: string[]) {
    const groups = new Map<string | null, string[]>([ [ null, [] ] ]);
    for (const tag of tags) {
        const slash = tag.lastIndexOf("/");
        const group = slash > 0 ? tag.slice(0, slash) : null;
        const name = slash > 0 ? tag.slice(slash + 1) : tag;
        const names = groups.get(group) ?? [];
        names.push(name);
        groups.set(group, names);
    }
    return [ ...groups ]
        .filter(([ , names ]) => names.length > 0)
        .map(([ group, names ]) => ({ group, names }));
}

/** Trims `value`, takes off a leading `#`, and tidies the spaces and slashes of its groups. */
export function normalizeTag(value: string) {
    return value.trim().replace(/^#+/, "")
        .split("/").map((part) => part.trim()).filter((part) => !!part).join("/");
}

function escapeQuote(value: string) {
    return value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}

function search(searchString: string) {
    void appContext.triggerCommand("searchNotes", { searchString });
}
