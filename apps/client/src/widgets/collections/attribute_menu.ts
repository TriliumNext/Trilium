import { useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import type { CustomMenuItem, MenuCommandItem, MenuItem } from "../../menus/context_menu";
import { t } from "../../services/i18n";
import { clearLabelOnNotes, setLabelOnNotes, type Shared, shared } from "../../services/note_set";
import { isMobile, menuName, NARROW_LAYOUT } from "../../services/utils";
import { joinDateValue, readTimeValue, splitDateValue, withTime } from "../../utils/date_text";
import { promotedAttributeIcon } from "../attribute_widgets/attribute_types";
import DatePicker from "../react/DatePicker";
import { useMediaQuery } from "../react/hooks/dom";
import TimePicker from "../react/TimePicker";
import type { PromotedAttribute } from "./promoted_attributes";

/** Marks the value an item holds, at the trailing edge as the other menus place it. */
const CHECK = "bx bx-check";

/** What a promoted `boolean` holds when it is set, which is what its checkbox writes. */
const TRUE = "true";
const FALSE = "false";

/** The class of a submenu with a picker; `menus.css` lifts the width cap for it. */
const PICKER_SUBMENU = "tn-picker-submenu";

/** The time that the time columns show for a value without one. */
const MIDNIGHT = "00:00";

export interface AttributeMenuOptions {
    /**
     * The items whose values the entries read and write. One note for a menu opened on a single
     * item, every selected note for a menu opened on a selection: an entry is marked only where
     * they all hold the same value, and picking one writes it to each of them.
     */
    notes: FNote[];
    /** The attributes the collection shows on its items, in the order it shows them. */
    attributes: PromotedAttribute[];
    /** What the section is called. "Attributes" unless the caller names it. */
    title?: string;
}

/**
 * Builds the section a collection's item menu uses to set the values shown on an item, so a flag or
 * a state changes without opening the note.
 *
 * Lists the attributes the items draw, in the order they are drawn, and only the types a menu can
 * hold: `boolean`, which the entry marks and toggles, `select`, whose options open in a submenu,
 * and `date`, `datetime` and `time`, whose submenus hold a picker. The other types need a field to
 * type into and stay in the attribute editor. An attribute the items define in different ways is
 * left out, since one item's options might not apply to another.
 *
 * Returns an empty array when no attribute qualifies, so a caller can spread the result without
 * checking for an empty section. The section opens with a heading, which draws its own line, so a
 * caller puts no separator directly above it.
 */
export function buildAttributeMenuItems<T>({
    notes, attributes, title
}: AttributeMenuOptions): MenuItem<T>[] {
    const items = attributes.flatMap<MenuItem<T>>((attribute) => {
        if (attribute.hidden || attribute.type !== "label" || attribute.isConflicting) {
            return [];
        }

        if (attribute.labelType === "boolean") {
            return [ buildBooleanItem<T>(notes, attribute) ];
        }

        // A select without options is skipped: its submenu would hold "Not set" alone.
        if (attribute.labelType === "select" && attribute.selectOptions?.length) {
            return [ buildSelectItem<T>(notes, attribute, attribute.selectOptions) ];
        }

        if (attribute.labelType === "date") {
            return [ buildDateItem<T>(notes, attribute) ];
        }

        if (attribute.labelType === "datetime") {
            return [ buildDateTimeItem<T>(notes, attribute) ];
        }

        if (attribute.labelType === "time") {
            return [ buildTimeItem<T>(notes, attribute) ];
        }

        return [];
    });

    if (!items.length) {
        return [];
    }

    return [ { kind: "header", title: title ?? t("attribute_menu.attributes") }, ...items ];
}

/**
 * A `boolean`, marked while it is set and toggled when the entry is picked.
 *
 * Read and written as `"true"` and `"false"`, the values the field's own checkbox stores, so the
 * entry says what the item draws. A value stored any other way counts as unset, as it does on the
 * item.
 *
 * Notes that disagree leave the entry unmarked, and picking it sets them all, which is the only
 * move that ends with them agreeing.
 */
function buildBooleanItem<T>(notes: FNote[], attribute: PromotedAttribute): MenuCommandItem<T> {
    const state = shared(notes, (note) => note.getLabel(attribute.name)?.value === TRUE);
    const isSet = state.agreed && state.value;

    return {
        ...attributeEntry<T>(attribute),
        checked: isSet,
        handler: () => {
            void setLabelOnNotes(notes, attribute.name, isSet ? FALSE : TRUE);
        }
    };
}

/**
 * A `select`, its options in a submenu in the order the definition lists them, with the value the
 * item holds marked. A value the definition no longer lists marks nothing, and so do notes holding
 * different values.
 */
function buildSelectItem<T>(
    notes: FNote[], attribute: PromotedAttribute, options: string[]
): MenuCommandItem<T> {
    const current = shared(notes, (note) => note.getLabel(attribute.name)?.value ?? null);

    return {
        ...attributeEntry<T>(attribute),
        // The options carry no icon: they are the user's own words, and one icon would repeat
        // across every option.
        items: [
            buildNotSetItem<T>(notes, attribute, current),
            { kind: "separator" },
            ...options.map<MenuItem<T>>((option) => ({
                title: menuName(option),
                trailingIcon: current.agreed && current.value === option ? CHECK : undefined,
                handler: () => { void setLabelOnNotes(notes, attribute.name, option); }
            }))
        ]
    };
}

/**
 * A `date`, with Not set and then a {@link DatePicker} in a submenu. The picker marks the date the
 * items hold, and nothing where they disagree. A pick writes the date.
 */
function buildDateItem<T>(notes: FNote[], attribute: PromotedAttribute): MenuCommandItem<T> {
    const current = shared(notes, (note) => note.getLabel(attribute.name)?.value ?? null);

    return buildPickerItem<T>(notes, attribute, current, () => DatePicker({
        value: current.agreed ? current.value || undefined : undefined,
        onChange: (date) => { void setLabelOnNotes(notes, attribute.name, date); },
        enableScrollWheel: true
    }));
}

/** A `datetime`, with Not set and then a {@link DateTimeMenuPicker} in a submenu. */
function buildDateTimeItem<T>(notes: FNote[], attribute: PromotedAttribute): MenuCommandItem<T> {
    const current = shared(notes, (note) => note.getLabel(attribute.name)?.value ?? null);

    return buildPickerItem<T>(notes, attribute, current, () => DateTimeMenuPicker({
        value: current.agreed ? current.value : null,
        onDone: (value) => { void setLabelOnNotes(notes, attribute.name, value); }
    }));
}

/** A `time`, with Not set and then a {@link TimeMenuPicker} in a submenu. */
function buildTimeItem<T>(notes: FNote[], attribute: PromotedAttribute): MenuCommandItem<T> {
    const current = shared(notes, (note) => note.getLabel(attribute.name)?.value ?? null);

    return buildPickerItem<T>(notes, attribute, current, () => TimeMenuPicker({
        value: current.agreed ? current.value : null,
        onDone: (value) => { void setLabelOnNotes(notes, attribute.name, value); }
    }));
}

/** An entry whose submenu has Not set and then `picker`. */
function buildPickerItem<T>(
    notes: FNote[], attribute: PromotedAttribute, current: Shared<string | null>,
    picker: CustomMenuItem["componentFn"]
): MenuCommandItem<T> {
    return {
        ...attributeEntry<T>(attribute),
        submenuClassName: PICKER_SUBMENU,
        items: [
            buildNotSetItem<T>(notes, attribute, current),
            { kind: "separator" },
            { kind: "custom", componentFn: picker }
        ]
    };
}

/** Not set: removes the value from every item, and is checked while no item has one. */
function buildNotSetItem<T>(
    notes: FNote[], attribute: PromotedAttribute, current: Shared<string | null>
): MenuCommandItem<T> {
    return {
        // Wrapped by menuName() like the options; a bare title is indented by the row's icon gap.
        title: menuName(t("attribute_menu.not-set")),
        trailingIcon: current.agreed && !current.value ? CHECK : undefined,
        handler: () => { void clearLabelOnNotes(notes, attribute.name); }
    };
}

/** What every entry carries: the attribute's display name, under the icon of its type. */
function attributeEntry<T>(attribute: PromotedAttribute): MenuCommandItem<T> {
    return {
        title: menuName(attribute.title),
        uiIcon: promotedAttributeIcon(attribute)
    };
}

interface MenuPickerProps {
    /** The value the items hold, or `null` where they hold none or disagree. */
    value: string | null;
    /** Receives the value to write to the items. */
    onDone(value: string): void;
}

/**
 * The {@link DatePicker} of a `datetime`. Picks wait for _Done_, which passes the shown date and
 * time to `onDone` when they differ from `value`. A day without a time gets the midnight that the
 * columns show, and a time without a day gets today. _Done_ without a pick and _Cancel_ change
 * nothing.
 */
function DateTimeMenuPicker({ value, onDone }: MenuPickerProps) {
    const held = splitDateValue(value);
    const [ draft, setDraft ] = useState(held);
    const isNarrow = useMediaQuery(NARROW_LAYOUT);

    return DatePicker({
        value: draft.date,
        onChange: (date) => setDraft((current) => ({ ...current, date })),
        hasTime: true,
        time: draft.time,
        onTimeChange: (time) => setDraft((current) => withTime(current, time)),
        // The bottom sheet of a phone has no room for the time beside the days.
        isTimeSeparate: isMobile() && isNarrow,
        onDone: () => {
            const picked = joinDateValue({ date: draft.date, time: draft.time ?? MIDNIGHT });
            if (picked && picked !== joinDateValue(held)) onDone(picked);
        },
        // Shows the button; its click closes the menu.
        onCancel: () => {},
        enableScrollWheel: true
    });
}

/**
 * The {@link TimePicker} of a `time`. Picks wait for _Done_, which passes the shown time to
 * `onDone` when it differs from `value`. Without a time, the columns show midnight.
 */
function TimeMenuPicker({ value, onDone }: MenuPickerProps) {
    const held = readTimeValue(value);
    const [ draft, setDraft ] = useState(held);

    return TimePicker({
        time: draft,
        onTimeChange: setDraft,
        onDone: () => {
            const picked = draft ?? MIDNIGHT;
            if (picked !== held) onDone(picked);
        },
        // Shows the button; its click closes the menu.
        onCancel: () => {},
        enableScrollWheel: true
    });
}
