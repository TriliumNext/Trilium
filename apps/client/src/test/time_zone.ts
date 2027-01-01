import { afterAll, beforeAll } from "vitest";

/**
 * Runs `run` with the local time zone set to `timeZone`, then restores the zone. Node keeps its
 * zone when `TZ` is deleted, so the restore assigns the zone that was in effect.
 */
export function withTimeZone(timeZone: string, run: () => void) {
    const original = getTimeZone();
    process.env.TZ = timeZone;
    try {
        run();
    } finally {
        process.env.TZ = original;
    }
}

/** Runs the specs of the enclosing `describe` with the local time zone set to `timeZone`. */
export function useTimeZone(timeZone: string) {
    let original = "";
    beforeAll(() => {
        original = getTimeZone();
        process.env.TZ = timeZone;
    });
    afterAll(() => {
        process.env.TZ = original;
    });
}

function getTimeZone() {
    return process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}
