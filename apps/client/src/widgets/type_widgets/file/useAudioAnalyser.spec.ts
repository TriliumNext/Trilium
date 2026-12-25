import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAudioAnalyser } from "./useAudioAnalyser";

describe("useAudioAnalyser", () => {
    let host: HTMLElement;
    let contexts: FakeAudioContext[];
    let sourceError: Error | null;

    beforeEach(() => {
        host = document.createElement("div");
        contexts = [];
        sourceError = null;
        vi.stubGlobal("AudioContext", class extends FakeAudioContext {
            constructor() {
                super(sourceError);
                contexts.push(this);
            }
        });
    });

    afterEach(() => {
        act(() => render(null, host));
        vi.unstubAllGlobals();
    });

    it("taps the element on its first play, once, and still passes its sound on", () => {
        const { media, read } = mount();
        expect(read()).toBeNull();
        expect(contexts).toHaveLength(0);

        media.dispatchEvent(new Event("play"));
        media.dispatchEvent(new Event("play"));
        expect(contexts).toHaveLength(1);
        const [ context ] = contexts;
        expect(context.createMediaElementSource).toHaveBeenCalledExactlyOnceWith(media);
        expect(context.connections).toEqual([
            [ "source", context.analyser ], [ "analyser", context.destination ]
        ]);
        expect([ ...read() ?? [] ]).toEqual([ 1, 2, 3, 4 ]);
    });

    it("resumes a suspended context, and leaves a running one alone", () => {
        const { media } = mount();
        media.dispatchEvent(new Event("play"));
        const [ context ] = contexts;
        // A context starts suspended without a gesture, and mutes the element until it resumes.
        expect(context.resume).toHaveBeenCalledOnce();
        media.dispatchEvent(new Event("play"));
        expect(context.resume).toHaveBeenCalledOnce();
    });

    it("closes the context with the widget, and no longer taps the element", () => {
        const { media, read } = mount();
        media.dispatchEvent(new Event("play"));
        act(() => render(null, host));
        expect(contexts[0].close).toHaveBeenCalledOnce();
        expect(read()).toBeNull();
        media.dispatchEvent(new Event("play"));
        expect(contexts).toHaveLength(1);
    });

    it("reads no spectrum from an element it cannot tap, and does not try again", () => {
        sourceError = new Error("cross-origin");
        const { media, read } = mount();
        media.dispatchEvent(new Event("play"));
        sourceError = null;
        media.dispatchEvent(new Event("play"));
        expect(contexts).toHaveLength(1);
        expect(read()).toBeNull();
    });

    it("reads no spectrum without the Web Audio API, or without an element", () => {
        vi.stubGlobal("AudioContext", undefined);
        const { media, read } = mount();
        media.dispatchEvent(new Event("play"));
        expect(read()).toBeNull();

        act(() => render(null, host));
        expect(mount(null).read()).toBeNull();
    });

    it("uses the prefixed constructor of older WebKit", () => {
        vi.stubGlobal("webkitAudioContext", window.AudioContext);
        vi.stubGlobal("AudioContext", undefined);
        const { media, read } = mount();
        media.dispatchEvent(new Event("play"));
        expect(read()).not.toBeNull();
    });

    function mount(element: HTMLAudioElement | null = document.createElement("audio")) {
        const mediaRef = { current: element };
        let read: (() => Uint8Array | null) | undefined;
        function Probe() {
            read = useAudioAnalyser(mediaRef);
            return null;
        }
        act(() => render(h(Probe, {}), host));
        return { media: element ?? document.createElement("audio"), read: () => read?.() ?? null };
    }
});

class FakeAudioContext {
    state = "suspended";
    destination = {};
    connections: [ string, unknown ][] = [];
    analyser = {
        fftSize: 0,
        frequencyBinCount: 4,
        connect: (target: unknown) => this.connections.push([ "analyser", target ]),
        getByteFrequencyData: (data: Uint8Array) => data.set([ 1, 2, 3, 4 ])
    };
    resume = vi.fn(async () => { this.state = "running"; });
    close = vi.fn(async () => {});
    createAnalyser = () => this.analyser;
    createMediaElementSource = vi.fn((_media: HTMLMediaElement) => {
        if (this.sourceError) throw this.sourceError;
        return { connect: (target: unknown) => this.connections.push([ "source", target ]) };
    });

    constructor(private readonly sourceError: Error | null) {}
}
