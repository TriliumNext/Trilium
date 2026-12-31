import { afterEach, describe, expect, it, vi } from "vitest";

import { NOTIFICATION_RENDER_FIXTURES } from "./notification_render_fixtures.js";
import {
    applyRenderHooks, applyRenderPatch, checkRenderFilter, checkRenderHook, getRenderFilters,
    getRenderPatch, isSameRendition, matchesRenderFilter, NOTIFICATION_RENDITION_MAX_BYTES,
    type NotificationRenderContext, type NotificationRenderFailure, type NotificationRenderHook,
    type NotificationRenderPatch, type NotificationRenderSurface, type NotificationRendition
} from "./notification_render_hooks.js";
import type { TransientNotification, TriliumNotification } from "./notifications.js";

const RAISED_AT = "2026-12-24 10:00:00.000Z";
const BASE: NotificationRendition = {
    title: "Pay the invoice", description: "Due on Friday", icon: "bx bx-alarm",
    progress: 0.2, progressLabel: "Step 1"
};
const SURFACE: NotificationRenderSurface = { scope: "session", isLive: true, nowMs: 1000 };

function stored(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    return {
        notificationId: "specHash0000000000001", id: "spec", raisedAt: RAISED_AT,
        updatedAt: RAISED_AT, revision: "r1", category: "general", type: "standard",
        attentionLevel: "medium", state: "pending", producer: "client", title: "Pay the invoice",
        handler: "spec:handler", ...overrides
    };
}

function transient(overrides: Partial<TransientNotification> = {}): TransientNotification {
    return {
        id: "spec-transient", type: "transient", producer: "client", createdAt: RAISED_AT,
        title: "Importing", ...overrides
    };
}

/** A hook of the notifications of `stored()` that returns `result`, or calls it as `render()`. */
function hookOf(
    name: string,
    result: unknown,
    overrides: Partial<NotificationRenderHook> = {}
): NotificationRenderHook {
    const render = typeof result === "function" ? result : () => result;
    return {
        name, filter: { handler: "spec:handler" },
        render: render as NotificationRenderHook["render"], ...overrides
    };
}

/** Applies the hooks, and gives the rendition with the failures. */
function apply(
    hooks: NotificationRenderHook[],
    surface: Partial<NotificationRenderSurface> = {},
    notification: TriliumNotification = stored(),
    base = BASE
) {
    const failures: [ string, NotificationRenderFailure, unknown ][] = [];
    const rendition = applyRenderHooks(hooks, notification, base, { ...SURFACE, ...surface },
        (hook, kind, error) => failures.push([ hook.name, kind, error ]));
    return { rendition, failures };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("checkRenderFilter and checkRenderHook", () => {
    it("take a filter with one tag field at most, whose values are tokens", () => {
        for (const filter of [
            { tag: "build" }, { tagPrefix: "trilium:reminders:" }, { handler: "spec:handler" },
            { tag: "build", handler: "spec:handler" },
            { tag: undefined, tagPrefix: "build:", handler: "spec:handler" }
        ]) {
            expect(checkRenderFilter(filter), JSON.stringify(filter)).toBe(true);
        }
        for (const filter of [
            {}, { tag: undefined }, { tag: "build", tagPrefix: "build" }, { tag: "" },
            { tag: "a b" }, { tagPrefix: "" }, { tagPrefix: 5 }, { handler: "a/b" },
            { handler: null }, { handler: "spec:handler", tagprefix: "build" }, null, undefined,
            "build", [ "build" ]
        ]) {
            expect(checkRenderFilter(filter), JSON.stringify(filter)).toBe(false);
        }
    });

    it("take a hook with a token as its name, a filter and a function", () => {
        const hook = hookOf("spec:hook", null);
        expect(checkRenderHook(hook)).toBe(true);
        expect(checkRenderHook({ ...hook, isLiveOnly: true })).toBe(true);
        for (const broken of [
            { ...hook, name: "" }, { ...hook, name: "a b" }, { ...hook, name: undefined },
            { ...hook, filter: {} }, { ...hook, filter: undefined },
            { ...hook, render: undefined }, { ...hook, render: "text" }, null, undefined, "hook"
        ]) {
            expect(checkRenderHook(broken)).toBe(false);
        }
    });
});

describe("matchesRenderFilter", () => {
    it("matches every field that the filter gives", () => {
        const tagged = stored({ tag: "build:42" });
        expect(matchesRenderFilter(tagged, { tag: "build:42" })).toBe(true);
        expect(matchesRenderFilter(tagged, { tag: "build" })).toBe(false);
        expect(matchesRenderFilter(tagged, { tagPrefix: "build:" })).toBe(true);
        expect(matchesRenderFilter(tagged, { tagPrefix: "deploy:" })).toBe(false);
        expect(matchesRenderFilter(tagged, { tagPrefix: "42" })).toBe(false);
        expect(matchesRenderFilter(tagged, { handler: "spec:handler" })).toBe(true);
        expect(matchesRenderFilter(tagged, { handler: "spec" })).toBe(false);
        expect(matchesRenderFilter(tagged, { tag: "build:42", handler: "spec:handler" }))
            .toBe(true);
        expect(matchesRenderFilter(tagged, { tag: "build:42", handler: "other" })).toBe(false);
        expect(matchesRenderFilter(tagged, { tagPrefix: "x", handler: "spec:handler" }))
            .toBe(false);
        expect(matchesRenderFilter(stored(), { tagPrefix: "build:" })).toBe(false);
    });

    it("selects a transient notification by its handler alone", () => {
        const running = transient({ handler: "spec:handler" });
        expect(matchesRenderFilter(running, { handler: "spec:handler" })).toBe(true);
        const mislabeled = { ...running, tag: "build" };
        expect(matchesRenderFilter(mislabeled, { tag: "build" })).toBe(false);
        expect(matchesRenderFilter(mislabeled, { tagPrefix: "build" })).toBe(false);
    });

    it("takes a reserved handler or tag from Trilium itself only", () => {
        const own = stored({
            id: "trilium:reminders:a", producer: "trilium:reminders", handler: "trilium:reminders",
            tag: "trilium:reminders:a:2026-12-24"
        });
        const filters = [
            { handler: "trilium:reminders" }, { tag: "trilium:reminders:a:2026-12-24" },
            { tagPrefix: "trilium:reminders:" }, { tagPrefix: "tri" }
        ];
        for (const filter of filters) {
            expect(matchesRenderFilter(own, filter), JSON.stringify(filter)).toBe(true);
            for (const foreign of [ { producer: "script:abcd" }, { id: "a" } ]) {
                expect(matchesRenderFilter({ ...own, ...foreign }, filter),
                    JSON.stringify([ filter, foreign ])).toBe(false);
            }
        }
        // A reserved field that the filter does not read has no say.
        const mixed = { ...own, producer: "script:abcd", handler: "spec:handler" };
        expect(matchesRenderFilter(mixed, { handler: "spec:handler" })).toBe(true);
        const plainTag = { ...own, producer: "script:abcd", tag: "build" };
        expect(matchesRenderFilter(plainTag, { tag: "build" })).toBe(true);
    });
});

describe("getRenderFilters", () => {
    it("gives each filter once, without those of the hooks that are live only", () => {
        const [ byHandler, byTag, byPrefix ] =
            [ { handler: "a" }, { tag: "a" }, { tagPrefix: "a" } ];
        expect(getRenderFilters([
            hookOf("one", null, { filter: byHandler }),
            hookOf("two", null, { filter: { ...byHandler } }),
            hookOf("three", null, { filter: byTag }), hookOf("four", null, { filter: byPrefix }),
            hookOf("live", null, { filter: { tag: "live" }, isLiveOnly: true })
        ])).toEqual([ byHandler, byTag, byPrefix ]);
        expect(getRenderFilters([])).toEqual([]);
    });
});

describe("applyRenderPatch", () => {
    it("applies the fields that pass the checks of a raise, and leaves the others", () => {
        for (const patch of [
            { title: "Paid" }, { description: "One\ntwo" }, { icon: "bx bx-check" },
            { progress: 1 }, { progress: -1 }, { progress: 0 }, { progressLabel: "Step 2" },
            { titleClass: "is-late" }, { descriptionClass: "is-late is_far" }, {},
            { title: "Paid", icon: "bx bx-check", progress: 0.5 }
        ] satisfies NotificationRenderPatch[]) {
            const next = applyRenderPatch(BASE, BASE, patch);
            expect(next, JSON.stringify(patch)).toEqual({ ...BASE, ...patch });
            expect(Object.isFrozen(next)).toBe(true);
        }
        expect(applyRenderPatch(BASE, BASE, { title: undefined, actions: undefined }))
            .toEqual(BASE);
    });

    it("refuses the whole patch for one field that fails, and for one that it does not know",
        () => {
            const tooLong = "a".repeat(101);
            for (const patch of [
                { title: "" }, { title: "a\nb" }, { title: null }, { title: 5 },
                { description: "a\tb" }, { description: 5 }, { icon: "" }, { icon: null },
                { icon: "bx\"" }, { progress: 1.5 }, { progress: NaN }, { progress: "0.5" },
                { progressLabel: "a\nb" }, { progressLabel: 5 }, { titleClass: "" },
                { titleClass: "a\"" }, { titleClass: null }, { descriptionClass: tooLong },
                { titleClass: "notification-card-confirmation" },
                { descriptionClass: "is-late notification-card" }, { actions: [] },
                { state: "read" }, { type: "persistent" }, { toString: "text" },
                { constructor: Object }, { title: "Paid", icon: "" }, null, undefined, "Paid", 5,
                [ { title: "Paid" } ]
            ]) {
                expect(applyRenderPatch(BASE, BASE, patch), JSON.stringify(patch)).toBeNull();
            }
        });

    it("removes the description, the progress or the label for null or an empty text", () => {
        const { description: _description, ...undescribed } = BASE;
        const { progress: _progress, ...unmeasured } = BASE;
        const { progressLabel: _label, ...unlabeled } = BASE;
        for (const [ patch, rendition ] of [
            [ { description: null }, undescribed ], [ { description: "" }, undescribed ],
            [ { progress: null }, unmeasured ], [ { progressLabel: null }, unlabeled ],
            [ { progressLabel: "" }, unlabeled ]
        ] as const) {
            expect(applyRenderPatch(BASE, BASE, patch)).toStrictEqual(rendition);
        }
        expect(applyRenderPatch(BASE, BASE, { progress: "" })).toBeNull();
    });

    it("takes back a value that a raise would refuse", () => {
        const odd: NotificationRendition = {
            title: "Line\nbreak", icon: "é", description: "a\tb"
        };
        expect(applyRenderPatch(odd, odd, { ...odd, progress: 0.5 }))
            .toEqual({ ...odd, progress: 0.5 });
        expect(applyRenderPatch(odd, BASE, odd)).toBeNull();
    });

    it("adds the classes of a patch to those before it, without repeats", () => {
        const marked = applyRenderPatch(BASE, BASE, { titleClass: "is-late is-far" });
        if (!marked) {
            throw new Error("The classes were refused");
        }
        expect(applyRenderPatch(BASE, marked, { titleClass: "is-far  is-new" })?.titleClass)
            .toBe("is-late is-far is-new");
        expect(applyRenderPatch(BASE, marked, { title: "Paid" })?.titleClass)
            .toBe("is-late is-far");
        expect(applyRenderPatch(BASE, marked, { descriptionClass: "is-far" }))
            .toMatchObject({ titleClass: "is-late is-far", descriptionClass: "is-far" });
    });

    it("measures the rendition in UTF-8 against 8 KiB, or against a base that is larger", () => {
        const small: NotificationRendition = { title: "T", icon: "i" };
        const room = NOTIFICATION_RENDITION_MAX_BYTES
            - JSON.stringify({ ...small, description: "" }).length;
        const fill = (letters: string) => applyRenderPatch(small, small, { description: letters });
        expect(fill("d".repeat(room))).not.toBeNull();
        expect(fill("d".repeat(room + 1))).toBeNull();
        expect(fill("é".repeat(room / 2 + 1))).toBeNull();

        const large: NotificationRendition = { ...small, description: "d".repeat(room + 50) };
        const shortened = applyRenderPatch(large, large, { description: "d".repeat(room + 10) });
        if (!shortened) {
            throw new Error("The shorter description was refused");
        }
        const describe = (count: number, base = large) =>
            applyRenderPatch(base, shortened, { description: "e".repeat(count) });
        expect(describe(room + 50)).not.toBeNull();
        expect(describe(room + 51)).toBeNull();

        // The classes count on neither side.
        expect(applyRenderPatch(large, large, { titleClass: "a".repeat(100) })).not.toBeNull();
        expect(describe(room + 51, { ...large, titleClass: "a".repeat(100) })).toBeNull();
    });
});

describe("isSameRendition", () => {
    it("compares what every surface shows, and takes an undefined field as absent", () => {
        const { progress: _progress, ...unmeasured } = BASE;
        expect(isSameRendition(BASE, { ...BASE, titleClass: "is-late" })).toBe(true);
        expect(isSameRendition(unmeasured, { ...BASE, progress: undefined })).toBe(true);
        for (const changed of [
            { title: "Paid" }, { description: undefined }, { icon: "bx bx-check" },
            { progress: 0.3 }, { progressLabel: "Step 2" }
        ]) {
            expect(isSameRendition(BASE, { ...BASE, ...changed }), JSON.stringify(changed))
                .toBe(false);
        }
    });
});

describe("applyRenderHooks", () => {
    it("runs the hooks in their order, each on the result of the one before", () => {
        const contexts: NotificationRenderContext[] = [];
        const add = (text: string) => (context: NotificationRenderContext) => {
            contexts.push(context);
            return { title: `${context.rendition.title}, ${text}` };
        };
        const { rendition, failures } = apply(
            [ hookOf("one", add("today")), hookOf("two", add("urgent")) ], { nowMs: 5000 });
        expect(rendition).toEqual({ ...BASE, title: "Pay the invoice, today, urgent" });
        expect(failures).toEqual([]);
        expect(contexts).toEqual([
            { notification: stored(), rendition: BASE, scope: "session", nowMs: 5000 },
            {
                notification: stored(), rendition: { ...BASE, title: "Pay the invoice, today" },
                scope: "session", nowMs: 5000
            }
        ]);
    });

    it("measures each patch against the base, not against the hook before", () => {
        const large = { ...BASE, description: "d".repeat(9000) };
        const { rendition, failures } = apply([
            hookOf("shorten", { description: "Short" }),
            hookOf("restore", { description: "e".repeat(9000) }),
            hookOf("grow", { description: "f".repeat(9001) })
        ], {}, stored(), large);
        expect(rendition.description).toBe("e".repeat(9000));
        expect(failures).toEqual([ [ "grow", "invalid", undefined ] ]);
    });

    it("gives the base itself when no hook applies", () => {
        const render = vi.fn(() => ({ title: "Paid" }));
        const other = hookOf("other", render, { filter: { handler: "other" } });
        const live = hookOf("live", render, { isLiveOnly: true });
        expect(apply([ other, live ], { isLive: false }).rendition).toBe(BASE);
        expect(apply([]).rendition).toBe(BASE);
        expect(render).not.toHaveBeenCalled();
        expect(apply([ other, live ]).rendition.title).toBe("Paid");
        expect(render).toHaveBeenCalledOnce();
    });

    it("skips a hook that throws or whose patch is refused, and runs the others", () => {
        const error = new Error("broken");
        const { rendition, failures } = apply([
            hookOf("first", { title: "Paid" }),
            hookOf("thrower", () => {
                throw error;
            }),
            hookOf("unknown", { title: "Lost", actions: [] }),
            hookOf("quiet", null), hookOf("silent", undefined), hookOf("empty", {}),
            hookOf("text", "Lost"),
            hookOf("last", ({ rendition: shown }: NotificationRenderContext) =>
                ({ description: `${shown.title} today` }))
        ]);
        expect(rendition).toEqual({ ...BASE, title: "Paid", description: "Paid today" });
        expect(failures).toEqual([
            [ "thrower", "threw", error ], [ "unknown", "invalid", undefined ],
            [ "text", "invalid", undefined ]
        ]);
    });

    it("gives the hooks objects that they cannot change", () => {
        const notification = stored({ actions: [ { id: "pay", caption: "Pay" } ] });
        const base = { ...BASE };
        const { rendition, failures } = apply([
            hookOf("title", (context: { notification: TriliumNotification }) => {
                context.notification.title = "Changed";
            }),
            hookOf("caption", (context: { notification: TriliumNotification }) => {
                for (const action of context.notification.actions ?? []) {
                    action.caption = "Changed";
                }
            }),
            hookOf("rendition", (context: { rendition: NotificationRendition }) => {
                context.rendition.title = "Changed";
            })
        ], {}, notification, base);
        expect(failures.map(([ name, kind ]) => [ name, kind ]))
            .toEqual([ [ "title", "threw" ], [ "caption", "threw" ], [ "rendition", "threw" ] ]);
        expect(rendition).toEqual(BASE);
        expect(notification.actions).toEqual([ { id: "pay", caption: "Pay" } ]);
    });

    it("gives no private text to a hook in the public scope, whatever the caller passes", () => {
        const secrets = [ "private title", "private description" ];
        const notification = stored({
            sensitive: true, protectedTitle: secrets[0], protectedDescription: secrets[1]
        });
        const contexts: NotificationRenderContext[] = [];
        const copy = hookOf("copy", (context: NotificationRenderContext) => {
            contexts.push(context);
            const { protectedTitle, protectedDescription } = context.notification;
            return { title: protectedTitle, description: protectedDescription };
        });
        const inPublic = apply([ copy ], { scope: "public" }, notification);
        for (const secret of secrets) {
            expect(JSON.stringify([ inPublic, contexts ])).not.toContain(secret);
        }
        expect(inPublic.rendition).toEqual(BASE);
        expect(apply([ copy ], { scope: "session" }, notification).rendition)
            .toMatchObject({ title: secrets[0], description: secrets[1] });
        expect(contexts[1].notification).toBe(notification);
    });

    it("refuses a promise, and lets nothing of its rejection out", async () => {
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        try {
            const { rendition, failures } = apply([
                hookOf("rejecting", async () => {
                    throw new Error("private title");
                }),
                hookOf("resolving", async () => ({ title: "Lost" })),
                hookOf("last", { title: "Paid" })
            ]);
            expect(rendition.title).toBe("Paid");
            expect(failures).toEqual([
                [ "rejecting", "invalid", undefined ], [ "resolving", "invalid", undefined ]
            ]);
            await new Promise((resolve) => setTimeout(resolve, 5));
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off("unhandledRejection", unhandled);
        }
    });
});

describe("the exchange with a window", () => {
    it.each(NOTIFICATION_RENDER_FIXTURES)("shows the same on both sides: $name", (fixture) => {
        const { base, patches, answer, rendition } = fixture;
        const hooks = patches.map((patch, index) => hookOf(`hook-${index}`, patch));
        const inWindow = apply(hooks, { isLive: false }, stored(), base);
        expect(inWindow.failures.map(([ name, kind ]) => [ name, kind ]))
            .toEqual(fixture.isLastRefused ? [ [ `hook-${patches.length - 1}`, "invalid" ] ] : []);
        const sent = structuredClone(getRenderPatch(base, inWindow.rendition));
        expect(sent).toStrictEqual(answer);

        const inMain = sent === null ? base : applyRenderPatch(base, base, sent);
        expect(inMain).toStrictEqual(rendition);
        const { titleClass: _title, descriptionClass: _description, ...shown } = inWindow.rendition;
        expect(shown).toStrictEqual(rendition);
    });
});
