import type { EntityChange } from "@triliumnext/commons";
import { describe, expect, it, vi } from "vitest";

import {
    captureActor,
    disableEntityEvents,
    enableEntityEvents,
    get,
    getAndClearEntityChangeIds,
    getComponentId,
    getContext,
    getHoistedNoteId,
    getUserId,
    ignoreEntityChangeIds,
    init,
    initAsSystem,
    initWithoutComponent,
    isEntityEventsDisabled,
    isMigrationRunning,
    isSystem,
    putEntityChange,
    runAsSystem,
    set,
    setMigrationRunning,
    wrapAsSystem
} from "./context.js";
import { getPlatform } from "./platform.js";

/**
 * The real `ExecutionContext` is installed by `initializeCore` (run once in the
 * server spec `setup.ts`). Sibling `init()` scopes are isolated from one another
 * on both runtimes, which keeps these tests independent without needing
 * `becca.reset()` or DB access. Nesting is where the two implementations differ,
 * so it is covered per runtime in `apps/server/src/cls_provider.spec.ts` and
 * `apps/standalone/src/lightweight/cls_provider.spec.ts`, not here.
 */

function makeEntityChange(id: string): EntityChange {
    return {
        id,
        entityName: "notes",
        entityId: "spec",
        hash: "h",
        isErased: false,
        utcDateChanged: "2026-01-01 00:00:00Z",
        isSynced: true
    } as unknown as EntityChange;
}

describe("context", () => {
    describe("getContext / init / get / set", () => {
        it("exposes the initialized context and round-trips values within an init scope", () => {
            const ctx = getContext();
            expect(typeof ctx.init).toBe("function");

            const returned = init(() => {
                set("specKey", 42);
                return get<number>("specKey");
            });

            // init returns whatever the callback returns.
            expect(returned).toBe(42);
        });

        it("runs a scope without the component of the request around it, which keeps it", () => {
            const [ inside, after, hoisted ] = init(() => {
                set("componentId", "editor");
                set("hoistedNoteId", "hoisted");
                const scoped = initWithoutComponent(() => [ getComponentId(), getHoistedNoteId() ]);
                return [ scoped[0], getComponentId(), scoped[1] ];
            });

            expect(inside).toBeUndefined();
            expect(after).toBe("editor");
            expect(hoisted).toBe("hoisted");
        });

        it("isolates state between separate init scopes", () => {
            init(() => set("isolationKey", "first"));

            const seen = init(() => get<string>("isolationKey"));

            // Sibling scopes start independent, so the value set in
            // the previous scope must not leak into this one.
            expect(seen).toBeUndefined();
        });
    });

    describe("getHoistedNoteId", () => {
        it("defaults to 'root' and reflects an explicitly set value", () => {
            init(() => {
                expect(getHoistedNoteId()).toBe("root");
                set("hoistedNoteId", "noteABC");
                expect(getHoistedNoteId()).toBe("noteABC");
            });
        });
    });

    describe("getComponentId", () => {
        it("returns undefined by default and the stored component id once set", () => {
            init(() => {
                expect(getComponentId()).toBeUndefined();
                set("componentId", "comp-1");
                expect(getComponentId()).toBe("comp-1");
            });
        });
    });

    describe("entity event toggles", () => {
        it("are enabled by default and reflect disable/enable calls", () => {
            init(() => {
                expect(isEntityEventsDisabled()).toBe(false);

                disableEntityEvents();
                expect(isEntityEventsDisabled()).toBe(true);

                enableEntityEvents();
                expect(isEntityEventsDisabled()).toBe(false);
            });
        });
    });

    describe("migration flag", () => {
        it("is off by default and tracks setMigrationRunning, coercing to a boolean", () => {
            init(() => {
                expect(isMigrationRunning()).toBe(false);

                setMigrationRunning(true);
                expect(isMigrationRunning()).toBe(true);

                setMigrationRunning(false);
                expect(isMigrationRunning()).toBe(false);
            });
        });
    });

    describe("entity change tracking", () => {
        it("accumulates entity change ids and clears them on getAndClear", () => {
            init(() => {
                // No changes recorded yet -> empty list.
                expect(getAndClearEntityChangeIds()).toEqual([]);

                putEntityChange(makeEntityChange("ec-1"));
                putEntityChange(makeEntityChange("ec-2"));

                const ids = getAndClearEntityChangeIds();
                expect(ids).toEqual(["ec-1", "ec-2"]);

                // The list is cleared, so a second call returns nothing.
                expect(getAndClearEntityChangeIds()).toEqual([]);
            });
        });

        it("drops new entity changes once ignoreEntityChangeIds is set", () => {
            init(() => {
                putEntityChange(makeEntityChange("kept-1"));

                ignoreEntityChangeIds();

                // These must be ignored entirely.
                putEntityChange(makeEntityChange("ignored-1"));
                putEntityChange(makeEntityChange("ignored-2"));

                expect(getAndClearEntityChangeIds()).toEqual(["kept-1"]);
            });
        });
    });

    describe("system scopes", () => {
        it("acts for the instance in a system scope and in the scopes it opens, and for nobody in a plain one", () => {
            // Standalone has no users, so every scope there acts for the instance.
            const inPlainScope = getPlatform().isStandalone;
            expect(init(() => isSystem())).toBe(inPlainScope);

            init(() => {
                set("userId", "systemSpecMember");
                expect(isSystem()).toBe(inPlainScope);

                const returned = initAsSystem(() => {
                    expect(isSystem()).toBe(true);
                    expect(getUserId()).toBeUndefined();
                    expect(init(() => isSystem())).toBe(true);
                    return "system-result";
                });

                expect(returned).toBe("system-result");
                expect(isSystem()).toBe(inPlainScope);
                expect(getUserId()).toBe("systemSpecMember");
            });
        });
    });

    describe("wrapAsSystem", () => {
        it("returns a thunk that runs the callback inside a system scope", () => {
            const callback = vi.fn(() => {
                set("wrappedKey", "wrapped-value");
                return isSystem();
            });

            const thunk = wrapAsSystem(callback);
            expect(callback).not.toHaveBeenCalled();

            thunk();
            expect(callback).toHaveBeenCalledTimes(1);
            expect(callback).toHaveReturnedWith(true);
        });

        it("swallows errors thrown by the callback instead of propagating them", () => {
            const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

            const thunk = wrapAsSystem(() => {
                throw new Error("boom");
            });

            // wrapAsSystem catches the error internally; the thunk must not throw.
            expect(() => thunk()).not.toThrow();
            expect(logSpy).toHaveBeenCalledTimes(1);
            expect(logSpy.mock.calls[0][0]).toContain("boom");

            logSpy.mockRestore();
        });
    });
});

/** Standalone has no users, so every scope there acts for the instance. */
const isBrowserRuntime = typeof self !== "undefined";

describe.skipIf(isBrowserRuntime)("acting for someone else", () => {
    it("runs a side effect as the instance in the same scope, and then acts for the user again", () => {
        init(() => {
            set("userId", "alice");
            const inside = runAsSystem(() => {
                putEntityChange(makeEntityChange("fromSystem"));
                return [ isSystem(), getUserId() ];
            });
            expect(inside).toEqual([ true, undefined ]);
            expect([ isSystem(), getUserId() ]).toEqual([ false, "alice" ]);
            expect(getAndClearEntityChangeIds()).toEqual([ "fromSystem" ]);

            expect(() => runAsSystem(() => { throw new Error("boom"); })).toThrow("boom");
            expect([ isSystem(), getUserId() ]).toEqual([ false, "alice" ]);
        });
    });

    it("captures a user or the instance for a later scope", () => {
        const actor = () => [ isSystem(), getUserId() ];
        const runAsAlice = init(() => {
            set("userId", "alice");
            return captureActor();
        });
        const runAsInstance = initAsSystem(() => captureActor());

        initAsSystem(() => {
            expect(runAsAlice(actor)).toEqual([ false, "alice" ]);
            expect(actor()).toEqual([ true, undefined ]);
        });
        init(() => {
            set("userId", "bob");
            expect(runAsInstance(actor)).toEqual([ true, undefined ]);
        });
    });
});

describe("context registration", () => {
    it("refuses to be read before it is initialized, or initialized twice", async () => {
        vi.resetModules();
        const fresh = await import("./context.js");
        const context = getContext();

        expect(() => fresh.getContext()).toThrow("Context not initialized");
        fresh.initContext(context);
        expect(fresh.getContext()).toBe(context);
        expect(() => fresh.initContext(context)).toThrow("Context already initialized");
    });
});
