import "./item_picker.css";

import type { Tooltip } from "bootstrap";
import clsx from "clsx";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { hostItemPickers } from "../../services/notification_presses";
import { escapeRegExp } from "../../services/utils";
import { Card } from "../react/Card";
import { PanelPopup } from "../react/DropdownPopups";
import { FilterProvider, filterRoleClass, useFilterMatch, useFilterState } from "../react/filter";
import { useDebouncedValue, useUniqueName } from "../react/hooks/dom";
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
    /** A class for the icon, such as one of `cssClassManager.createClassForColor()`. */
    iconClassName?: string;
    /** Text below the caption, whose line breaks show. The search does not read it. */
    detail?: string;
    /** Marks the item that is set now with a check. */
    isCurrent?: boolean;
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
    /** What the choice is about, below the title. A popup gives it to assistive technology too. */
    description?: string;
    /** A text above the items, in the dialog and in a popup. Its line breaks show. */
    notice?: string;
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
    const isClosing = useRef(false);
    /** The request that came while the dialog was closing. */
    const waiting = useRef<ItemPickerDialogOptions | undefined>(undefined);
    const pickerRef = useRef<HTMLDivElement>(null);
    const introId = useUniqueName("item-picker-intro");
    const [ shown, setShown ] = useState(false);
    const [ requestCount, setRequestCount ] = useState(0);
    const [ closedCount, setClosedCount ] = useState(0);

    useTriliumEvent("showItemPickerDialog", (options) => {
        // On a phone, a dropdown such as the notification panel (3000) is above the dialog.
        closeOpenPopups();
        // A request takes the place of the one before. Bootstrap does not open a dialog that is
        // closing, so a request waits until it has closed.
        if (isClosing.current) {
            waiting.current?.callback?.(null);
            waiting.current = options;
        } else {
            opts.current?.callback?.(null);
            show(options);
        }
    });

    function show(options: ItemPickerDialogOptions) {
        opts.current = options;
        picked.current = null;
        setRequestCount((count) => count + 1);
        setShown(true);
    }

    function onHidden() {
        setShown(false);
        setClosedCount((count) => count + 1);
        opts.current?.callback?.(picked.current);
        opts.current = undefined;
    }

    // `Modal` opens again only after it was drawn as closed.
    useEffect(() => {
        isClosing.current = false;
        if (waiting.current) {
            show(waiting.current);
            waiting.current = undefined;
        }
    }, [ closedCount ]);

    // `onShown` runs once, also when the open dialog shows another request.
    useEffect(() => focusItemPicker(pickerRef.current), [ requestCount ]);

    const isSearchable = opts.current?.isSearchable ?? true;

    return (
        <Modal
            className={clsx("item-picker-dialog", { "item-picker-searchable": isSearchable })}
            title={opts.current?.title ?? t("item_picker.title")}
            ariaDescribedBy={getIntroIds(introId, opts.current)}
            size="sm"
            scrollable
            isFullPageOnMobile
            zIndex={2000}
            show={shown}
            stackable
            onShown={() => focusItemPicker(pickerRef.current)}
            onHide={() => {
                isClosing.current = true;
            }}
            onHidden={onHidden}
        >
            {opts.current && (
                <ItemPicker
                    key={requestCount}
                    pickerRef={pickerRef}
                    introId={introId}
                    options={opts.current}
                    onPick={(item) => {
                        picked.current = item;
                        isClosing.current = true;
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
    const introId = useUniqueName("item-picker-intro");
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
                "item-picker-searchable": options.isSearchable ?? true,
                "item-picker-detailed": asGroups(options.items).flatMap(({ items }) => items)
                    .some((item) => getDetailLines(item).length > 0)
            })}
            role="dialog"
            aria-label={options.title ?? t("item_picker.title")}
            aria-describedby={getIntroIds(introId, options)}
            elementRef={popupRef}
            onDismiss={() => close(null)}
            onPlaced={() => focusItemPicker(pickerRef.current)}
        >
            <div className="tn-panel-scroll">
                <ItemPicker
                    pickerRef={pickerRef}
                    introId={introId}
                    options={options}
                    isDescriptionHidden
                    onPick={close}
                />
            </div>
        </PanelPopup>
    );
}

/**
 * Registers the button of `buttonRef` with `hostItemPickers()` while it is mounted, and draws the
 * item picker that its handler opened, below the button. A press of the button while `isOpen`
 * calls `close`, as a second press of a dropdown's toggle closes the dropdown. A second request of
 * a handler takes the place of the first.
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

        const stopHosting = hostItemPickers(button, (options) => new Promise((resolve) => {
            pickerRef.current?.resolve(null);
            pickerRef.current = { options, resolve };
            setPicker(pickerRef.current);
        }));
        return () => {
            stopHosting();
            pickerRef.current?.resolve(null);
        };
    }, []);

    const anchor = buttonRef.current;
    return {
        isOpen: !!picker,
        close: () => close(null),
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
    /** The ID that the elements of the description and of the notice start theirs with. */
    introId: string;
    options: ItemPickerOptions;
    isDescriptionHidden?: boolean;
    onPick: (item: PickerItem) => void;
}

/**
 * What the dialog and the popup show: the description, the notice and the search field of a
 * searchable picker over the groups of items.
 *
 * {@link FilterProvider} narrows the list, as it does in the settings search. Each item collapses
 * instead of unmounting, which keeps the change animatable.
 */
function ItemPicker({
    pickerRef, introId, options, isDescriptionHidden, onPick
}: ItemPickerProps) {
    const [ query, setQuery ] = useState("");
    const groups = useMemo(() => asGroups(options.items), [ options.items ]);
    const settled = useDebouncedValue(query.trim(), DEBOUNCE_MS);
    const { description, notice, isSearchable = true } = options;

    return (
        <div className="item-picker" ref={pickerRef}>
            {description && (
                <p
                    id={`${introId}-description`}
                    className="item-picker-description"
                    hidden={isDescriptionHidden}
                >
                    {description}
                </p>
            )}
            {notice && (
                <p id={`${introId}-notice`} className="item-picker-notice">{notice}</p>
            )}

            {/* The same search field the settings pages use over their own lists. */}
            {isSearchable && (
                <SettingsSearch
                    query={query}
                    onChange={setQuery}
                    placeholder={options.placeholder ?? t("item_picker.search")}
                />
            )}

            <FilterProvider query={settled}>
                {/* The empty state is laid over this, so it holds still as the list collapses. */}
                <div className="item-picker-results">
                    <PickerGroups groups={groups} isFoldable={isSearchable} onPick={onPick} />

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

/** The IDs of the texts above the items, for `aria-describedby`. */
function getIntroIds(introId: string, options: ItemPickerOptions | undefined) {
    return clsx(options?.description && `${introId}-description`,
        options?.notice && `${introId}-notice`) || undefined;
}

interface PickerGroupsProps {
    groups: PickerItemGroup[];
    /** Whether a search can fold the items. */
    isFoldable: boolean;
    onPick: (item: PickerItem) => void;
}

/**
 * The groups of items. A component of its own so that the tooltip attaches when the list mounts.
 */
function PickerGroups({ groups, isFoldable, onPick }: PickerGroupsProps) {
    const groupsRef = useRef<HTMLDivElement>(null);
    useStaticTooltip(groupsRef, ITEM_TOOLTIP);

    return (
        // Animated once with the dialog, not per item.
        <div className="item-picker-groups" ref={groupsRef}>
            {groups.map((group) => (
                <Card key={group.key} heading={group.groupHeader || undefined}>
                    {group.items.map((item) => (
                        <PickerRow
                            key={item.key}
                            item={item}
                            isFoldable={isFoldable}
                            onPick={onPick}
                        />
                    ))}
                </Card>
            ))}
        </div>
    );
}

interface PickerRowProps extends Pick<PickerGroupsProps, "isFoldable" | "onPick"> {
    item: PickerItem;
}

/** The lines of an item's detail. An item of a script can hold data of its own in the field. */
function getDetailLines({ detail }: PickerItem) {
    return typeof detail === "string" && detail ? detail.split("\n") : [];
}

/** One item. Rendered whether or not it matches, collapsing when it does not. */
function PickerRow({ item, isFoldable, onPick }: PickerRowProps) {
    const matched = useFilterMatch(item.caption);
    const detailLines = getDetailLines(item);

    return (
        <div
            // Marks the card as matching, which keeps the group rendered while an item shows.
            className={clsx("tn-card-section tn-card-highlight-on-hover item-picker-item",
                filterRoleClass(matched ? "match" : undefined), {
                    "item-picker-wrapping": !isFoldable || detailLines.length > 0,
                    "item-picker-folded": !matched
                })}
            role="button"
            tabIndex={matched ? 0 : -1}
            data-list-item={matched ? "" : undefined}
            aria-hidden={!matched}
            aria-current={item.isCurrent ? "true" : undefined}
            data-tooltip={item.tooltip}
            onClick={() => onPick(item)}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    // The press that opened the picker can still be held.
                    if (!event.repeat) {
                        onPick(item);
                    }
                }
            }}
        >
            {item.icon && <Icon icon={item.icon} className={item.iconClassName} />}
            <span className="item-picker-text">
                <Marked text={item.caption} />
                {detailLines.map((line, index) => (
                    <span key={index} className="item-picker-detail">{line}</span>
                ))}
            </span>
            {item.isCurrent && <Icon icon="bx bx-check" className="item-picker-check" />}
        </div>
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
