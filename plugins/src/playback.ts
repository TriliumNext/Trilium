import { useCallback, useLayoutEffect, useRef, useState } from "@triliumnext/plugin-sdk/ui";
import { type MidiBuffer, type NoteTimingEvent, synth, TimingCallbacks, type TuneObject } from "abcjs";

export type PlaybackState = "stopped" | "loading" | "playing";

/**
 * Plays a tune with the synthesizer of abcjs, which downloads the sound of each note the tune uses
 * from the soundfont that abcjs names by default.
 *
 * `play()` plays the tune last given to `setTune()`. Giving it another tune stops the playback, as
 * does removing the component. While it plays, the notes that sound are drawn in the link color.
 */
export function usePlayback() {
    const [ state, setState ] = useState<PlaybackState>("stopped");
    const tuneRef = useRef<TuneObject | undefined>(undefined);
    const bufferRef = useRef<MidiBuffer | undefined>(undefined);
    const timingRef = useRef<TimingCallbacks | undefined>(undefined);
    const markedRef = useRef<HTMLElement[]>([]);

    const mark = useCallback((event: NoteTimingEvent | null) => {
        for (const element of markedRef.current) {
            element.style.color = "";
        }
        markedRef.current = event?.elements?.flat() ?? [];
        for (const element of markedRef.current) {
            // abcjs draws in `currentColor`.
            element.style.color = "var(--link-color)";
        }
    }, []);

    const stopMarking = useCallback(() => {
        timingRef.current?.stop();
        timingRef.current = undefined;
        mark(null);
    }, [ mark ]);

    const stop = useCallback(() => {
        const buffer = bufferRef.current;
        if (!buffer) return;
        // Cleared first, as `stop()` reports the end of the playback.
        bufferRef.current = undefined;
        buffer.stop();
        stopMarking();
        setState("stopped");
    }, [ stopMarking ]);

    const play = useCallback(async () => {
        const tune = tuneRef.current;
        if (!tune || bufferRef.current) return;

        const buffer = new synth.CreateSynth();
        bufferRef.current = buffer;
        setState("loading");
        const isCurrent = () => bufferRef.current === buffer;
        const finish = () => {
            if (!isCurrent()) return;
            bufferRef.current = undefined;
            stopMarking();
            setState("stopped");
        };

        try {
            const { error } = await buffer.init({ visualObj: tune, options: { onEnded: finish } });
            if (error.length > 0) {
                console.warn(`The sound of ${error.length} notes could not be downloaded.`);
            }
            await buffer.prime();
            // Stopped, or given another tune, while the sounds were loading.
            if (!isCurrent()) return;
            buffer.start();
            timingRef.current = new TimingCallbacks(tune, { eventCallback: (event) => void mark(event) });
            timingRef.current.start();
            setState("playing");
        } catch (e) {
            console.error("The tune could not be played", e);
            finish();
        }
    }, [ mark, stopMarking ]);

    const setTune = useCallback((tune: TuneObject | undefined) => {
        stop();
        tuneRef.current = tune;
    }, [ stop ]);

    useLayoutEffect(() => stop, [ stop ]);

    return { state, play, stop, setTune };
}
