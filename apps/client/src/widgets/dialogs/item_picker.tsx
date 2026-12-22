import "./item_picker.css";

import type { Tooltip } from "bootstrap";
import clsx from "clsx";
import type { RefObject } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { hostItemPickers } from "../../services/notification_presses";
import { escapeRegExp } from "../../services/utils";
import { Card } from "../react/Card";
import { PanelPopup } from "../react/DropdownPopups";
import { FilterProvider, filterRoleClass, useFilterMatch, useFilterState } from "../react/filter";
import { useDebouncedValue } from "../react/hooks/dom";
import { useTriliumEvent } from "../react/hooks/events";
import { useStaticTooltip } from "../react/hooks/tooltip";
import Icon from "../react/Icon";
import Modal from "../react/Modal";
import { suspendModalFocusTraps } from "../react/modal_focustrap";
import NoItems from "../react/NoItems";
import { closeOpenPopups } from "../react/open_popups";
import SettingsSearch from "../type_widgets/options/components/SettingsSearch";

/** One entry the picker offers. */
export interface PickerItem {
    key: string;
    caption: string;
    /** An icon class, `bx` prefix included. */
    icon?: string;
    /** HTML shown in a tooltip while the item is hovered. */
    tooltip?: string;
}

/** A set of items under a heading. */
export interface PickerItemGroup {
    key: string;
    groupHeader: string;
    items: PickerItem[];
}

/** What a picker offers, in the dialog or in a popup. */
export interface ItemPickerOptions {
    /** The title of the dialog. A popup gives it to assistive technology instead. */
    title?: string;
    /**
     * What can be picked: either items or groups of them, never mixed. Used as given, so the
     * caller assembles them before opening the picker.
     */
    items: PickerItem[] | PickerItemGroup[];
    /** Placeholder for the search field. */
    placeholder?: string;
    /** Whether the search field is shown. True by default. */
    isSearchable?: boolean;
}

export interface ItemPickerDialogOptions extends ItemPickerOptions {
    /** Called with the item picked, or with null when the dialog was dismissed. */
    callback?: (item: PickerItem | null) => void;
}

export interface ItemPickerPopupProps {
    /** The element that the popup opens below, its arrow pointing at it. */
    anchor: HTMLElement;
    options: ItemPickerOptions;
    /** Called with the item picked, or with `null` when the popup was dismissed. */
    onClose(item: PickerItem | null): void;
}

/** How long typing is debounced before the list is filtered. Matches the settings search. */
const DEBOUNCE_MS = 150;

/** The gap, in pixels, between the anchor and the arrow's tip, past a button's focus outline. */
const ARROW_GAP = 5;

/** One delegated tooltip for every item with a `tooltip`. */
const ITEM_TOOLTIP: Partial<Tooltip.Options> = {
    selector: ".item-picker-item[data-tooltip]",
    title() {
        return this.dataset.tooltip ?? "";
    },
    html: true,
    placement: "right",
    fallbackPlacements: [ "left", "right" ],
    customClass: "tooltip-top",
    animation: false,
    trigger: "hover"
};

/**
 * Picks one item out of many, grouped and optionally searchable, and closes on the pick. Opened
 * through `dialog.pickSingleItem()`.
 */
export default function ItemPickerDialog() {
    const opts = useRef<ItemPickerDialogOptions | undefined>(undefined);
    /** The item picked, reported in `onHidden` rather than while the dialog is closing. */
    const picked = useRef<PickerItem | null>(null);
    const pickerRef = useRef<HTMLDivElement>(null);
    const [ shown, setShown ] = useState(false);

    useTriliumEvent("showItemPickerDialog", (options) => {
        // On a phone, a dropdown such as the notification panel (3000) is above the dialog.
        closeOpenPopups();
        opts.current = options;
        picked.current = null;
        setShown(true);
    });

    const isSearchable = opts.current?.isSearchable ?? true;

    return (
        <Modal
            className={clsx("item-picker-dialog", { "item-picker-searchable": isSearchable })}
            title={opts.current?.title ?? t("item_picker.title")}
            size="sm"
            scrollable
            isFullPageOnMobile
            zIndex={2000}
            show={shown}
            stackable
            onShown={() => focusItemPicker(pickerRef.current)}
            onHidden={() => {
                setShown(false);
                opts.current?.callback?.(picked.current);
                opts.current = undefined;
            }}
        >
            {opts.current && (
                <ItemPicker
                    pickerRef={pickerRef}
                    options={opts.current}
                    onPick={(item) => {
                        picked.current = item;
                        setShown(false);
                    }}
                />
            )}
        </Modal>
    );
}

/**
 * The item picker in a dropdown below `anchor`, with an arrow that points at it. It closes on the
 * pick, on Escape and on a press outside it; the owner removes it in `onClose`.
 */
export function ItemPickerPopup({ anchor, options, onClose }: ItemPickerPopupProps) {
    const popupRef = useRef<HTMLDivElement>(null);
    const pickerRef = useRef<HTMLDivElement>(null);
    // Bootstrap's focus trap of a modal under the popup moves the focus back into the modal. A
    // layout effect suspends it before `onPlaced` focuses the picker.
    useLayoutEffect(() => suspendModalFocusTraps(), []);

    function close(item: PickerItem | null) {
        // The focus goes back to the anchor, as a dropdown's goes back to its toggle.
        if (popupRef.current?.contains(document.activeElement)) {
            anchor.focus();
        }
        onClose(item);
    }

    return (
        <PanelPopup
            anchor={anchor}
            placement="bottom"
            offset={ARROW_GAP}
            hasArrow
            capHeight
            reveal
            portalClassName="tn-dropdown-portal"
            className={clsx("dropdown-menu show tn-dropdown-menu item-picker-popup", {
                "item-picker-searchable": options.isSearchable ?? true
            })}
            role="dialog"
            aria-label={options.title ?? t("item_picker.title")}
            elementRef={popupRef}
            onDismiss={() => close(null)}
            onPlaced={() => focusItemPicker(pickerRef.current)}
        >
            <div className="tn-panel-scroll">
                <ItemPicker pickerRef={pickerRef} options={options} onPick={close} />
            </div>
        </PanelPopup>
    );
}

/**
 * Registers the button of `buttonRef` with `hostItemPickers()` while it is mounted, and draws the
 * item picker that its handler opened, below the button. A request while a picker is open closes
 * it, as a second press of a dropdown's toggle closes the dropdown.
 */
export function useItemPickerHost(buttonRef: RefObject<HTMLElement | null>) {
    const [ picker, setPicker ] = useState<HostedPicker | null>(null);
    const pickerRef = useRef<HostedPicker | null>(null);

    function close(item: PickerItem | null) {
        pickerRef.current?.resolve(item);
        pickerRef.current = null;
        setPicker(null);
    }

    useLayoutEffect(() => {
        const button = buttonRef.current;
        /* v8 ignore if -- Preact sets the ref of the button before layout effects run */
        if (!button) {
            return;
        }

        const stopHosting = hostItemPickers(button, (options) => {
            if (pickerRef.current) {
                close(null);
                return Promise.resolve(null);
            }
            return new Promise((resolve) => {
                pickerRef.current = { options, resolve };
                setPicker(pickerRef.current);
            });
        });
        return () => {
            stopHosting();
            pickerRef.current?.resolve(null);
        };
    }, []);

    const anchor = buttonRef.current;
    return {
        isOpen: !!picker,
        popup: picker && anchor && (
            <ItemPickerPopup anchor={anchor} options={picker.options} onClose={close} />
        )
    };
}

/** An item picker that a handler opened beside a button, and the answer that it waits for. */
interface HostedPicker {
    options: ItemPickerOptions;
    resolve(item: PickerItem | null): void;
}

interface ItemPickerProps {
    pickerRef: RefObject<HTMLDivElement | null>;
    options: ItemPickerOptions;
    onPick: (item: PickerItem) => void;
}

/**
 * What the dialog and the popup show: the search field of a searchable picker over the groups of
 * items.
 *
 * {@link FilterProvider} narrows the list, as it does in the settings search. Each item collapses
 * instead of unmounting, which keeps the change animatable.
 */
function ItemPicker({ pickerRef, options, onPick }: ItemPickerProps) {
    const [ query, setQuery ] = useState("");
    const groups = useMemo(() => asGroups(options.items), [ options.items ]);
    const settled = useDebouncedValue(query.trim(), DEBOUNCE_MS);

    return (
        <div className="item-picker" ref={pickerRef}>
            {/* The same search field the settings pages use over their own lists. */}
            {(options.isSearchable ?? true) && (
                <SettingsSearch
                    query={query}
                    onChange={setQuery}
                    placeholder={options.placeholder ?? t("item_picker.search")}
                />
            )}

            <FilterProvider query={settled}>
                {/* The empty state is laid over this, so it holds still as the list collapses. */}
                <div className="item-picker-results">
                    <PickerGroups groups={groups} onPick={onPick} />

                    <NoItems
                        className="item-picker-empty"
                        icon="bx bx-search"
                        text={t("item_picker.nothing-found")}
                    />
                </div>
            </FilterProvider>
        </div>
    );
}

interface PickerGroupsProps {
    groups: PickerItemGroup[];
    onPick: (item: PickerItem) => void;
}

/**
 * The groups of items. A component of its own so that the tooltip attaches when the list mounts.
 */
function PickerGroups({ groups, onPick }: PickerGroupsProps) {
    const groupsRef = useRef<HTMLDivElement>(null);
    useStaticTooltip(groupsRef, ITEM_TOOLTIP);

    return (
        // Animated once with the dialog, not per item.
        <div className="item-picker-groups" ref={groupsRef}>
            {groups.map((group) => (
                <Card key={group.key} heading={group.groupHeader || undefined}>
                    {group.items.map((item) => (
                        <PickerRow key={item.key} item={item} onPick={onPick} />
                    ))}
                </Card>
            ))}
        </div>
    );
}

/** One item. Rendered whether or not it matches, collapsing when it does not. */
function PickerRow({ item, onPick }: { item: PickerItem, onPick: (item: PickerItem) => void }) {
    const matched = useFilterMatch(item.caption);

    return (
        <section
            // Marks the card as matching, which keeps the group rendered while an item shows.
            className={clsx("tn-card-section tn-card-highlight-on-hover item-picker-item",
                filterRoleClass(matched ? "match" : undefined),
                { "item-picker-folded": !matched })}
            tabIndex={matched ? 0 : -1}
            aria-hidden={!matched}
            data-tooltip={item.tooltip}
            onClick={() => onPick(item)}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onPick(item);
                }
            }}
        >
            {item.icon && <Icon icon={item.icon} />}
            <Marked text={item.caption} />
        </section>
    );
}

/** The caption with every occurrence of the search terms marked. */
function Marked({ text }: { text: string }) {
    const filter = useFilterState();
    const parts = useMemo(() => split(text, filter?.tokens), [ text, filter ]);

    return (
        <span className="item-picker-caption">
            {parts.map((part, index) => part.marked
                ? <mark key={index}>{part.text}</mark>
                : part.text)}
        </span>
    );
}

/** Focuses the search field of a picker, or its first item when it has none. */
function focusItemPicker(picker: HTMLElement | null) {
    picker?.querySelector<HTMLElement>("input, .item-picker-item")?.focus();
}

/** Whether `items` holds groups rather than items. */
function isGroup(entry: PickerItem | PickerItemGroup): entry is PickerItemGroup {
    return "items" in entry;
}

/** The items as groups. A plain list becomes one group with no heading, so there is one shape. */
function asGroups(items: PickerItem[] | PickerItemGroup[]): PickerItemGroup[] {
    const [ first ] = items;
    if (!first) {
        return [];
    }

    return isGroup(first)
        ? items as PickerItemGroup[]
        : [ { key: "", groupHeader: "", items: items as PickerItem[] } ];
}

/**
 * The caption split into matched and unmatched parts. Matched against the raw text, so a term that
 * only matches after normalisation, a dropped accent for instance, stays unmarked.
 */
function split(text: string, tokens?: string[]) {
    if (!tokens?.length) {
        return [ { text, marked: false } ];
    }

    // A capturing group puts the matches at the odd indices of the result.
    const terms = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
    return text.split(terms)
        .map((part, index) => ({ text: part, marked: index % 2 === 1 }))
        .filter((part) => part.text !== "");
}
