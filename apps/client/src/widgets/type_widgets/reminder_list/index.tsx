import "../../collections/legacy/ListOrGridView.css";
import "./index.css";

import {
    readReminderSearch, type ReminderListStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { getWallClockNow } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState
} from "preact/hooks";
import { Trans } from "react-i18next";

import appContext from "../../../components/app_context";
import link_context_menu, { type LinkMenuOrigin } from "../../../menus/link_context_menu";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import type { ReminderListItem } from "../../../services/reminder_list";
import toast from "../../../services/toast";
import { isMobile } from "../../../services/utils";
import Admonition from "../../react/Admonition";
import Button from "../../react/Button";
import Dropdown from "../../react/Dropdown";
import { useDebouncedValue } from "../../react/hooks/dom";
import { useTriliumEvent } from "../../react/hooks/events";
import { useTriliumOption } from "../../react/hooks/options";
import LinkButton from "../../react/LinkButton";
import NoItems from "../../react/NoItems";
import { NewNoteLink } from "../../react/NoteLink";
import OverlayControlGroup, { OverlayControlButton } from "../../react/OverlayControlGroup";
import SegmentedChoice from "../../react/SegmentedChoice";
import Timeline, {
    getTimelineGroupingLabel, TIMELINE_GROUPINGS, TimelineGroupingItems, type TimelineHandle,
    type TimelineItem, type TimelineRange
} from "../../react/Timeline";
import SettingsSearch from "../options/components/SettingsSearch";
import type { TypeWidgetProps } from "../type_widget";
import ReminderEntry, {
    getEntryClass, LastOccurrenceEnds, ReminderListContext
} from "./entry";
import { type LonghandSnapshot, openEntryMenu, takeLonghandSnapshot } from "./entry_menu";
import {
    buildReminderGroups, isNowBelow, NOW_KEY, type ReminderRow, WallClockCache
} from "./timeline_model";
import {
    type ReminderAnchor, type ReminderPages, type ReminderQuery, useReminderPages
} from "./use_reminder_pages";

/** How long the search waits after the last change of its text. */
export const SEARCH_DELAY_MS = 300;
/** Where a scroll puts the top of _Now_: this share of the view's height. */
export const NOW_ALIGN = 0.15;
/** How long the entry of a jump shows the hover band. */
export const TARGET_FLASH_MS = 1500;

type StatusFilter = "all" | Exclude<ReminderListStatus, "off">;

/**
 * The list of reminders, a tool note in a tab: a header with the search, the statuses and the
 * grouping, then the reminders of the subtree on a timeline around _Now_, or around the period of
 * the view scope.
 */
export default function ReminderListPage({ note, noteContext, viewScope }: TypeWidgetProps) {
    const ancestorNoteId = viewScope?.ancestorNoteId;
    const [ hoistedNoteId, setHoistedNoteId ] = useState(noteContext?.hoistedNoteId);
    useTriliumEvent("hoistedNoteChanged", ({ noteId, ntxId }) => {
        if (ntxId === noteContext?.ntxId) {
            setHoistedNoteId(noteId);
        }
    });
    const subtree = ancestorNoteId ?? hoistedNoteId ?? "root";
    const [ searchText, setSearchText ] = useState("");
    const search = useDebouncedValue(searchText.trim(), SEARCH_DELAY_MS);
    const isSearchRefused = readReminderSearch(search) === null;
    const [ status, setStatus ] = useState<StatusFilter>("all");
    const [ storedGrouping, setGrouping ] = useTriliumOption("reminderListGrouping");
    const grouping = TIMELINE_GROUPINGS.find((value) => value === storedGrouping) ?? "month";
    const query = useMemo(() => (isSearchRefused ? null : toQuery(status, search, subtree)),
        [ isSearchRefused, status, search, subtree ]);
    const pageRef = useRef<HTMLDivElement>(null);
    const { pages, state } = useReminderPages(query, viewScope?.period, pageRef);
    const { entries, zone } = state;
    const nowMs = usePageClock(pages, entries);
    const [ range, setRange ] = useState<TimelineRange | null>(null);
    const [ isCollapsed, setIsCollapsed ] = useState(false);
    const [ targetId, setTargetId ] = useState<string | null>(null);
    const scrollerRef = useRef<HTMLDivElement>(null);
    const timelineRef = useRef<TimelineHandle | null>(null);
    const wallClocks = useRef(new WallClockCache()).current;
    const lastEnds = useRef(new LastOccurrenceEnds()).current;
    const snapshots = useLonghandSnapshots(state.serial, entries);

    const groups = useMemo(() => {
        if (!zone) {
            return [];
        }
        wallClocks.retain([ ...entries.map(({ timeMs }) => timeMs), nowMs ]);
        return buildReminderGroups(entries, nowMs, {
            zone, grouping, hasMoreBefore: state.hasMoreBefore, hasMoreAfter: state.hasMoreAfter,
            targetId, getWallClock: (timeMs) => wallClocks.get(zone, timeMs)
        });
    }, [ entries, nowMs, zone, grouping, state.hasMoreBefore, state.hasMoreAfter, targetId,
        wallClocks ]);
    const items = useMemo(() => groups.flatMap((group) => group.items), [ groups ]);
    useEffect(() => lastEnds.retain(entries), [ entries, lastEnds ]);

    const flash = useCallback((id: string) => {
        setTargetId(id);
        setTimeout(() => setTargetId((current) => (current === id ? null : current)),
            TARGET_FLASH_MS);
    }, []);
    useScrollAfterLoad(state, items, timelineRef, flash);

    const latest = useRef({ status, search, subtree, items });
    latest.current = { status, search, subtree, items };
    const jump = useCallback((entry: ReminderListItem) => {
        const target = entry.otherEdge;
        if (!target) {
            return;
        }
        const anchor: ReminderAnchor = { timeMs: target.timeMs, id: target.id };
        const current = latest.current;
        if (current.status !== "all" && current.status !== target.status) {
            pages.setQuery(toQuery("all", current.search, current.subtree), anchor);
            setStatus("all");
        } else if (current.items.some(({ key }) => key === target.id)) {
            timelineRef.current?.scrollToItem(target.id, { align: "center", focus: true });
            flash(target.id);
        } else {
            pages.reanchor(anchor);
        }
    }, [ pages, flash ]);
    const openMenu = useCallback(
        (entry: ReminderListItem, origin: LinkMenuOrigin, menuButton?: HTMLElement) =>
            void openEntryMenu({
                entry, origin, menuButton, snapshot: snapshots.get(entry.reminder.definition),
                reload: () => pages.reload()
            }), [ pages, snapshots ]);
    const wallNow = useMemo(() => (zone ? getWallClockNow(zone, nowMs) : 0), [ zone, nowMs ]);
    const context = useMemo(() => (zone
        ? { nowMs, wallNow, zone, lastEnds, jump, openMenu }
        : null), [ nowMs, wallNow, zone, lastEnds, jump, openMenu ]);

    const nowIndex = items.findIndex(({ key }) => key === NOW_KEY);
    const isNowShown = !isCollapsed && nowIndex >= 0 && !!range
        && nowIndex >= range.firstItem && nowIndex <= range.lastItem;
    const hasTimeline = !isSearchRefused && state.phase === "ready" && !!zone
        && entries.length > 0;

    function goToNow() {
        if (nowIndex >= 0) {
            timelineRef.current?.scrollToItem(NOW_KEY, { align: NOW_ALIGN, behavior: "smooth" });
        } else {
            pages.reanchor(null);
        }
    }

    return (
        <div className="reminder-list-page" ref={pageRef}>
            <div className="reminder-list-header">
                <SettingsSearch
                    query={searchText}
                    onChange={setSearchText}
                    placeholder={t("reminder_list.search_placeholder")}
                />
                <SegmentedChoice
                    className="reminder-list-statuses"
                    options={getStatusOptions(state.counts)}
                    currentValue={status}
                    onChange={setStatus}
                    collapseWhenNarrow
                />
                <Dropdown
                    className="reminder-list-grouping"
                    text={getTimelineGroupingLabel(grouping)}
                    icon="bx-calendar"
                    title={t("timeline.group_by")}
                >
                    <TimelineGroupingItems
                        value={grouping}
                        onChange={(value) => void setGrouping(value)}
                    />
                </Dropdown>
                {ancestorNoteId && (
                    <Admonition type="note" className="reminder-list-subtree">
                        <div className="reminder-list-subtree-text">
                            <Trans
                                i18nKey="reminder_list.subtree_notice"
                                components={{
                                    note: <NewNoteLink notePath={ancestorNoteId} showNoteIcon />
                                }}
                            />
                        </div>
                        <Button
                            text={t("reminder_list.show_all")}
                            size="small"
                            onClick={() => void noteContext?.setNote(
                                noteContext.notePath ?? note.noteId, { viewScope: {} })}
                        />
                    </Admonition>
                )}
            </div>
            {state.isCategoryOff && (
                <div className="reminder-list-notice">
                    <span>{t("reminder_list.category_off")}</span>
                    <LinkButton text={t("reminder_list.open_settings")} onClick={openSettings} />
                </div>
            )}
            <div className="reminder-list-scroller" ref={scrollerRef}>
                <div className="reminder-list-column">
                    {hasTimeline && context ? (
                        <ReminderListContext.Provider value={context}>
                            <Timeline
                                groups={groups}
                                renderItem={renderRow}
                                label={note.title}
                                grouping={grouping}
                                scrollElementRef={scrollerRef}
                                isWindowed
                                keepPositionAtStart
                                isCollapsed={isCollapsed}
                                onCollapsedChange={setIsCollapsed}
                                timelineRef={timelineRef}
                                onRangeChange={(next) => {
                                    setRange(next);
                                    pages.onRangeChange({ ...next,
                                        firstEntry: toAnchor(items[next.firstItem]) });
                                }}
                                onActivate={activateRow}
                                onItemContextMenu={(item, e) => {
                                    if (item.data.kind === "entry") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        openMenu(item.data.entry, e);
                                    }
                                }}
                            />
                        </ReminderListContext.Provider>
                    ) : (
                        <ListState
                            pages={pages}
                            phase={state.phase}
                            isSearchRefused={isSearchRefused}
                            hasZone={!!zone}
                            hasSearch={!!search}
                        />
                    )}
                    {hasTimeline && (
                        <div className="reminder-list-now-row">
                            {!isNowShown && (
                                <GoToNowButton
                                    isBelow={isNowBelow(nowIndex, range, entries, nowMs)}
                                    onClick={goToNow}
                                />
                            )}
                        </div>
                    )}
                </div>
            </div>
            {hasTimeline && !isMobile() && (
                <OverlayControlGroup placement="bottom-end" className="reminder-list-collapse">
                    <OverlayControlButton
                        icon={isCollapsed ? "bx-expand-alt" : "bx-collapse-alt"}
                        title={isCollapsed
                            ? t("timeline.expand_groups")
                            : t("timeline.collapse_groups")}
                        onClick={() => setIsCollapsed(!isCollapsed)}
                    />
                </OverlayControlGroup>
            )}
        </div>
    );
}

interface ListStateProps {
    pages: ReminderPages;
    phase: "loading" | "ready" | "failed";
    isSearchRefused: boolean;
    hasZone: boolean;
    hasSearch: boolean;
}

/** What the scroller shows in place of the timeline. */
function ListState({ pages, phase, isSearchRefused, hasZone, hasSearch }: ListStateProps) {
    if (isSearchRefused) {
        return <NoItems icon="bx bx-search" text={t("reminder_list.search_too_long")} />;
    }
    if (phase === "loading") {
        return <NoItems icon="bx bx-loader bx-spin" text={t("reminder_list.loading")} />;
    }
    if (phase === "failed") {
        return (
            <NoItems icon="bx bx-error-circle" text={t("reminder_list.failed")}>
                <Button text={t("reminder_list.retry")} onClick={() => pages.retry()} />
            </NoItems>
        );
    }
    if (!hasZone) {
        return (
            <NoItems icon="bx bx-time-five" text={t("reminder_list.no_zone")}>
                <Button text={t("reminder_list.open_settings")} onClick={openSettings} />
            </NoItems>
        );
    }
    return (
        <NoItems
            icon="bx bx-alarm-exclamation"
            text={hasSearch ? t("reminder_list.empty_search") : t("reminder_list.empty")}
        />
    );
}

/**
 * The button that scrolls to _Now_. On mobile, a fade behind it receives the taps that miss it, so
 * they do not open the entries under it.
 */
function GoToNowButton({ isBelow, onClick }: { isBelow: boolean, onClick: () => void }) {
    const button = (
        <OverlayControlGroup>
            <OverlayControlButton
                icon={isBelow ? "bx-chevron-down" : "bx-chevron-up"}
                title={t("reminder_list.go_to_now")}
                onClick={onClick}
            />
        </OverlayControlGroup>
    );
    return isMobile() ? <div className="reminder-list-now-fade">{button}</div> : button;
}

/** The body of an item: an entry, or _Now_ with its line. */
function renderRow({ data }: TimelineItem<ReminderRow>) {
    if (data.kind === "entry") {
        return <ReminderEntry entry={data.entry} />;
    }
    return (
        <div className="reminder-list-now-body">
            <span>{t("reminder_list.now")}</span>
            <span className="reminder-list-now-line" />
        </div>
    );
}

/** Enter on an entry, or a click beside its controls, opens its note in quick edit. */
function activateRow({ data }: TimelineItem<ReminderRow>, e: KeyboardEvent | MouseEvent) {
    if (data.kind !== "entry") {
        return;
    }
    const note = froca.getNoteFromCache(data.entry.noteId);
    link_context_menu.handleLinkContextMenuItem("openNoteInPopup", e,
        note?.getBestNotePathString() ?? data.entry.noteId);
}

/**
 * The page's clock, the backend's: read again at each answer, at the next whole minute and at the
 * time of the next loaded entry.
 */
function usePageClock(pages: ReminderPages, entries: readonly ReminderListItem[]) {
    const [ nowMs, setNowMs ] = useState(() => pages.readClock());
    useEffect(() => setNowMs(pages.readClock()), [ pages, entries ]);
    useEffect(() => {
        const nextMinute = (Math.floor(nowMs / 60_000) + 1) * 60_000;
        const nextEntry = entries.find(({ timeMs }) => timeMs > nowMs)?.timeMs ?? Infinity;
        const next = Math.min(nextMinute, nextEntry);
        const timer = setTimeout(() => setNowMs(Math.max(next, pages.readClock())),
            Math.max(0, next - pages.readClock()));
        return () => clearTimeout(timer);
    }, [ pages, entries, nowMs ]);
    return nowMs;
}

/**
 * The longhands of the loaded entries as froca held them when their page arrived, by their
 * definitions, as a note can have one of each class. A replacement of the entries takes them again.
 */
function useLonghandSnapshots(serial: number, entries: readonly ReminderListItem[]) {
    const ref = useRef({ serial: -1, snapshots: new Map<string, LonghandSnapshot>() });
    if (ref.current.serial !== serial) {
        ref.current = { serial, snapshots: new Map() };
    }
    const { snapshots } = ref.current;
    for (const entry of entries) {
        const { definition } = entry.reminder;
        const note = entry.attributeId === undefined && !snapshots.has(definition)
            ? froca.getNoteFromCache(entry.noteId)
            : null;
        if (note) {
            snapshots.set(definition, takeLonghandSnapshot(note, getEntryClass(entry)));
        }
    }
    return snapshots;
}

/**
 * After a load that replaced the entries: the top of _Now_ at 15% of the view for a load that
 * ends on it, the first entry of a period or after it at the top of the view, or the target of a
 * jump in the center with the focus. A period after the last entry gives the end of the list. A
 * target that the load lacks gives the first entry of the forward page, where the target was, and
 * a toast.
 */
function useScrollAfterLoad(
    state: ReturnType<typeof useReminderPages>["state"],
    items: TimelineItem<ReminderRow>[],
    timelineRef: { current: TimelineHandle | null },
    flash: (id: string) => void
) {
    const handledSerial = useRef(0);
    useLayoutEffect(() => {
        const timeline = timelineRef.current;
        if (state.serial === handledSerial.current || !timeline) {
            return;
        }
        handledSerial.current = state.serial;
        const { replacement } = state;
        const hasKey = (key: string) => items.some((item) => item.key === key);
        if (replacement.kind === "clock" && hasKey(NOW_KEY)) {
            timeline.scrollToItem(NOW_KEY, { align: NOW_ALIGN });
        } else if (replacement.kind === "period") {
            const key = state.forwardStartId ?? items.at(-1)?.key;
            if (key) {
                timeline.scrollToItem(key, { align: "start" });
            }
        } else if (replacement.kind === "target") {
            const { id } = replacement.anchor;
            if (hasKey(id)) {
                timeline.scrollToItem(id, { align: "center", focus: true });
                flash(id);
            } else {
                if (state.forwardStartId) {
                    timeline.scrollToItem(state.forwardStartId, { align: "center" });
                }
                toast.showMessage(t("reminder_list.target_changed"));
            }
        }
    }, [ state, items, timelineRef, flash ]);
}

function toQuery(status: StatusFilter, search: string, ancestorNoteId: string): ReminderQuery {
    return {
        ...(status === "all" ? {} : { statuses: [ status ] }),
        ...(search ? { search } : {}),
        ancestorNoteId
    };
}

function getStatusOptions(counts: Record<ReminderListStatus, number> | null) {
    const all = counts
        ? counts.upcoming + counts.overdue + counts.dismissed + counts.off
        : undefined;
    return [
        { value: "all" as const, label: t("reminder_list.status_all"), count: all },
        { value: "upcoming" as const, label: t("reminder_list.status_upcoming"),
            count: counts?.upcoming },
        { value: "overdue" as const, label: t("reminder_list.status_overdue"),
            count: counts?.overdue },
        { value: "dismissed" as const, label: t("reminder_list.status_dismissed"),
            count: counts?.dismissed }
    ];
}

function toAnchor(item: TimelineItem<ReminderRow> | undefined): ReminderAnchor | null {
    return item?.data.kind === "entry"
        ? { timeMs: item.data.entry.timeMs, id: item.data.entry.id }
        : null;
}

function openSettings() {
    void appContext.triggerCommand("showOptions", { section: "_optionsNotifications" });
}
