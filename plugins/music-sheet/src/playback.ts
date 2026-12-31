import { useCallback, useLayoutEffect, useRef, useState } from "@triliumnext/plugin-sdk/ui";
import { type MidiBuffer, type NoteTimingEvent, synth, TimingCallbacks, type TuneObject } from "abcjs";

export type PlaybackState = "stopped" | "loading" | "playing";

/**
 * Plays a tune with the synthesizer of abcjs, which loads the sound of each note the tune uses
 * from the soundfont at `soundFontUrl`: the one that the plugin ships, which holds the piano
 * only. abcjs is never left to download from its default, which is another server. Without an
 * address nothing plays.
 *
 * `play()` plays the tune last given to `setTune()`. Giving it another tune stops the playback, as
 * does removing the component. While it plays, `onNotes` is given the elements of the notes that
 * sound, each time they change, and `null` once none does.
 */
export function usePlayback(soundFontUrl: string | undefined, onNotes: (elements: HTMLElement[] | null) => void) {
    const [ state, setState ] = useState<PlaybackState>("stopped");
    const tuneRef = useRef<TuneObject | undefined>(undefined);
    const bufferRef = useRef<MidiBuffer | undefined>(undefined);
    const timingRef = useRef<TimingCallbacks | undefined>(undefined);

    const stopTiming = useCallback(() => {
        if (!timingRef.current) return;
        timingRef.current.stop();
        timingRef.current = undefined;
        onNotes(null);
    }, [ onNotes ]);

    const stop = useCallback(() => {
        const buffer = bufferRef.current;
        if (!buffer) return;
        // Cleared first, as `stop()` reports the end of the playback.
        bufferRef.current = undefined;
        buffer.stop();
        stopTiming();
        setState("stopped");
    }, [ stopTiming ]);

    const play = useCallback(async () => {
        const tune = tuneRef.current;
        if (!tune || !soundFontUrl || bufferRef.current) return;

        const buffer = new synth.CreateSynth();
        bufferRef.current = buffer;
        setState("loading");
        const isCurrent = () => bufferRef.current === buffer;
        const finish = () => {
            if (!isCurrent()) return;
            bufferRef.current = undefined;
            stopTiming();
            setState("stopped");
        };

        try {
            const { error } = await buffer.init({
                visualObj: tune,
                // abcjs triples the volume of its default soundfont, which this one is a part of.
                options: { soundFontUrl, soundFontVolumeMultiplier: 3, onEnded: finish }
            });
            if (error.length > 0) {
                console.warn(`The sound of ${error.length} notes could not be loaded.`);
            }
            await buffer.prime();
            // Stopped, or given another tune, while the sounds were loading.
            if (!isCurrent()) return;
            buffer.start();
            timingRef.current = new TimingCallbacks(tune, {
                eventCallback: (event: NoteTimingEvent | null) => void onNotes(event?.elements?.flat() ?? null)
            });
            timingRef.current.start();
            setState("playing");
        } catch (e) {
            console.error("The tune could not be played", e);
            finish();
        }
    }, [ soundFontUrl, onNotes, stopTiming ]);

    const setTune = useCallback((tune: TuneObject | undefined) => {
        stop();
        tuneRef.current = tune;
    }, [ stop ]);

    useLayoutEffect(() => stop, [ stop ]);

    return { state, play, stop, setTune, canPlay: !!soundFontUrl };
}
