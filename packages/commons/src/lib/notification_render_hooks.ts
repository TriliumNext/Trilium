/**
 * @module
 *
 * Render hooks: functions of a window that change how a surface shows a notification, and leave
 * the notification as it is stored. This module has the filter that selects the notifications of a
 * hook, the checks of what a hook returns, and `applyRenderHooks()`, which every surface uses. The
 * main process of the desktop application checks the answer of a window with the same functions.
 */
import {
    type CoreChannelTextScope, freezeNotification, isFromTrilium, type ShownNotification,
    toPublicNotification
} from "./notification_core_channels.js";
import {
    type FieldCheck, isIcon, isLineText, isProgress, isReservedName, isText, isToken
} from "./notification_rules.js";
import { isPlainObject } from "./utils.js";

/** What one surface shows of a notification, apart from its buttons. Nothing stores it. */
export interface NotificationRendition {
    title: string;
    description?: string;
    /** The classes of the icon, such as `bx bx-alarm`. */
    icon: string;
    /** From 0 to 1. A negative value shows an indeterminate bar. */
    progress?: number;
    progressLabel?: string;
    /** Classes that the card of the panel adds to the element of its title. */
    titleClass?: string;
    /** Classes that the card of the panel adds to the element of its description. */
    descriptionClass?: string;
}

/** The fields that a hook changes. `null` or an empty text removes one that is optional. */
export interface NotificationRenderPatch {
    title?: string;
    description?: string | null;
    icon?: string;
    progress?: number | null;
    progressLabel?: string | null;
    titleClass?: string;
    descriptionClass?: string;
}

/** Selects the notifications of a hook. A notification matches every field that is given. */
export interface NotificationRenderFilter {
    /** The whole tag of the notification. */
    tag?: string;
    /** The start of the tag, for tags that contain data. Not together with `tag`. */
    tagPrefix?: string;
    /** The name of the action handler that the notification gives. */
    handler?: string;
}

/**
 * Changes how the notifications that its filter selects show. The text keeps the context of the
 * stored one and adds information that can change, such as the time left.
 */
export interface NotificationRenderHook {
    /** A token. It names the hook in the log, and a registration replaces the hook of the name. */
    name: string;
    filter: NotificationRenderFilter;
    /** Set when the result goes out of date: only a surface that draws again runs the hook. */
    isLiveOnly?: boolean;
    /** Returns the fields to change, or nothing. It is pure, synchronous and fast. */
    render(context: NotificationRenderContext): NotificationRenderPatch | null | undefined;
}

export interface NotificationRenderContext {
    /** Frozen, and without the private text in the scope `public`. */
    readonly notification: Readonly<ShownNotification>;
    /** What the surface shows so far, changed by the hooks before this one. Frozen. */
    readonly rendition: Readonly<NotificationRendition>;
    readonly scope: CoreChannelTextScope;
    /** The time of the surface. A hook reads no clock of its own. */
    readonly nowMs: number;
}

/** The surface that shows a rendition. */
export interface NotificationRenderSurface {
    scope: CoreChannelTextScope;
    /** Whether the surface draws a notification again as time passes, as a card does. */
    isLive: boolean;
    nowMs: number;
}

/** `invalid`: the hook returned a promise, or a patch that fails a check. */
export type NotificationRenderFailure = "threw" | "invalid";

/** The distinct filters of a window, without those of the hooks that are live only, at most. */
export const MAX_RENDER_FILTERS = 50;
/** The size of a rendition as JSON, at most. The limit of a larger base is its own size. */
export const NOTIFICATION_RENDITION_MAX_BYTES = 8 * 1024;

/** The classes of the panel, by which its code finds the parts of a card. */
const PANEL_CLASS_PREFIX = "notification-";
/** What every surface shows. Only a card shows the classes. */
const SHOWN_FIELDS = [ "title", "description", "icon", "progress", "progressLabel" ] as const;
const CLASS_FIELDS: ReadonlySet<string> = new Set([ "titleClass", "descriptionClass" ]);
const REMOVABLE_FIELDS: ReadonlySet<string> =
    new Set([ "description", "progress", "progressLabel" ]);
const FILTER_FIELDS: ReadonlySet<string> = new Set([ "tag", "tagPrefix", "handler" ]);
/** The check of each field of a patch, as a raise checks it. */
const PATCH_CHECKS: ReadonlyMap<string, FieldCheck> =
    new Map<keyof NotificationRenderPatch, FieldCheck>([
        [ "title", (value) => value !== "" && isLineText(value) ],
        [ "description", isText ],
        [ "icon", isIcon ],
        [ "progress", isProgress ],
        [ "progressLabel", isLineText ],
        [ "titleClass", isClassList ],
        [ "descriptionClass", isClassList ]
    ]);

/**
 * What a surface shows of a notification: its base, changed by each hook that selects the
 * notification, in the order of the list. A hook that fails changes nothing.
 *
 * @param notification the hooks get it frozen, and without private text in the scope `public`.
 * @param onFailure called for each hook that failed, with the error of one that threw.
 * @returns the base itself when no hook applies.
 */
export function applyRenderHooks(
    hooks: readonly NotificationRenderHook[],
    notification: ShownNotification,
    base: NotificationRendition,
    { scope, isLive, nowMs }: NotificationRenderSurface,
    onFailure: (
        hook: NotificationRenderHook, kind: NotificationRenderFailure, error?: unknown
    ) => void
): NotificationRendition {
    const selected = hooks.filter(({ filter, isLiveOnly }) =>
        (isLive || !isLiveOnly) && matchesRenderFilter(notification, filter));
    if (selected.length === 0) {
        return base;
    }

    const shown = freezeNotification(
        scope === "public" ? toPublicNotification(notification) : notification);
    let rendition: NotificationRendition = Object.freeze({ ...base });
    for (const hook of selected) {
        try {
            const result: unknown = hook.render({ notification: shown, rendition, scope, nowMs });
            if (result === null || result === undefined) {
                continue;
            }
            // An unhandled rejection reaches the backend log with its message.
            if (isThenable(result)) {
                Promise.resolve(result).catch(() => {});
                onFailure(hook, "invalid");
                continue;
            }
            const next = applyRenderPatch(base, rendition, result);
            if (next) {
                rendition = next;
            } else {
                onFailure(hook, "invalid");
            }
        } catch (e) {
            onFailure(hook, "threw", e);
        }
    }
    return rendition;
}

/**
 * Applies a patch as a whole. The classes of a patch add up with those before it, and a value that
 * the rendition already has is not checked.
 *
 * @param base what the surface shows without a hook, against which the size is measured.
 * @param current what the surface shows so far.
 * @returns the next rendition, frozen, or `null` for a patch that fails a check.
 */
export function applyRenderPatch(
    base: NotificationRendition,
    current: NotificationRendition,
    patch: unknown
): NotificationRendition | null {
    if (!isPlainObject(patch)) {
        return null;
    }

    const fields: Record<string, unknown> = { ...current };
    for (const [ field, value ] of Object.entries(patch)) {
        if (value === undefined) {
            continue;
        }
        const check = PATCH_CHECKS.get(field);
        if (!check) {
            return null;
        }
        if (value === fields[field]) {
            continue;
        }
        if (value === null ? !REMOVABLE_FIELDS.has(field) : !check(value)) {
            return null;
        }
        if (value === null || value === "") {
            delete fields[field];
        } else {
            fields[field] = CLASS_FIELDS.has(field) ? mergeClasses(fields[field], value) : value;
        }
    }
    const next = fields as unknown as NotificationRendition;
    return isWithinLimit(next, base) ? Object.freeze(next) : null;
}

/**
 * The patch that makes the rendition of its base, with `null` for a field that a hook removed. It
 * has no classes, since only a card shows them.
 *
 * @returns `null` when nothing differs.
 */
export function getRenderPatch(
    base: NotificationRendition,
    rendition: NotificationRendition
): NotificationRenderPatch | null {
    const changed = SHOWN_FIELDS.filter((field) => base[field] !== rendition[field]);
    return changed.length === 0
        ? null
        : Object.fromEntries(changed.map((field) => [ field, rendition[field] ?? null ]));
}

/** Whether two renditions show the same, apart from their classes. */
export function isSameRendition(a: NotificationRendition, b: NotificationRendition) {
    return SHOWN_FIELDS.every((field) => a[field] === b[field]);
}

/** Whether a value is a hook that a window can register. */
export function checkRenderHook(hook: unknown): hook is NotificationRenderHook {
    return isPlainObject(hook) && isToken(hook.name) && checkRenderFilter(hook.filter)
        && typeof hook.render === "function";
}

/** Whether a value is a filter: at least one field, not both of the tag, and tokens only. */
export function checkRenderFilter(filter: unknown): filter is NotificationRenderFilter {
    if (!isPlainObject(filter)) {
        return false;
    }
    const given = Object.entries(filter).filter(([ , value ]) => value !== undefined);
    return given.length > 0 && (filter.tag === undefined || filter.tagPrefix === undefined)
        && given.every(([ field, value ]) => FILTER_FIELDS.has(field) && isToken(value));
}

/**
 * Whether a filter selects a notification. A reserved tag or handler that the filter matches counts
 * only for a notification of Trilium itself.
 */
export function matchesRenderFilter(
    notification: ShownNotification,
    { tag, tagPrefix, handler }: NotificationRenderFilter
) {
    const ownTag = notification.type === "transient" ? undefined : notification.tag;
    if ((tag !== undefined && ownTag !== tag)
        || (tagPrefix !== undefined && !ownTag?.startsWith(tagPrefix))
        || (handler !== undefined && notification.handler !== handler)) {
        return false;
    }

    const isTagRead = tag !== undefined || tagPrefix !== undefined;
    const isReserved = isReservedName(handler) || (isTagRead && isReservedName(ownTag));
    return !isReserved || isFromTrilium(notification);
}

/** The distinct filters of the hooks, without those of the hooks that are live only. */
export function getRenderFilters(
    hooks: readonly NotificationRenderHook[]
): NotificationRenderFilter[] {
    const filters = new Map<string, NotificationRenderFilter>();
    for (const { filter, isLiveOnly } of hooks) {
        if (!isLiveOnly) {
            filters.set(JSON.stringify([ filter.tag, filter.tagPrefix, filter.handler ]), filter);
        }
    }
    return [ ...filters.values() ];
}

/** Whether a rendition takes at most 8 KiB, or no more than a base that is larger. */
function isWithinLimit(rendition: NotificationRendition, base: NotificationRendition) {
    const size = measureRendition(rendition);
    return size <= NOTIFICATION_RENDITION_MAX_BYTES || size <= measureRendition(base);
}

/** The size of what every surface shows, as JSON in UTF-8. */
function measureRendition(
    { title, description, icon, progress, progressLabel }: NotificationRendition
) {
    const written = JSON.stringify({ title, description, icon, progress, progressLabel });
    return new TextEncoder().encode(written).byteLength;
}

function isClassList(value: unknown) {
    return isIcon(value)
        && !value.split(" ").some((name) => name.startsWith(PANEL_CLASS_PREFIX));
}

function mergeClasses(current: unknown, added: unknown) {
    return [ ...new Set(`${current ?? ""} ${added}`.split(" ").filter(Boolean)) ].join(" ");
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return typeof (value as { then?: unknown }).then === "function";
}
