import "./recent_changes.css";

import type { RecentChangeRow } from "@triliumnext/commons";
import type { RefObject } from "preact";
import {
    Dispatch, StateUpdater, useCallback, useEffect, useMemo, useRef, useState
} from "preact/hooks";

import appContext from "../../components/app_context";
import type FNote from "../../entities/fnote";
import dateNoteService from "../../services/date_notes";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import hoisted_note from "../../services/hoisted_note";
import { t } from "../../services/i18n";
import link from "../../services/link";
import server from "../../services/server";
import toast from "../../services/toast";
import ws from "../../services/ws";
import { formatDuration } from "../../utils/formatters";
import Dropdown from "../react/Dropdown";
import { FormDropdownDivider, FormListHeader, FormListItem } from "../react/FormList";
import { useTriliumEvent } from "../react/hooks/events";
import { useTriliumOption, useTriliumOptionInt } from "../react/hooks/options";
import Modal from "../react/Modal";
import NoItems from "../react/NoItems";
import RawHtml from "../react/RawHtml";
import Timeline, {
    formatTimelineGroupLabel, formatTimelineTime, getTimelineGroupKey, type TimelineGroup,
    type TimelineGrouping, type TimelineItem
} from "../react/Timeline";

export default function RecentChangesDialog() {
    const [ ancestorNoteId, setAncestorNoteId ] = useState<string>();
    const [ recentChanges, setRecentChanges ] = useState<RecentChangeRow[]>();
    const [ refreshCounter, setRefreshCounter ] = useState(0);
    const [ shown, setShown ] = useState(false);
    const [ deletedOnly, setDeletedOnly ] = useState(false);
    const [ ancestorTitle, setAncestorTitle ] = useState<string>();
    const [ eraseAfterSeconds ] = useTriliumOptionInt("eraseEntitiesAfterTimeInSeconds");
    const [ eraseTimeScale ] = useTriliumOptionInt("eraseEntitiesAfterTimeScale");
    const [ storedGrouping, setGrouping ] = useTriliumOption("recentChangesGrouping");
    const grouping = GROUPINGS.find(({ value }) => value === storedGrouping)?.value ?? "day";
    const bodyRef = useRef<HTMLDivElement>(null);

    useTriliumEvent("showRecentChanges", ({ ancestorNoteId }) => {
        setAncestorNoteId(ancestorNoteId ?? hoisted_note.getHoistedNoteId());
        setDeletedOnly(false);
        setShown(true);
    });

    useTriliumEvent("showDeletedNotes", ({ ancestorNoteId }) => {
        setAncestorNoteId(ancestorNoteId ?? hoisted_note.getHoistedNoteId());
        setDeletedOnly(true);
        setShown(true);
    });

    useEffect(() => {
        // A scoped view (a hoisted note, or a subtree opened from the tree context menu) should say
        // which subtree it covers. Root is the implicit default and needs no qualifier.
        if (!ancestorNoteId || ancestorNoteId === "root") {
            setAncestorTitle(undefined);
            return;
        }

        // Reopening the dialog for another subtree while this lookup is in flight would otherwise let
        // the stale title win, so ignore a resolution that arrives after the ancestor changed.
        let active = true;

        froca.getNote(ancestorNoteId, true).then((note) => {
            if (active) {
                setAncestorTitle(note?.title);
            }
        });

        return () => {
            active = false;
        };
    }, [ ancestorNoteId ]);

    // `ancestorNoteId` is a dependency: the dialog can already be open when it is re-triggered for a
    // different subtree (e.g. from the tree context menu), and without it the list would keep showing
    // the previous ancestor's results under the newly updated heading.
    useEffect(() => {
        if (!ancestorNoteId) return;
        server.get<RecentChangeRow[]>(`recent-changes/${ancestorNoteId}?deletedOnly=${deletedOnly}`)
            .then(async (recentChanges) => {
                // preload all notes into cache
                await froca.getNotes(
                    recentChanges.map((r) => r.noteId),
                    true
                );

                setRecentChanges(recentChanges);
            });
    }, [ shown, refreshCounter, deletedOnly, ancestorNoteId ]);

    const baseTitle = deletedOnly ? t("recent_changes.deleted_notes_title") : t("recent_changes.title");
    // Null until the options have loaded, in which case the retention hint is omitted rather than
    // stating an unknown window.
    const erasePeriod = formatDuration(eraseAfterSeconds, eraseTimeScale);
    const title = ancestorTitle
        ? t("recent_changes.title_with_ancestor", { title: baseTitle, ancestorTitle })
        : baseTitle;

    return (
        <Modal
            title={title}
            className={`recent-changes-dialog ${deletedOnly ? "recent-changes-dialog-view-mode-deleted-only" : "recent-changes-dialog-view-mode-all-changes"}`}
            size="lg"
            scrollable
            bodyRef={bodyRef}
            header={
                <Dropdown
                    className="recent-changes-actions"
                    buttonClassName="custom-title-bar-button bx bx-dots-horizontal-rounded"
                    title={t("recent_changes.more_actions")}
                    hideToggleArrow
                    noSelectButtonStyle
                >
                    <FormListHeader text={t("timeline.group_by")} />
                    {GROUPINGS.map(({ value, label }) => (
                        <FormListItem
                            key={value}
                            checkable
                            checked={grouping === value}
                            onClick={() => void setGrouping(value)}
                        >{label}</FormListItem>
                    ))}
                    <FormDropdownDivider />
                    <FormListItem
                        icon="bx bx-trash"
                        onClick={() => {
                            server.post("notes/erase-deleted-notes-now").then(() => {
                                setRefreshCounter(refreshCounter + 1);
                                toast.showMessage(t("recent_changes.deleted_notes_message"));
                            });
                        }}
                    >{t("recent_changes.erase_notes_button")}</FormListItem>
                    {deletedOnly && <>
                        <FormDropdownDivider />
                        <FormListItem
                            icon="bx bx-cog"
                            onClick={() => void appContext.triggerCommand("showOptions", { section: "_optionsOther" })}
                        >{t("recent_changes.deleted_notes_settings")}</FormListItem>
                    </>}
                </Dropdown>
            }
            onHidden={() => setShown(false)}
            show={shown}
        >
            <div className="recent-changes-content">
                {recentChanges?.length
                    ? <RecentChangesTimeline
                        recentChanges={recentChanges}
                        grouping={grouping}
                        setShown={setShown}
                        label={title}
                        scrollElementRef={bodyRef}
                    />
                    : deletedOnly
                        ? <NoItems icon="bx bx-trash-alt" text={t("recent_changes.no_deleted_notes_message")}>
                            {erasePeriod && <small>{t("recent_changes.no_deleted_notes_erasure_hint", { duration: erasePeriod })}</small>}
                        </NoItems>
                        : <NoItems icon="bx bx-history" text={t("recent_changes.no_changes_message")} />}
            </div>
        </Modal>
    );
}

/** The groupings of the menu, with their names. */
const GROUPINGS: { value: TimelineGrouping, label: string }[] = [
    { value: "day", label: t("timeline.group_by_day") },
    { value: "month", label: t("timeline.group_by_month") },
    { value: "year", label: t("timeline.group_by_year") }
];

interface RecentChangesTimelineProps {
    recentChanges: RecentChangeRow[];
    grouping: TimelineGrouping;
    setShown: Dispatch<StateUpdater<boolean>>;
    label: string;
    scrollElementRef: RefObject<HTMLElement | null>;
}

function RecentChangesTimeline({
    recentChanges, grouping, setShown, label, scrollElementRef
}: RecentChangesTimelineProps) {
    const groups = useMemo(
        () => toTimelineGroups(recentChanges, grouping),
        [ recentChanges, grouping ]
    );
    const renderItem = useCallback(({ data }: TimelineItem<RecentChange>) => (
        data.notePath
            ? <NoteLink notePath={data.notePath} title={data.change.current_title} />
            : <DeletedNoteLink change={data.change} setShown={setShown} />
    ), [ setShown ]);

    return (
        <Timeline
            groups={groups}
            renderItem={renderItem}
            label={label}
            headingLevel={6}
            grouping={grouping}
            scrollElementRef={scrollElementRef}
            onActivate={openChange}
        />
    );
}

/** A change, with what its row of the timeline needs. */
interface RecentChange {
    change: RecentChangeRow;
    /** The path of the note, for a change of a note that is not deleted. */
    notePath: string | undefined;
}

/**
 * The changes as the groups of the timeline: the days, months or years of `groupByDate()`. A
 * period is one group, where it first appears: the route sorts by UTC while each date has the
 * offset of its client, so a period can come back. A change is keyed by its note and date, and a
 * counter for those that share both.
 */
export function toTimelineGroups(rows: RecentChangeRow[], grouping: TimelineGrouping) {
    const keyCounts = new Map<string, number>();
    const groupedByDate = groupByDate(rows, grouping);
    return Array.from(groupedByDate, ([ key, changes ]): TimelineGroup<RecentChange> => ({
        key,
        label: formatTimelineGroupLabel(key, grouping),
        items: changes.map((change) => {
            const baseKey = `${change.noteId}:${change.date}`;
            const count = keyCounts.get(baseKey) ?? 0;
            keyCounts.set(baseKey, count + 1);
            const isDeleted = !!change.current_isDeleted;
            const notePath = isDeleted
                ? undefined
                : froca.getNoteFromCache(change.noteId)?.getBestNotePathString();
            return {
                key: count ? `${baseKey}:${count}` : baseKey,
                time: formatTimelineTime(change.date, grouping),
                timeTitle: change.date,
                className: isDeleted ? "deleted-note" : undefined,
                data: { change, notePath }
            };
        })
    }));
}

/** Opens the note of a row, as its link does. A deleted note has nothing to open. */
function openChange({ data }: TimelineItem<RecentChange>, e: KeyboardEvent | MouseEvent) {
    if (!data.notePath) return;
    link.goToLinkExt(e instanceof MouseEvent ? e : null, `#${data.notePath}`);
}

function NoteLink({ notePath, title }: { notePath: string, title: string }) {
    const [ noteLink, setNoteLink ] = useState<JQuery<HTMLElement> | null>(null);
    useEffect(() => {
        link.createLink(notePath, {
            title,
            showNotePath: true
        }).then(setNoteLink);
    }, [notePath, title]);
    return (
        noteLink ? <RawHtml className="note-title" html={noteLink[0].innerHTML} /> : <span className="note-title">{title}</span>
    );
}

function DeletedNoteLink({ change, setShown }: { change: RecentChangeRow, setShown: Dispatch<StateUpdater<boolean>> }) {
    return (
        <span>
            {/* `data-href` (not `href`, so it stays non-navigable) carries the note id to the global
                tooltip; the trailing `?` marks it as a note link rather than an in-page anchor.
                `data-note-deleted` tells the tooltip to resolve it via the deleted-content route. */}
            <span className="note-title" data-href={`#${change.noteId}?`} data-note-deleted>{change.current_title}</span>
            &nbsp;
            (<a href="javascript:" onClick={() => undeleteNote(change, setShown)}>{t("recent_changes.undelete_link")}</a>)
        </span>
    );
}

/**
 * Restores a deleted note. When its original parent is gone (deleted or erased) there is no location
 * to put it back into, so — after telling the user — the note is restored into the default new-note
 * location (the inbox) instead. On success the dialog closes and the restored note is opened.
 */
async function undeleteNote(change: RecentChangeRow, setShown: Dispatch<StateUpdater<boolean>>) {
    const hasOriginalLocation = !!change.canBeUndeleted;

    const confirmed = await dialog.confirm(hasOriginalLocation
        ? t("recent_changes.confirm_undelete")
        : t("recent_changes.confirm_undelete_to_default_location"));

    if (!confirmed) {
        return;
    }

    let fallbackParent: FNote | null = null;

    if (!hasOriginalLocation) {
        fallbackParent = await dateNoteService.getInboxNote();

        if (!fallbackParent) {
            toast.showError(t("recent_changes.undelete_failed"));
            return;
        }
    }

    // The note may still fail to restore if it was erased since the dialog opened, so act on the reported result.
    const { undeleted, restoredToFallbackParent } = await server.put<UndeleteResponse>(
        `notes/${change.noteId}/undelete`,
        { fallbackParentNoteId: fallbackParent?.noteId }
    );

    if (!undeleted) {
        toast.showError(t("recent_changes.undelete_failed"));
        return;
    }

    if (restoredToFallbackParent && fallbackParent) {
        // The note could not go back where it was, so name where it actually landed — the user only
        // saw a prompt about the fallback, never a confirmation of it.
        toast.showMessage(t("recent_changes.undeleted_to_default_location", { title: fallbackParent.title }));
    }

    setShown(false);
    await ws.waitForMaxKnownEntityChangeId();
    appContext.tabManager.getActiveContext()?.setNote(change.noteId);
}

interface UndeleteResponse {
    undeleted: boolean;
    restoredToFallbackParent: boolean;
}

function groupByDate(rows: RecentChangeRow[], grouping: TimelineGrouping) {
    const groupedByDate = new Map<string, RecentChangeRow[]>();

    for (const row of rows) {
        const groupKey = getTimelineGroupKey(row.date, grouping);

        let groupRows = groupedByDate.get(groupKey);
        if (!groupRows) {
            groupRows = [];
            groupedByDate.set(groupKey, groupRows);
        }

        groupRows.push(row);
    }

    return groupedByDate;
}
