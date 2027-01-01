import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeFrames } from "../../../test/dom_events";
import { mountInTurn, mountWaitingEmbeds } from "./mount_turns";

/** The time that each mount takes, in milliseconds. Two of them fill a turn. */
const MOUNT_DURATION = 1.5;

let frames: ReturnType<typeof fakeFrames>;
let now: number;
/** The names of the embeds that mounted, in order. */
let mounted: string[];

beforeEach(() => {
    now = 0;
    mounted = [];
    frames = fakeFrames();
    vi.spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe("mountInTurn", () => {
    it("mounts what fits in a turn after each frame, the nearest to the window first", async () => {
        addEmbed("above", { top: -500 });
        addEmbed("below", { top: window.innerHeight + 40 });
        addEmbed("hidden", { isVisible: false });
        addEmbed("first in view", { top: 10 });
        addEmbed("second in view", { top: 300 });

        frames.step();
        // The frame paints before the turn starts.
        for (let i = 0; i < 10; i++) await Promise.resolve();
        expect(mounted).toEqual([]);
        await endTurn();
        expect(mounted).toEqual([ "first in view", "second in view" ]);
        await runTurn();
        expect(mounted.slice(2)).toEqual([ "below", "above" ]);
        await runTurn();
        expect(mounted.slice(4)).toEqual([ "hidden" ]);
        await finish();
    });

    it("follows the scrolling, and takes in what is added between the turns", async () => {
        addEmbed("a");
        addEmbed("b");
        addEmbed("near", { top: 5000 });
        const { placeholder } = addEmbed("far", { top: 9000 });
        await runTurn();
        expect(mounted).toEqual([ "a", "b" ]);

        setTop(placeholder, 100);
        addEmbed("added", { top: 200 });
        await runTurn();
        expect(mounted.slice(2)).toEqual([ "far", "added" ]);
        await runTurn();
        expect(mounted.slice(4)).toEqual([ "near" ]);
        await finish();
    });

    it("replaces the placeholders of a turn together, apart from tall ones", async () => {
        const isShown: boolean[][] = [];
        const getShown = () => [ short, tall ].map(({ container }) => container.isConnected);
        const short = addEmbed("short", {
            height: 120, onMount: () => isShown.push(getShown())
        });
        const tall = addEmbed("tall", {
            height: 900, onMount: () => isShown.push(getShown())
        });
        expect([ short, tall ].map(({ isSettled }) => isSettled())).toEqual([ false, false ]);

        await runTurn();
        // The page lays out once for all of them. CodeMirror looks for the elements that scroll a
        // tall text as it is created, and draws only a part of it, so the container keeps its
        // height until the text is measured.
        expect(isShown).toEqual([ [ false, false ], [ false, true ] ]);
        for (const [ embed, minHeight ] of [ [ short, "" ], [ tall, "900px" ] ] as const) {
            expect(embed.parent.firstChild).toBe(embed.container);
            expect(embed.parent.childNodes).toHaveLength(1);
            expect(embed.container.style.minHeight).toBe(minHeight);
            expect(embed.isSettled()).toBe(true);
        }

        frames.step();
        expect(tall.container.style.minHeight).toBe("");
    });

    it("skips an embed that has left the page", async () => {
        const { parent, isSettled } = addEmbed("removed");
        addEmbed("kept", { top: 10 });
        parent.remove();
        await runTurn();
        expect(mounted).toEqual([ "kept" ]);
        expect(isSettled()).toBe(true);
        await finish();
    });

    it("goes on after a mount that fails, and starts again after the last one", async () => {
        const { settled } = addEmbed("failed", {
            onMount: () => {
                throw new Error("no content");
            }
        });
        const failure = expect(settled).rejects.toThrow("no content");
        addEmbed("next", { top: 10 });
        await runTurn();
        await failure;
        expect(mounted).toEqual([ "next" ]);
        await finish();

        addEmbed("later");
        await runTurn();
        expect(mounted).toEqual([ "next", "later" ]);
    });
});

describe("mountWaitingEmbeds", () => {
    it("mounts all that waits in the embeds at once, and waits for its effects", async () => {
        const embeds = [ "a", "b", "c", "d" ].map((name) => addEmbed(name).parent);
        let isDone = false;
        void mountWaitingEmbeds([ embeds[1], embeds[2], embeds[3] ])?.then(() => {
            isDone = true;
        });
        await endTurn();
        expect(mounted).toEqual([ "b", "c", "d" ]);
        expect(isDone).toBe(false);

        await runTurn();
        expect(isDone).toBe(true);
        expect(mounted).toEqual([ "b", "c", "d", "a" ]);
        await finish();
    });

    it("mounts each embed once when a turn is about to mount it as well", async () => {
        const top = window.innerHeight + 100;
        const embeds = [ "a", "b" ].map((name) => addEmbed(name, { top }).parent);
        addEmbed("in view", { onMount: () => void mountWaitingEmbeds(embeds) });
        // All of them fit in the turn.
        vi.mocked(performance.now).mockReturnValue(0);
        await runTurn();
        expect(mounted).toEqual([ "in view", "a", "b" ]);
        await finish();
    });

    it("returns nothing to wait for when no content waits in the embeds", async () => {
        const { parent } = addEmbed("a");
        expect(mountWaitingEmbeds([ document.createElement("figure") ])).toBeNull();
        await runTurn();
        expect(mountWaitingEmbeds([ parent ])).toBeNull();
        await finish();
    });
});

/** Runs a frame and the turn after it. */
async function runTurn() {
    frames.step();
    await endTurn();
}

/** Waits for the task that the last frame has started. */
function endTurn() {
    return new Promise((resolve) => setTimeout(resolve));
}

/** Runs the frame that ends the last turn, after which nothing is left to run. */
async function finish() {
    await runTurn();
    expect(frames.isPending).toBe(false);
}

interface EmbedOptions {
    /** The distance of its top from that of the window, in pixels. */
    top?: number;
    height?: number;
    isVisible?: boolean;
    onMount?: () => void;
}

/** Adds an embed with a placeholder to the page, whose content mounts in its turn. */
function addEmbed(
    name: string, { top = 0, height = 20, isVisible = true, onMount }: EmbedOptions = {}
) {
    const placeholder = document.createElement("div");
    placeholder.style.height = `${height}px`;
    placeholder.checkVisibility = () => isVisible;
    setTop(placeholder, top);
    const parent = document.createElement("figure");
    parent.append(placeholder);
    document.body.append(parent);

    const container = document.createElement("div");
    let isSettled = false;
    const settled = mountInTurn(placeholder, container, async () => {
        await Promise.resolve();
        onMount?.();
        now += MOUNT_DURATION;
        mounted.push(name);
    });
    settled.then(() => {
        isSettled = true;
    }, () => {});
    return { placeholder, container, parent, settled, isSettled: () => isSettled };
}

function setTop(element: Element | null, top: number) {
    if (!element) throw new Error("Nothing to place.");
    element.getBoundingClientRect = () => DOMRect.fromRect({ y: top, width: 100, height: 20 });
}
