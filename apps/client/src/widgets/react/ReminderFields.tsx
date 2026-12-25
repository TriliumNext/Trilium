import "./ReminderFields.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    formatReminderDuration,
    type ReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import type { ReminderPriority } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import { t } from "../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../services/reminder_classes";
import {
    AT_THE_TIME,
    type EdgeDraft,
    type EdgeReminder,
    fromLeadTimeAmount,
    getLeadTimeUnit,
    LEAD_TIME_PRESETS,
    LEAD_TIME_UNITS,
    type ReminderDraft,
    type ReminderParameters,
    toLeadTimeAmount,
    UNIT_MINUTES
} from "../collections/reminder_model";
import { OptionCardSection } from "./Card";
import ContextualHelp from "./ContextualHelp";
import DurationInput from "./DurationInput";
import FormDropdownList from "./FormDropdownList";
import FormSelect from "./FormSelect";
import FormToggle from "./FormToggle";
import { useSpacedUpdate } from "./hooks/dom";
import { useAttributeRevision } from "./hooks/note";

/** The key of the _Custom_ item of a list of durations. */
export const CUSTOM_KEY = "custom";

/** How long an edit rests before its last step is written, in milliseconds. */
const EDIT_REST_MS = 500;

/** The priorities of a reminder, the highest first. */
export const PRIORITIES: readonly ReminderPriority[] = [ "high", "medium", "low" ];

export const PRIORITY_TITLES: Record<ReminderPriority, () => string> = {
    high: () => t("reminders.priority_high"),
    medium: () => t("reminders.priority_medium"),
    low: () => t("reminders.priority_low")
};

/** What the notifications of each priority do, shown under its title in a list. */
export const PRIORITY_DESCRIPTIONS: Record<ReminderPriority, () => string> = {
    high: () => t("reminders.priority_high_description"),
    medium: () => t("reminders.priority_medium_description"),
    low: () => t("reminders.priority_low_description")
};

/**
 * Whether a list of durations shows the field of a custom duration: from a pick of _Custom_ until a
 * preset is picked, and always for a duration that no preset matches.
 */
export function useIsCustom(isPreset: boolean): [ boolean, (isCustom: boolean) => void ] {
    const [ isCustom, setIsCustom ] = useState(!isPreset);
    useEffect(() => {
        if (!isPreset) {
            setIsCustom(true);
        }
    }, [ isPreset ]);
    return [ isCustom, setIsCustom ];
}

/** One step of an edit: gives `draft` with the edited value changed. */
export type DraftChange<D extends ReminderDraft = ReminderDraft> = (draft: D) => D;

/**
 * The draft that the controls of the reminder labels of `note` show, and the functions that write
 * another one. While the writes run, it is the last draft asked for, and else what `toDraft()`
 * makes of the labels and of the draft shown before.
 *
 * - `apply()` writes a draft with `write()`. Of the drafts given during a write, only the last is
 *   written.
 * - `applyAtRest()` is for a control that reports every step of an edit, such as a typed digit. It
 *   writes only once, `EDIT_REST_MS` after the last step or when the component goes. The change is
 *   made to the draft of that moment, so that it keeps what changed elsewhere since the step.
 */
export function useReminderDraft<D extends ReminderDraft>(
    note: FNote, toDraft: (previous: D | null) => D, write: (draft: D) => Promise<void>
) {
    useAttributeRevision(note);
    const remembered = useRef<D | null>(null);
    const read = toDraft(remembered.current);
    remembered.current = read;

    const [ , setRevision ] = useState(0);
    const rerender = () => setRevision((revision) => revision + 1);
    // Refs, as an edit can be written before the next render.
    const pending = useRef<D | null>(null);
    const queued = useRef<(() => Promise<void>) | null>(null);
    const isWriting = useRef(false);
    // The steps of an edit until they are written. A draft applied before that contains them.
    const held = useRef<DraftChange<D> | null>(null);
    const restedWrite = useSpacedUpdate(() => {
        const base = pending.current ?? remembered.current;
        if (held.current && base) {
            void apply(held.current(base));
        }
    }, EDIT_REST_MS);
    useLayoutEffect(() => () => void restedWrite.updateNowIfNecessary(), [ restedWrite ]);

    async function apply(draft: D) {
        held.current = null;
        pending.current = draft;
        rerender();
        queued.current = () => write(draft);
        if (isWriting.current) {
            return;
        }

        isWriting.current = true;
        try {
            // Each draft is planned from the labels that the writes before it left.
            while (queued.current) {
                const writeNext = queued.current;
                queued.current = null;
                await writeNext();
            }
        } catch {
            // `server` shows the error of the failed request. The controls show the labels again.
            queued.current = null;
        } finally {
            isWriting.current = false;
            pending.current = null;
            rerender();
        }
    }

    function applyAtRest(change: DraftChange<D>) {
        const earlier = held.current;
        held.current = (draft) => change(earlier ? earlier(draft) : draft);
        rerender();
        restedWrite.resetUpdateTimer();
        restedWrite.scheduleUpdate();
    }

    const written = pending.current ?? read;
    return { draft: held.current ? held.current(written) : written, apply, applyAtRest };
}

/** Whether the list of the times of a notification has an item for `leadTime`. */
export function isPresetLeadTime(leadTime: ReminderDuration) {
    const key = formatReminderDuration(leadTime);
    return key === AT_THE_TIME_KEY || PRESET_KEYS.has(key);
}

interface LeadTimeSelectProps {
    edge: ReminderEdge;
    /** The class whose words name the start itself, `reminder` by default. */
    reminderClass?: ReminderClassName;
    draft: EdgeDraft;
    lock: EdgeReminder["lock"];
    isDisabled: boolean;
    /** The longest lead time, in minutes. A longer preset is disabled. */
    limit: number;
    /**
     * Adds an _Off_ item first, for a notification without a switch: a pick then switches it on or
     * off. With a `lock`, only the locked time stays.
     */
    hasOff?: boolean;
    /** Whether the host shows the field of a custom time, from `useIsCustom()`. */
    isCustom: boolean;
    onCustomChange(isCustom: boolean): void;
    onChange(draft: EdgeDraft): void;
}

interface LeadTimeChoice {
    key: string;
    title: string;
    isDisabled?: boolean;
}

/**
 * The list of the times of a notification: _Off_ with `hasOff`, the time itself, the preset lead
 * times and _Custom_.
 */
export function LeadTimeSelect({
    edge, reminderClass = "reminder", draft, lock, isDisabled, limit, hasOff, isCustom,
    onCustomChange, onChange
}: LeadTimeSelectProps) {
    const choices: LeadTimeChoice[] = [
        ...(hasOff ? [ { key: OFF_KEY, title: t("reminders.off") } ] : []),
        {
            key: AT_THE_TIME_KEY,
            title: edge === "start"
                ? REMINDER_CLASS_CAPTIONS[reminderClass].atStart()
                : t("reminders.at_end")
        },
        ...LEAD_TIME_PRESETS.map((preset) => ({
            key: formatReminderDuration(preset),
            title: describeLeadTime(preset),
            isDisabled: reminderDurationToMinutes(preset) > limit
        })),
        { key: CUSTOM_KEY, title: t("reminders.custom") }
    ];
    let current = isCustom ? CUSTOM_KEY : formatReminderDuration(draft.leadTime);
    if (lock === "several") {
        choices.push({ key: SEVERAL_KEY, title: t("reminders.several") });
        current = SEVERAL_KEY;
    }
    // A locked time can't change, so it is the only time to pick besides Off.
    if (hasOff && lock) {
        for (const choice of choices) {
            choice.isDisabled = choice.key !== OFF_KEY && choice.key !== current;
        }
    }
    if (hasOff && !draft.isOn) {
        current = OFF_KEY;
    }

    const onPick = (picked: string) => {
        if (picked === OFF_KEY) {
            onChange({ ...draft, isOn: false });
            return;
        }
        const next = hasOff ? { ...draft, isOn: true } : draft;
        if (hasOff && lock) {
            onChange(next);
            return;
        }
        if (picked === CUSTOM_KEY) {
            onCustomChange(true);
            onChange({ ...next, leadTime: getCustomLeadTime(draft.leadTime) });
            return;
        }
        const preset = [ AT_THE_TIME, ...LEAD_TIME_PRESETS ]
            .find((candidate) => formatReminderDuration(candidate) === picked);
        if (preset) {
            onCustomChange(false);
            onChange({ ...next, leadTime: preset });
        }
    };

    return (
        <FormSelect
            values={choices}
            keyProperty="key"
            titleProperty="title"
            disabledProperty="isDisabled"
            currentValue={current}
            disabled={isDisabled}
            aria-label={LEAD_TIME_TITLES[edge]()}
            onChange={onPick}
        />
    );
}

interface PrioritySelectProps {
    priority: ReminderPriority;
    /** The ID of the toggle, for a `<label for>`. */
    id?: string;
    onChange(priority: ReminderPriority): void;
}

/** The list of the priorities, each with its description. */
export function PrioritySelect({ priority: current, id, onChange }: PrioritySelectProps) {
    return (
        <FormDropdownList
            id={id}
            className="reminder-priority-select"
            dropdownContainerClassName="reminder-priority-menu"
            placement="bottom-end"
            mobileBottomSheet
            values={PRIORITIES.map((priority) => ({
                priority,
                title: PRIORITY_TITLES[priority](),
                description: PRIORITY_DESCRIPTIONS[priority]()
            }))}
            keyProperty="priority"
            titleProperty="title"
            descriptionProperty="description"
            currentValue={current}
            onChange={(picked) => {
                const priority = PRIORITIES.find((candidate) => candidate === picked);
                if (priority) {
                    onChange(priority);
                }
            }}
        />
    );
}

interface ReminderDurationInputProps {
    duration: ReminderDuration;
    /** The longest duration, in minutes. Longer amounts are disabled. */
    limit: number;
    isDisabled?: boolean;
    /** The accessible name of the field. */
    label: string;
    /** The ID of the field, for a `<label for>`. */
    id?: string;
    /** Receives each step of an edit, such as a typed digit. */
    onChange(duration: ReminderDuration): void;
}

/**
 * A custom lead time or snooze in the duration field, in minutes, hours or days. The number box
 * takes the amounts up to `limit`, also those that the picker doesn't offer, such as 90 minutes.
 */
export function ReminderDurationInput({
    duration, limit, isDisabled, label, id, onChange
}: ReminderDurationInputProps) {
    const [ chosenUnit, setChosenUnit ] = useState(() => getLeadTimeUnit(duration));
    // A duration that is not a whole number of the chosen unit shows in a unit of its own.
    const unit = toLeadTimeAmount(duration, chosenUnit) === null
        ? getLeadTimeUnit(duration)
        : chosenUnit;

    return (
        <DurationInput
            value={{ amount: toLeadTimeAmount(duration, unit) ?? 0, unit }}
            units={LEAD_TIME_UNITS}
            maxAmounts={{
                minutes: limit,
                hours: Math.floor(limit / UNIT_MINUTES.hours),
                days: Math.floor(limit / UNIT_MINUTES.days)
            }}
            disabled={isDisabled}
            label={label}
            id={id}
            onChange={({ amount, unit: picked }) => {
                if (picked !== "months") {
                    setChosenUnit(picked);
                    onChange(fromLeadTimeAmount(amount, picked));
                }
            }}
        />
    );
}

interface ReminderFlagSectionsProps {
    /** `reminder` by default. */
    reminderClass?: ReminderClassName;
    draft: ReminderParameters;
    /** Adds a help icon, whose text is about a single reminder and not the defaults of many. */
    hasHelp?: boolean;
    onChange(changes: Partial<ReminderParameters>): void;
}

/** Whether the reminders of a class can show the progress of an ongoing event. */
export function canTrackProgress(reminderClass: ReminderClassName) {
    return getReminderClass(reminderClass).parameters.includes("trackOngoingProgress");
}

/**
 * The card sections of the progress flag, for a class that has it, and of the request for a new
 * date after Dismiss.
 */
export function ReminderFlagSections({
    reminderClass = "reminder", draft, hasHelp, onChange
}: ReminderFlagSectionsProps) {
    return (
        <>
            {/* TODO: Show the switch once the progress of an event is implemented.
            {canTrackProgress(reminderClass) && (
                <OptionCardSection
                    name="reminder-track-progress"
                    label={t("reminders.track_progress")}
                >
                    <FormToggle
                        currentValue={draft.tracksOngoingProgress}
                        onChange={(tracksOngoingProgress) => onChange({ tracksOngoingProgress })}
                    />
                </OptionCardSection>
            )}
            */}
            <OptionCardSection
                name="reminder-reschedule"
                label={(
                    <>
                        {t("reminders.request_reschedule")}
                        {hasHelp && (
                            <ContextualHelp helpMessage={t("reminders.request_reschedule_help")} />
                        )}
                    </>
                )}
            >
                <FormToggle
                    currentValue={draft.asksForReschedule}
                    onChange={(asksForReschedule) => onChange({ asksForReschedule })}
                />
            </OptionCardSection>
        </>
    );
}

/**
 * The lead time that _Custom_ starts from: `leadTime`, or 1 minute for the time itself, which
 * `ReminderDurationInput` can't pick.
 */
function getCustomLeadTime(leadTime: ReminderDuration): ReminderDuration {
    return reminderDurationToMinutes(leadTime) === 0 ? { days: 0, minutes: 1 } : leadTime;
}

/** The name of a preset lead time in the list, such as "15 min before". */
function describeLeadTime({ days, minutes }: ReminderDuration) {
    if (days > 0) {
        return t("reminders.days_before", { count: days });
    }
    if (minutes % 60 === 0) {
        return t("reminders.hours_before", { count: minutes / 60 });
    }
    return t("reminders.minutes_before", { count: minutes });
}

/** The key of the _Off_ item of the list of the times of a notification. */
const OFF_KEY = "off";
const AT_THE_TIME_KEY = formatReminderDuration(AT_THE_TIME);
const PRESET_KEYS = new Set(LEAD_TIME_PRESETS.map(formatReminderDuration));
const SEVERAL_KEY = "several";

const LEAD_TIME_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("reminders.start_lead_time"),
    end: () => t("reminders.end_lead_time")
};
