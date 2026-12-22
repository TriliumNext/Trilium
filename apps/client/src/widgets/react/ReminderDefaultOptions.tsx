import "./ReminderDefaultOptions.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import { useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import { t } from "../../services/i18n";
import {
    type EdgeDraft,
    type EdgeReminder,
    MAX_LEAD_MINUTES,
    readReminderDefaultLabels,
    readReminderDefaults,
    type ReminderDefaultsDraft,
    toReminderDefaultsDraft,
    writeReminderDefaults
} from "../collections/reminder_model";
import { Card, OptionCardSection } from "./Card";
import FormSelect from "./FormSelect";
import FormTextBox from "./FormTextBox";
import FormToggle from "./FormToggle";
import { useTriliumEvent } from "./hooks/events";
import {
    CUSTOM_KEY, getCustomLeadTime, isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES,
    ReminderDurationInput, useHeldEdit, useIsCustom
} from "./ReminderFields";

/**
 * The reminder defaults of a collection: the reminder labels of its note, written as inheritable
 * labels so that they reach every child. Nothing for a search note.
 */
export default function ReminderDefaultOptions({ note }: { note: FNote }) {
    const { defaults, draft, apply, applyAtRest } = useReminderDefaults(note);

    // Inheritable labels reach the children of a note, not the results of a search.
    if (note.type === "search") {
        return null;
    }

    return (
        <Card className="reminder-default-options" heading={t("reminder_default_options.title")}>
            <TitlePrefixOption
                group={draft.group}
                onChange={(group) => apply({ ...draft, group })}
            />
            <EdgeOption
                edge="start"
                reminder={defaults.start}
                draft={draft.start}
                onChange={(start) => apply({ ...draft, start })}
                onEdit={(start) => applyAtRest({ ...draft, start })}
            />
            <EdgeOption
                edge="end"
                reminder={defaults.end}
                draft={draft.end}
                onChange={(end) => apply({ ...draft, end })}
                onEdit={(end) => applyAtRest({ ...draft, end })}
            />
            <OptionCardSection name="reminder-default-priority" label={t("reminders.priority")}>
                <FormSelect
                    values={PRIORITIES.map((priority) => ({
                        priority, title: PRIORITY_TITLES[priority]()
                    }))}
                    keyProperty="priority"
                    titleProperty="title"
                    currentValue={draft.priority}
                    onChange={(picked) => {
                        const priority = PRIORITIES.find((candidate) => candidate === picked);
                        if (priority) {
                            apply({ ...draft, priority });
                        }
                    }}
                />
            </OptionCardSection>
            <OptionCardSection
                name="reminder-default-track-progress"
                label={t("reminders.track_progress")}
            >
                <FormToggle
                    currentValue={draft.tracksOngoingProgress}
                    onChange={(tracksOngoingProgress) => apply({ ...draft, tracksOngoingProgress })}
                />
            </OptionCardSection>
            <OptionCardSection
                name="reminder-default-reschedule"
                label={t("reminders.request_reschedule")}
            >
                <FormToggle
                    currentValue={draft.asksForReschedule}
                    onChange={(asksForReschedule) => apply({ ...draft, asksForReschedule })}
                />
            </OptionCardSection>
            <SnoozeOption
                snooze={draft.snooze}
                onChange={(snooze) => apply({ ...draft, snooze })}
                onEdit={(snooze) => applyAtRest({ ...draft, snooze })}
            />
        </Card>
    );
}

/**
 * The reminder defaults of `note` as its labels give them, the draft that the card shows, and
 * `apply()`, which writes a draft. While the writes run, the card shows the last draft asked for.
 * `applyAtRest()` writes only the last draft of an edit, for a control that reports its every step.
 */
function useReminderDefaults(note: FNote) {
    const [ , setRevision ] = useState(0);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some((row) => attributes.isAffecting(row, note))) {
            setRevision((revision) => revision + 1);
        }
    });

    const defaults = readReminderDefaults(readReminderDefaultLabels(note));
    const remembered = useRef<ReminderDefaultsDraft | null>(null);
    remembered.current = toReminderDefaultsDraft(defaults, remembered.current);

    const [ pending, setPending ] = useState<ReminderDefaultsDraft | null>(null);
    const lastWrite = useRef<Promise<void> | null>(null);
    const { held, hold } = useHeldEdit(apply);

    function apply(draft: ReminderDefaultsDraft) {
        held.current = null;
        setPending(draft);
        const write = writeReminderDefaults(note, () => draft);
        lastWrite.current = write;
        void write.then(() => {
            if (lastWrite.current === write) {
                // An edit that began during the writes stays on the card.
                setPending(held.current);
            }
        });
    }

    function applyAtRest(draft: ReminderDefaultsDraft) {
        setPending(draft);
        hold(draft);
    }

    return { defaults, draft: pending ?? remembered.current, apply, applyAtRest };
}

interface TitlePrefixOptionProps {
    group: string;
    onChange(group: string): void;
}

/** The text before the title of each notification: the `#notificationGroup` of the children. */
function TitlePrefixOption({ group, onChange }: TitlePrefixOptionProps) {
    const [ text, setText ] = useState(group);
    useEffect(() => setText(group), [ group ]);

    return (
        <OptionCardSection
            name="reminder-default-title-prefix"
            label={t("reminder_default_options.title_prefix")}
        >
            <FormTextBox
                currentValue={text}
                placeholder={t("reminder_default_options.title_prefix_placeholder")}
                onChange={setText}
                onBlur={(value) => {
                    if (value !== group) {
                        onChange(value);
                    }
                }}
            />
        </OptionCardSection>
    );
}

interface EdgeOptionProps {
    edge: ReminderEdge;
    reminder: EdgeReminder;
    draft: EdgeDraft;
    onChange(draft: EdgeDraft): void;
    /** Receives each step of an edit of the custom time. */
    onEdit(draft: EdgeDraft): void;
}

/**
 * The switch of the notification about the start or the end, with its time: always for the start,
 * and for the end only while it is on.
 */
function EdgeOption({ edge, reminder, draft, onChange, onEdit }: EdgeOptionProps) {
    const isBlocked = !draft.isOn && reminder.blocker !== null;

    return (
        <OptionCardSection
            name={`reminder-default-${edge}`}
            label={EDGE_TITLES[edge]()}
            description={isBlocked ? t("reminder_default_options.off_elsewhere") : undefined}
            // The start keeps its time while off, for events that turn on their own reminder.
            // The end can't: core reads any `reminder:notifyBeforeEnd` as an end notification.
            subSectionsVisible={draft.isOn || edge === "start"}
            subSections={
                <NotifyOption
                    edge={edge}
                    reminder={reminder}
                    draft={draft}
                    onChange={onChange}
                    onEdit={onEdit}
                />
            }
        >
            <FormToggle
                currentValue={draft.isOn}
                disabled={isBlocked}
                onChange={(isOn) => onChange({ ...draft, isOn })}
            />
        </OptionCardSection>
    );
}

/** The time of a notification: a preset, or a custom one in the duration field after the list. */
function NotifyOption({ edge, reminder, draft, onChange, onEdit }: EdgeOptionProps) {
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));
    const isLocked = reminder.lock !== null;

    return (
        <OptionCardSection
            className="reminder-default-duration"
            label={t("reminder_default_options.notify")}
            description={getLockHint(reminder.lock)}
        >
            <LeadTimeSelect
                edge={edge}
                chosenKey={isCustom ? CUSTOM_KEY : formatReminderDuration(draft.leadTime)}
                lock={reminder.lock}
                isDisabled={isLocked}
                limit={MAX_LEAD_MINUTES}
                onCustom={() => {
                    setIsCustom(true);
                    onChange({ ...draft, leadTime: getCustomLeadTime(draft.leadTime) });
                }}
                onChange={(leadTime) => {
                    setIsCustom(false);
                    onChange({ ...draft, leadTime });
                }}
            />
            {isCustom && reminder.lock !== "several" && (
                <ReminderDurationInput
                    duration={draft.leadTime}
                    isDisabled={isLocked}
                    limit={MAX_LEAD_MINUTES}
                    label={t("reminders.remind_before")}
                    onChange={(leadTime) => onEdit({ ...draft, leadTime })}
                />
            )}
        </OptionCardSection>
    );
}

interface SnoozeOptionProps {
    /** The snooze of the labels, or `null` for the default one. */
    snooze: ReminderDuration | null;
    /** Receives the item picked in the list. */
    onChange(snooze: ReminderDuration | null): void;
    /** Receives each step of an edit of the custom snooze. */
    onEdit(snooze: ReminderDuration): void;
}

/**
 * The delay that the Snooze prompt offers: the default, a preset, or a custom one after the list.
 */
function SnoozeOption({ snooze, onChange, onEdit }: SnoozeOptionProps) {
    const key = snooze ? formatReminderDuration(snooze) : DEFAULT_SNOOZE_KEY;
    const isPreset = key === DEFAULT_SNOOZE_KEY || SNOOZE_PRESET_KEYS.has(key);
    const [ isCustom, setIsCustom ] = useIsCustom(isPreset);
    const choices = [
        { key: DEFAULT_SNOOZE_KEY, title: t("reminder_default_options.snooze_default") },
        ...SNOOZE_PRESETS.map((preset) => ({
            key: formatReminderDuration(preset), title: describeSnooze(preset)
        })),
        { key: CUSTOM_KEY, title: t("reminders.custom") }
    ];

    const onPick = (picked: string) => {
        if (picked === CUSTOM_KEY) {
            setIsCustom(true);
            return;
        }
        if (picked === DEFAULT_SNOOZE_KEY) {
            setIsCustom(false);
            onChange(null);
            return;
        }
        const preset = SNOOZE_PRESETS.find((candidate) =>
            formatReminderDuration(candidate) === picked);
        if (preset) {
            setIsCustom(false);
            onChange(preset);
        }
    };

    return (
        <OptionCardSection
            className="reminder-default-duration"
            label={t("reminder_default_options.snooze")}
        >
            <FormSelect
                values={choices}
                keyProperty="key"
                titleProperty="title"
                currentValue={isCustom ? CUSTOM_KEY : key}
                aria-label={t("reminder_default_options.snooze")}
                onChange={onPick}
            />
            {isCustom && (
                <ReminderDurationInput
                    duration={snooze ?? CUSTOM_SNOOZE_START}
                    limit={MAX_LEAD_MINUTES}
                    label={t("reminder_default_options.snooze_for")}
                    onChange={onEdit}
                />
            )}
        </OptionCardSection>
    );
}

/** Why the time of a notification can't change, or nothing when it can. */
function getLockHint(lock: EdgeReminder["lock"]) {
    if (lock === "several") {
        return t("reminder_default_options.several_hint");
    }
    return lock === "inherited" ? t("reminder_default_options.inherited_hint") : undefined;
}

/** The name of a preset snooze in the list, such as "10 minutes". */
function describeSnooze({ days, minutes }: ReminderDuration) {
    if (days > 0) {
        return t("time_interval.days", { count: days });
    }
    if (minutes % 60 === 0) {
        return t("time_interval.hours", { count: minutes / 60 });
    }
    return t("time_interval.minutes", { count: minutes });
}

/** The delays that the list of the snooze offers after the default one. */
const SNOOZE_PRESETS: readonly ReminderDuration[] = [
    { days: 0, minutes: 5 },
    { days: 0, minutes: 10 },
    { days: 0, minutes: 15 },
    { days: 0, minutes: 30 },
    { days: 0, minutes: 60 },
    { days: 1, minutes: 0 }
];
const SNOOZE_PRESET_KEYS = new Set(SNOOZE_PRESETS.map(formatReminderDuration));
const DEFAULT_SNOOZE_KEY = "default";
/** The custom snooze that the duration field shows for the default one. */
const CUSTOM_SNOOZE_START: ReminderDuration = { days: 0, minutes: 10 };

const EDGE_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("reminder_default_options.remind_at_start"),
    end: () => t("reminder_default_options.remind_at_end")
};
