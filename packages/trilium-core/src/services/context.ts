import { EntityChange } from "@triliumnext/commons";

import { getPlatform } from "./platform.js";

export interface ExecutionContext {
    init<T>(fn: () => T): T;
    get<T = any>(key: string): T | undefined;
    set(key: string, value: any): void;
    reset(): void;
}

let ctx: ExecutionContext | null = null;

export function initContext(context: ExecutionContext) {
    if (ctx) throw new Error("Context already initialized");
    ctx = context;
}

export function getContext(): ExecutionContext {
    if (!ctx) throw new Error("Context not initialized");
    return ctx;
}

/** Returns a thunk that runs `callback` in a system scope and logs what it throws, for a timer or a desktop menu action. */
export function wrapAsSystem(callback: (...args: any[]) => any) {
    return () => {
        try {
            initAsSystem(callback);
        } catch (e: any) {
            console.log(`Error occurred: ${e.message}: ${e.stack}`);
        }
    };
}

export function init<T>(callback: () => T): T {
    return getContext().init(callback);
}

/**
 * Runs `callback` in a context of its own that names no client component. A request names the
 * component that sent it, and a client takes changes that name its own component for its own
 * saves. A change that a request leaves to run later, such as a rewrite of note content after a
 * download, runs here, so the editor that sent the request loads it.
 */
export function initWithoutComponent<T>(callback: () => T): T {
    return getContext().init(() => {
        getContext().set("componentId", undefined);
        return callback();
    });
}

export function get<T = any>(key: string): T | undefined {
    return getContext().get<T>(key);
}

export function set(key: string, value: unknown): void {
    getContext().set(key, value);
}

export function reset(): void {
    getContext().reset();
}

export function getHoistedNoteId() {
    return getContext().get("hoistedNoteId") || "root";
}

export function getComponentId() {
    return getContext().get("componentId");
}

export function getUserId(): string | undefined {
    return getContext().get<string>("userId");
}

/**
 * Runs `callback` in a new scope that acts for the instance itself rather than for a user: startup,
 * timers, a sync peer, the desktop app. Scopes it opens inherit that, and a `userId` copied from an
 * enclosing scope is dropped.
 */
export function initAsSystem<T>(callback: () => T): T {
    return getContext().init(() => {
        getContext().set("isSystem", true);
        getContext().set("userId", undefined);
        return callback();
    });
}

/** Runs `callback` in a new scope that acts for the user, as a request with their session does. */
export function initAsUser<T>(userId: string, callback: () => T): T {
    return getContext().init(() => {
        getContext().set("isSystem", false);
        getContext().set("userId", userId);
        return callback();
    });
}

/**
 * Runs the synchronous `callback` for the instance itself, without opening a scope: the entity
 * changes it writes stay in the current scope, which sends them to the clients. Use it for a side
 * effect of a user's write that reaches notes the user cannot see.
 */
export function runAsSystem<T>(callback: () => T): T {
    return runAs(true, undefined, callback);
}

/** Runs the synchronous `callback` for the user, on the same terms as {@link runAsSystem}. */
export function runAsUser<T>(userId: string, callback: () => T): T {
    return runAs(false, userId, callback);
}

function runAs<T>(isSystemActor: boolean, userId: string | undefined, callback: () => T): T {
    const context = getContext();
    const wasSystem = context.get("isSystem");
    const previousUserId = context.get("userId");
    context.set("isSystem", isSystemActor);
    context.set("userId", userId);
    try {
        return callback();
    } finally {
        context.set("isSystem", wasSystem);
        context.set("userId", previousUserId);
    }
}

/**
 * Remembers who the current scope acts for, and returns a function that runs a callback for them.
 * Work that a request leaves to a task of the instance uses it to read what the caller can see.
 */
export function captureActor() {
    const isSystemActor = isSystem();
    const userId = getUserId();
    return <T>(callback: () => T): T => getContext().init(() => {
        getContext().set("isSystem", isSystemActor);
        getContext().set("userId", userId);
        return callback();
    });
}

/**
 * Whether the scope acts for the instance itself, so that no user's access applies. A scope without
 * a user is not a system scope unless it was opened as one, except on standalone, which has no users.
 */
export function isSystem(): boolean {
    return getPlatform().isStandalone || !!getContext().get("isSystem");
}

export function isEntityEventsDisabled() {
    return !!getContext().get("disableEntityEvents");
}

export function disableEntityEvents() {
    getContext().set("disableEntityEvents", true);
}

export function enableEntityEvents() {
    getContext().set("disableEntityEvents", false);
}

export function setMigrationRunning(running: boolean) {
    getContext().set("migrationRunning", !!running);
}

export function isMigrationRunning() {
    return !!getContext().get("migrationRunning");
}

/**
 * While an import materializes its content tree, a `#newNotesOnTop` label inherited onto the import target
 * would otherwise make {@link getNewNotePosition} insert each created note *above* the previous one, silently
 * reversing the source order. Importers turn this on to keep imported content in its original order.
 *
 * It is turned on deliberately *after* an importer has created its own top-level root note, so that single
 * root note still honours `newNotesOnTop` and floats to the top of the target (the reason users set the
 * label) — only the content *underneath* it is order-preserved. The flag lives for the import's CLS context
 * only, so it never needs clearing (each import runs in its own context, like `disableEntityEvents`).
 */
export function setImportOrderPreserved(preserved: boolean) {
    getContext().set("importOrderPreserved", !!preserved);
}

export function isImportOrderPreserved() {
    return !!getContext().get("importOrderPreserved");
}

export function putEntityChange(entityChange: EntityChange) {
    if (getContext().get("ignoreEntityChangeIds")) {
        return;
    }

    const entityChangeIds = getContext().get("entityChangeIds") || [];

    // store only ID since the record can be modified (e.g., in erase)
    entityChangeIds.push(entityChange.id);

    getContext().set("entityChangeIds", entityChangeIds);
}

export function getAndClearEntityChangeIds() {
    const entityChangeIds = getContext().get("entityChangeIds") || [];

    getContext().set("entityChangeIds", []);

    return entityChangeIds;
}

/** Replaces the IDs of the entity changes that the context keeps for the clients. */
export function setEntityChangeIds(entityChangeIds: number[]) {
    getContext().set("entityChangeIds", entityChangeIds);
}

export function ignoreEntityChangeIds() {
    getContext().set("ignoreEntityChangeIds", true);
}
