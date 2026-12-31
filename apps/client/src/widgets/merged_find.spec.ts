import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { scrollRectIntoView } from "../services/highlight_matches";
import MergedFind, { type FindTarget, type HostFindTarget } from "./merged_find";
import {
    registerEmbedFindTarget, revealContentEmbed
} from "./type_widgets/text/content_embed_tools";
import { mountInTurn } from "./type_widgets/text/mount_turns";

vi.mock("../services/highlight_matches", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../services/highlight_matches")>()),
    scrollRectIntoView: vi.fn()
}));
vi.mock("./type_widgets/text/content_embed_tools", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./type_widgets/text/content_embed_tools")>()),
    revealContentEmbed: vi.fn()
}));

const OPTIONS = { matchCase: false, wholeWord: false };

let log: string[];
let cleanups: (() => void)[];

beforeEach(() => {
    log = [];
    cleanups = [];
    vi.mocked(revealContentEmbed).mockImplementation((embed, isRevealed) => {
        log.push(`${embed.id}.box(${isRevealed})`);
    });
});

afterEach(() => {
    for (const cleanup of cleanups) cleanup();
    document.body.replaceChildren();
    vi.clearAllMocks();
});

describe("MergedFind", () => {
    it("searches the host and the embeds that have a target as one document", async () => {
        const { find, host, targets } = setUp();

        expect(await find.find("needle", OPTIONS)).toBe(8);
        expect(host.find).toHaveBeenCalledWith("needle", OPTIONS, undefined);
        expect(targets.a.find).toHaveBeenCalledWith("needle", OPTIONS, undefined);

        const order: string[] = [];
        for (let index = 0; index < 8; index++) {
            log = [];
            find.highlight(index);
            order.push(log.find((entry) => !entry.includes("null") && entry.includes(".highlight"))
                ?? "");
        }
        expect(order).toEqual([
            "host.highlight(0)", "host.highlight(1)", "a.highlight(0)", "a.highlight(1)",
            "c.highlight(0)", "host.highlight(2)", "host.highlight(3)", "host.highlight(4)"
        ]);
    });

    it("clears the match it leaves before revealing and highlighting the next", async () => {
        const { find } = setUp();
        await find.find("needle", OPTIONS);

        find.highlight(1);
        log = [];
        find.highlight(2);
        expect(log).toEqual([
            "host.highlight(null)", "host.revealEmbed(a)", "a.box(true)", "a.highlight(0)"
        ]);

        log = [];
        find.highlight(4);
        expect(log).toEqual([
            "a.highlight(null)", "host.revealEmbed(c)", "c.box(true)", "c.highlight(0)",
            "a.box(false)"
        ]);

        log = [];
        find.highlight(5);
        expect(log).toEqual([
            "c.highlight(null)", "host.highlight(2)", "c.box(false)", "host.revealEmbed(null)"
        ]);

        log = [];
        find.highlight(null);
        expect(log).toEqual([ "host.highlight(null)" ]);
    });

    it("starts at the selection of the host, else at the first match below the top", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);

        host.getSelectedMatch = () => 3;
        expect(find.getStartMatch(100)).toBe(6);

        host.getSelectedMatch = () => null;
        host.firstBelow = 2;
        targets.a.firstBelow = 1;
        expect(find.getStartMatch(100)).toBe(3);
        expect(targets.a.getFirstMatchBelow).toHaveBeenCalledWith(100);

        host.firstBelow = null;
        targets.a.firstBelow = null;
        expect(find.getStartMatch(100)).toBe(0);
    });

    it("replaces matches only where the content can change", async () => {
        const { find, host, targets } = setUp({ isAReadOnly: true });
        await find.find("needle", OPTIONS);

        expect(find.canReplace(2)).toBe(false);
        expect(await find.replace(2, "pin")).toBe(8);
        expect(targets.a.replace).not.toHaveBeenCalled();

        expect(find.canReplace(5)).toBe(true);
        expect(await find.replace(5, "pin")).toBe(7);
        expect(host.replace).toHaveBeenCalledWith(2, "pin", undefined);

        expect(await find.replaceAll("pin")).toBe(2);
        expect(host.replaceAll).toHaveBeenCalledWith("pin", undefined);
        expect(targets.c.replaceAll).toHaveBeenCalledWith("pin", undefined);
        find.highlight(1);
        expect(log.at(-1)).toBe("a.highlight(1)");
    });

    it("closes every target, the one of the current match on that match", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);
        find.highlight(3);
        const select = vi.fn();
        targets.a.close.mockReturnValue(select);

        expect(find.close(3)).toBe(select);
        expect(select).not.toHaveBeenCalled();
        expect(targets.a.close).toHaveBeenCalledWith(1);
        expect(targets.c.close).toHaveBeenCalledWith(null);
        expect(host.close).toHaveBeenCalledWith(null);
        expect(log).toContain("a.box(false)");
        expect(find.canReplace(0)).toBe(false);
    });

    it("watches the content of its host, where the host can change", () => {
        const { find, host } = setUp();
        expect(() => find.watchContent(vi.fn())()).not.toThrow();

        const stop = vi.fn();
        const watchContent = vi.fn((_callback: () => void) => stop);
        Object.assign(host, { watchContent });
        const callback = vi.fn();
        expect(find.watchContent(callback)).toBe(stop);
        expect(watchContent).toHaveBeenCalledWith(callback);
    });

    it("passes a search's or a write's check to the host and every embed, nested too", async () => {
        const { find, host, targets, embeds } = setUp();
        const innerHost = Object.assign(createTarget("inner", 1), {
            getEmbeds: () => [], countMatchesBefore: () => 0, revealEmbed: () => {}
        });
        register(embeds.b, new MergedFind(innerHost));
        const check = () => true;

        expect(await find.find("needle", OPTIONS, check)).toBe(9);
        for (const target of [ host, targets.a, innerHost ]) {
            expect(target.find).toHaveBeenCalledWith("needle", OPTIONS, check);
        }
        await find.replace(0, "pin", check);
        expect(host.replace).toHaveBeenCalledWith(0, "pin", check);
        await find.replaceAll("pin", check);
        for (const target of [ host, targets.a, innerHost ]) {
            expect(target.replaceAll).toHaveBeenCalledWith("pin", check);
        }
    });

    it("recounts every target after a write, so an edit made meanwhile is counted", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);
        let resumeA: (count: number) => void = () => {};
        const aReplaced = new Promise<number>((resolve) => {
            resumeA = resolve;
        });
        targets.a.replaceAll.mockImplementationOnce(
            () => aReplaced.then((count) => (targets.a.count = count))
        );

        const replaceAll = find.replaceAll("pin");
        // A match typed into the host while the embed replaces.
        host.count = 1;
        resumeA(0);
        expect(await replaceAll).toBe(1);
        expect(host.countMatches).toHaveBeenCalled();
        find.highlight(0);
        expect(log.at(-1)).toBe("host.highlight(0)");
    });

    it("replaces in every embed, even when the bar closes while the host replaces", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);
        let resumeHost: (count: number) => void = () => {};
        const hostReplaced = new Promise<number>((resolve) => {
            resumeHost = resolve;
        });
        host.replaceAll.mockImplementationOnce(
            () => hostReplaced.then((count) => (host.count = count))
        );

        const replaceAll = find.replaceAll("pin");
        find.close(null);
        resumeHost(0);
        await replaceAll;
        expect(targets.a.replaceAll).toHaveBeenCalled();
        expect(targets.c.replaceAll).toHaveBeenCalled();
    });

    it("closes every target even after one fails, and resets its state", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);
        find.highlight(2);
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        targets.a.close.mockImplementation(() => {
            throw new Error("a destroyed marker");
        });

        expect(find.close(2)).toBeNull();
        expect(targets.c.close).toHaveBeenCalledWith(null);
        expect(host.close).toHaveBeenCalledWith(null);
        expect(error).toHaveBeenCalledOnce();
        expect(find.canReplace(0)).toBe(false);
        error.mockRestore();
    });

    it("names match targets in order; while stale, the host's before the embeds'", async () => {
        const { find, host, targets } = setUp();
        await find.find("needle", OPTIONS);

        const offsetsOf = (targetList: unknown[]) =>
            targetList.map((target) => (target as { offset: number }).offset);
        expect(offsetsOf(find.getMatchTargets({ isStale: false })))
            .toEqual([ 0, 1, 0, 1, 0, 2, 3, 4 ]);
        expect(host.getMatchTargets).toHaveBeenCalledTimes(1);
        expect(targets.a.getMatchTargets).toHaveBeenCalledTimes(1);

        expect(offsetsOf(find.getMatchTargets({ isStale: true })))
            .toEqual([ 0, 1, 2, 3, 4, 0, 1, 0 ]);
        expect(host.getMatchTargets).toHaveBeenLastCalledWith({ isStale: true });
    });

    it("scrolls an embed's box into view before its target highlights, when instant", async () => {
        const { find, embeds } = setUp();
        await find.find("needle", OPTIONS);
        vi.mocked(scrollRectIntoView).mockImplementation((element) => {
            log.push(`scroll(${element === embeds.a.parentElement})`);
        });

        find.highlight(2, { isInstant: true });
        expect(log.slice(-2)).toEqual([ "scroll(true)", "a.highlight(0)" ]);
        expect(vi.mocked(scrollRectIntoView).mock.calls[0]?.[2]).toBe("instant");
        log = [];
        find.highlight(3);
        expect(log).toEqual([ "a.highlight(1)" ]);
    });

    it("mounts the content that still waits in its embeds, to search it as well", async () => {
        const { find, host, embeds } = setUp();
        const onChange = vi.fn();
        cleanups.push(find.watchEmbeds(document.body, onChange));
        const late = createTarget("b", 3);
        const addWaitingContent = () => {
            const [ placeholder, container ] = [ "div", "div" ].map(
                (name) => document.createElement(name));
            embeds.b.append(placeholder);
            void mountInTurn(placeholder, container, async () => {
                cleanups.push(registerEmbedFindTarget(container, late));
            });
        };

        addWaitingContent();
        expect(await find.find("needle", OPTIONS)).toBe(11);
        expect(late.find).toHaveBeenCalledTimes(1);
        // Its target is in the result, which stays up to date until the target goes.
        expect(onChange).not.toHaveBeenCalled();
        cleanups.pop()?.();
        expect(onChange).toHaveBeenCalledExactlyOnceWith("targets");

        // A search that a newer one overtook, or that its check gave up, stops there.
        host.find.mockClear();
        addWaitingContent();
        const overtaken = find.find("slow", OPTIONS);
        const latest = find.find("fast", OPTIONS);
        await Promise.all([ overtaken, latest ]);
        addWaitingContent();
        await find.find("unwanted", OPTIONS, () => false);
        expect(host.find.mock.calls.map(([ term ]) => term)).toEqual([ "fast" ]);
    });

    it("closes the targets of embeds that left, and ignores an overtaken search", async () => {
        const { find, host, targets, unregisterA } = setUp();
        await find.find("needle", OPTIONS);
        unregisterA();

        let finishSlowSearch: (count: number) => void = () => {};
        host.find.mockImplementationOnce(() => new Promise((resolve) => {
            finishSlowSearch = resolve;
        }));
        const slowSearch = find.find("slow", OPTIONS);
        expect(targets.a.close).toHaveBeenCalledWith(null);

        host.count = 1;
        expect(await find.find("fast", OPTIONS)).toBe(2);
        finishSlowSearch(5);
        await slowSearch;
        expect(find.canReplace(1)).toBe(true);
        expect(find.canReplace(2)).toBe(false);
        expect(targets.a.find).toHaveBeenCalledTimes(1);
    });
});

/**
 * A host with five matches and four embeds: `a` with two matches after the second match of the
 * host, `b` with no target, `c` with one match right after `a`, and `d` with none.
 */
function setUp({ isAReadOnly = false } = {}) {
    const embeds = Object.fromEntries([ "a", "b", "c", "d" ].map((id) => [ id, createEmbed(id) ]));
    const matchesBefore = new Map([
        [ embeds.a, 2 ], [ embeds.b, 2 ], [ embeds.c, 2 ], [ embeds.d, 4 ]
    ]);
    const hostTarget = createTarget("host", 5);
    const host = Object.assign(hostTarget, {
        getEmbeds: vi.fn(() => Object.values(embeds)),
        countMatchesBefore: vi.fn((embed: HTMLElement) => (
            Math.min(matchesBefore.get(embed) ?? 0, hostTarget.count)
        )),
        revealEmbed: vi.fn((embed: HTMLElement | null) => {
            log.push(`host.revealEmbed(${embed?.id ?? null})`);
        }),
        getSelectedMatch: (): number | null => null
    }) satisfies HostFindTarget;
    const targets = {
        a: createTarget("a", 2, !isAReadOnly),
        c: createTarget("c", 1),
        d: createTarget("d", 0)
    };
    const unregisterA = register(embeds.a, targets.a);
    register(embeds.c, targets.c);
    register(embeds.d, targets.d);

    return { find: new MergedFind(host), host, targets, embeds, unregisterA };
}

function createTarget(name: string, initialCount: number, isEditable = true) {
    const target = {
        count: initialCount,
        firstBelow: null as number | null,
        find: vi.fn(async (
            _term: string, _options: typeof OPTIONS, _check?: () => boolean
        ) => target.count),
        highlight: vi.fn((index: number | null) => {
            log.push(`${name}.highlight(${index})`);
        }),
        getFirstMatchBelow: vi.fn((_top: number) => target.firstBelow),
        getMatchTargets: vi.fn((_options: { isStale: boolean }) => Array.from(
            { length: target.count }, (_, index) => ({ within: document.body, offset: index }))),
        countMatches: vi.fn(() => target.count),
        canReplace: vi.fn((_index: number) => isEditable),
        replace: vi.fn(async (
            _index: number, _text: string, _check?: () => boolean
        ) => --target.count),
        replaceAll: vi.fn(async (_text: string, _check?: () => boolean) => {
            if (isEditable) target.count = 0;
            return target.count;
        }),
        close: vi.fn((_index: number | null): (() => void) | null => null)
    } satisfies FindTarget & { count: number; firstBelow: number | null };
    return target;
}

function createEmbed(id: string) {
    const embed = document.createElement("figure");
    embed.className = "include-note";
    embed.id = id;
    embed.innerHTML = `<div class="include-note-wrapper"><div class="include-note-content">`
        + `<div class="content"></div></div></div>`;
    document.body.append(embed);
    return embed;
}

function register(embed: HTMLElement | undefined, target: FindTarget) {
    const content = embed?.querySelector<HTMLElement>(".content");
    if (!content) throw new Error("The embed has no content.");
    const unregister = registerEmbedFindTarget(content, target);
    cleanups.push(unregister);
    return unregister;
}
