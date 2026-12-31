import clsx from "clsx";
import { ComponentChildren, createContext, RefObject } from "preact";
import { useContext, useState } from "preact/hooks";

import contextMenu, { MenuItem } from "../../menus/context_menu";
import { t } from "../../services/i18n";
import ActionButton from "../react/ActionButton";
import { type FilterState, useFilterState } from "../react/filter";
import { useSyncedRef } from "../react/hooks/dom";
import { useTriliumOptionJson } from "../react/hooks/options";
import NoItems from "../react/NoItems";
import { ParentComponent } from "../react/react_utils";
import { useOutlineCard, useOutlineSection } from "./outline_filter";

/**
 * Whether the widgets below can be collapsed, set by whoever lays them out: collapsing the only widget
 * of a right pane tab would leave the tab empty, so the tab says so and the widget drops its chevron.
 */
export const CollapsibleWidgets = createContext(true);

/**
 * Lay the widgets out one under the next at the height of their content, ignoring `grow`. Set by a
 * host whose whole tab scrolls, such as the mobile note panel, for a tab of more than one widget.
 */
export const StackedWidgets = createContext(false);

/**
 * An element in the host's header where the widgets of a tab put their controls instead of their own
 * header. Set per tab by the mobile note panel, `null` elsewhere.
 */
export const TabHeaderSlot = createContext<HTMLElement | null>(null);

/**
 * Called after a widget scrolls the note to a place in it (a heading, a PDF page), set by a host that
 * covers the note, such as the mobile note panel, so that it can close and show that place.
 */
export const NavigatedInNote = createContext<(() => void) | null>(null);

interface RightPanelWidgetProps {
    id: string;
    title: ComponentChildren;
    children: ComponentChildren;
    buttons?: ComponentChildren;
    containerRef?: RefObject<HTMLDivElement | null>;
    contextMenuItems?: MenuItem<unknown>[];
    /**
     * Take the height the other widgets of the tab leave over, scrolling the body within it, instead of
     * keeping to the height of the content. Use for the one widget a tab is really about — a note's own
     * attributes, its table of contents, the chat — so that the rest keep to their content around it.
     *
     * Two of them in a tab share the leftover height between them, each keeping its own floor — a
     * PDF's outline and its pages. Ask for it once more than that and none of them is left with room
     * worth having. It lapses while the widget is collapsed, so the others move up to fill the room.
     */
    grow?: boolean;
    /**
     * Keep the body in the DOM when collapsed (hidden via CSS) instead of unmounting it. Use for a
     * stateful widget whose content shouldn't be rebuilt on every collapse — e.g. the sidebar chat,
     * whose live conversation, draft input, and DOM-attached listeners would otherwise be torn down
     * and (because its hooks live in the always-mounted parent) not re-wired on expand.
     */
    keepMounted?: boolean;
    /** Add no padding to the widget body. */
    noPadding?: true;
}

export default function RightPanelWidget({ id, title, buttons, children, containerRef: externalContainerRef, contextMenuItems, grow, keepMounted, noPadding }: RightPanelWidgetProps) {
    const [ rightPaneCollapsedItems, setRightPaneCollapsedItems ] = useTriliumOptionJson<string[]>("rightPaneCollapsedItems");
    const [ collapsedByUser, setCollapsedByUser ] = useState(rightPaneCollapsedItems.includes(id));
    const containerRef = useSyncedRef<HTMLDivElement>(externalContainerRef, null);
    const parentComponent = useContext(ParentComponent);
    const collapsible = useContext(CollapsibleWidgets);
    const stacked = useContext(StackedWidgets);
    // Whatever an earlier layout collapsed stays remembered but is disregarded here: the widget is all
    // its tab has, so a collapsed one would leave nothing behind, chevron included, to expand it again.
    const expanded = collapsible ? !collapsedByUser : true;

    // While a filter is in force, an open card shows only if its section has results. A card the
    // user opened under the current filter stays, with "No matches" if it has none.
    const filter = useFilterState();
    const [ openedUnder, setOpenedUnder ] = useState<FilterState | null>(null);
    const report = useOutlineSection(id);
    const hasNoResult = !report || (report.status === "ready" && report.count === 0);
    const isOpenedUnderFilter = !!filter && openedUnder === filter;
    const showsNoMatches = !!filter && expanded && hasNoResult && isOpenedUnderFilter;
    const isFilteredOut = !!filter && expanded && hasNoResult && !isOpenedUnderFilter;
    useOutlineCard(id, { isCollapsed: !expanded, showsNoMatches });



    if (parentComponent) {
        parentComponent.initialized = Promise.resolve();
    }

    return (
        <div
            ref={containerRef}
            id={id}
            className={clsx("card widget", {
                collapsed: !expanded,
                "not-collapsible": !collapsible,
                grow: grow && !stacked && !showsNoMatches,
                "right-pane-filtered-out": isFilteredOut
            })}
        >
            <div
                class="card-header"
                onClick={collapsible ? () => {
                    setCollapsedByUser(expanded);
                    setOpenedUnder(expanded ? null : filter);
                    const rightPaneCollapsedItemsSet = new Set(rightPaneCollapsedItems);
                    if (expanded) {
                        rightPaneCollapsedItemsSet.add(id);
                    } else {
                        rightPaneCollapsedItemsSet.delete(id);
                    }
                    setRightPaneCollapsedItems(Array.from(rightPaneCollapsedItemsSet));
                } : undefined}
            >
                {collapsible && <ActionButton icon="bx bx-chevron-down" text="" />}
                <div class="card-header-title">{title}</div>
                <div class="card-header-buttons" onClick={e => e.stopPropagation()}>
                    {buttons}
                    {contextMenuItems && (
                        <ActionButton
                            icon="bx bx-dots-vertical-rounded"
                            text=""
                            onClick={e => {
                                e.stopPropagation();
                                contextMenu.show({
                                    x: e.pageX,
                                    y: e.pageY,
                                    items: contextMenuItems,
                                    selectMenuItemHandler: () => {}
                                });
                            }}
                        />
                    )}
                </div>
            </div>

            <div id={parentComponent?.componentId} class="body-wrapper">
                {/* keepMounted widgets stay in the DOM when collapsed and hide via an inline display:none
                    (which beats any stylesheet `.card-body` display rule, unlike the `hidden` attribute), so
                    their state and DOM-attached listeners survive a collapse; others unmount as before. */}
                {(expanded || keepMounted) && <div class={clsx("card-body", { "no-padding": noPadding })} style={!expanded ? { display: "none" } : undefined}>
                    {children}
                    {showsNoMatches && <NoItems icon="bx bx-search" text={t("menu.no_matches")} />}
                </div>}
            </div>
        </div>
    );
}
