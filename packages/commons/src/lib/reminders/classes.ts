/**
 * @module
 *
 * The reminder classes. A reminder has parts: its dates, its rule and its parameters. A class gives
 * each part the name of its label, or none. `reminder` serves the entries of a calendar, and `due`
 * the tasks of a task list. The table is fixed: no script, option or label adds a class.
 *
 * The module holds names alone and imports no code, since the client loads it at its start through
 * `builtin_attributes.ts`.
 */

import type { SearchFunctionName } from "../search_syntax.js";
import type { ReminderEdge } from "./api.js";
import type { EventLabelName } from "./event_dates.js";

/** The parameters of a reminder, by the name that follows the prefix of a class. */
export const REMINDER_PARAMETERS = [
    "notifyBeforeStart", "notifyBeforeEnd", "priority", "snooze", "askForReschedule",
    "trackOngoingProgress", "description"
] as const;
export type ReminderParameter = typeof REMINDER_PARAMETERS[number];

/** The label of each date of an event. Every class has a start date and a rule. */
type DateLabels = Record<"startDate" | "recurrence", string>
    & Record<Exclude<EventLabelName, "startDate" | "recurrence">, string | null>;

interface ReminderClassDeclaration {
    /** The flag and shorthand label, the prefix of the parameters and of a definition. */
    name: string;
    dates: DateLabels;
    /** The label of the dates that the rule skips, one per date, or `null`. */
    exceptionLabel: string | null;
    /** Whether the start is a date of its series also where the rule does not match it. */
    countsStart: boolean;
    /** The label that keeps the identity of a series whose start moves, or `null`. */
    seriesLabel: string | null;
    /** Whether a `#calendar:<date>` label renames the labels of the dates. */
    hasCalendarNames: boolean;
    parameters: readonly ReminderParameter[];
    /** Old names of a parameter, read and never written. */
    aliases?: Partial<Record<ReminderParameter, readonly string[]>>;
    /** The function of the search that finds the notes of the class by date. */
    searchFunction: SearchFunctionName;
}

const DECLARATIONS = [
    {
        name: "reminder",
        dates: {
            startDate: "startDate", startTime: "startTime", endDate: "endDate", endTime: "endTime",
            recurrence: "recurrence"
        },
        exceptionLabel: "recurrenceException",
        countsStart: false,
        seriesLabel: null,
        hasCalendarNames: true,
        parameters: REMINDER_PARAMETERS,
        // Read until the release.
        aliases: { notifyBeforeStart: [ "notifyInAdvance" ] },
        searchFunction: "hasReminderFor"
    },
    {
        name: "due",
        dates: {
            startDate: "dueDate", startTime: "dueTime", endDate: null, endTime: null,
            recurrence: "taskRecurrence"
        },
        exceptionLabel: null,
        countsStart: true,
        seriesLabel: "taskSeries",
        hasCalendarNames: false,
        parameters: [
            "notifyBeforeStart", "priority", "snooze", "askForReschedule", "description"
        ],
        searchFunction: "isDueOn"
    }
] as const satisfies readonly ReminderClassDeclaration[];

export type ReminderClassName = typeof DECLARATIONS[number]["name"];

/** A declaration with the lookups that the readers use. */
export interface ReminderClass extends Omit<ReminderClassDeclaration, "name" | "aliases"> {
    name: ReminderClassName;
    /** Whether a caller that names no class means this one. */
    isDefault: boolean;
    /** The label of each parameter that the class has. */
    labels: Partial<Record<ReminderParameter, string>>;
    /** The old names of each parameter, without the prefix. */
    aliases: Partial<Record<ReminderParameter, readonly string[]>>;
    /**
     * The labels of the lead times of each edge, the name to write first. Empty for an edge about
     * which the class does not notify.
     */
    noticeLabels: Record<ReminderEdge, readonly string[]>;
    /** The labels that define a reminder of the class: the flag and the parameters. */
    grantLabels: readonly string[];
    /** The labels that the dates of a reminder are read from, `renameLabels` included. */
    dateLabels: readonly string[];
    /** The `calendar:` labels that give the labels of the dates another name. */
    renameLabels: readonly string[];
}

/** Every class, the default one first. */
export const REMINDER_CLASSES: readonly ReminderClass[] = DECLARATIONS.map(buildReminderClass);
/** The class that a caller means without naming one. */
export const DEFAULT_REMINDER_CLASS = REMINDER_CLASSES[0];

const CLASS_BY_NAME = new Map<string, ReminderClass>(
    REMINDER_CLASSES.map((reminderClass) => [ reminderClass.name, reminderClass ]));

export function getReminderClass(name: ReminderClassName): ReminderClass {
    /* v8 ignore next -- the map has every name of the type */
    return CLASS_BY_NAME.get(name) ?? DEFAULT_REMINDER_CLASS;
}

/** The class of a name from outside, which is also the name of its flag label, or `null`. */
export function findReminderClass(name: string): ReminderClass | null {
    return CLASS_BY_NAME.get(name) ?? null;
}

/** Whether a note has the flag label of any class. */
export function hasReminderFlag(hasLabel: (name: string) => boolean) {
    return REMINDER_CLASSES.some(({ name }) => hasLabel(name));
}

function buildReminderClass(
    declaration: ReminderClassDeclaration & { name: ReminderClassName }, index: number
): ReminderClass {
    const { name, dates, exceptionLabel, seriesLabel, hasCalendarNames, parameters } = declaration;
    const aliases = declaration.aliases ?? {};
    const namesOf = (parameter: ReminderParameter) => parameters.includes(parameter)
        ? [ parameter, ...aliases[parameter] ?? [] ].map((text) => `${name}:${text}`)
        : [];
    const renameLabels = hasCalendarNames
        ? Object.keys(dates).map((date) => `calendar:${date}`)
        : [];
    return {
        ...declaration,
        aliases,
        isDefault: index === 0,
        labels: Object.fromEntries(
            parameters.map((parameter) => [ parameter, `${name}:${parameter}` ])),
        noticeLabels: { start: namesOf("notifyBeforeStart"), end: namesOf("notifyBeforeEnd") },
        grantLabels: [ name, ...parameters.flatMap(namesOf) ],
        dateLabels: [ ...Object.values(dates), ...renameLabels, exceptionLabel, seriesLabel ]
            .filter((label) => label !== null),
        renameLabels
    };
}
