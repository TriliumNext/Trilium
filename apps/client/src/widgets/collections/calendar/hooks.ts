import {
    type EventLabelName,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";

import FNote from "../../../entities/fnote";
import { useNoteLabel, useNoteLabelByName } from "../../react/hooks/note";
import { drawnEventLabels, getEventLabelReaders } from "./utils";

/**
 * Reads and writes one of the labels the calendar draws an event by, honouring the note's own
 * renaming of it: with `#calendar:startDate=myStartDate`, the value is `#myStartDate`'s — falling
 * back to the stock `#startDate` where the renamed label holds nothing, exactly as the event
 * builder falls back (see readEventLabels()) — and an edit writes the renamed label, as a drag
 * on the grid does (see changeEvent in api.ts). Clearing clears the stock label too: a stale value
 * left there would come back through the builder's fallback the moment the renamed one went.
 */
export function useEventLabel(note: FNote, defaultName: EventLabelName): [string | null, (value: string | null) => Promise<unknown>] {
    // Read as the grid reads them; the label hooks only redraw the caller on a change.
    useNoteLabel(note, `calendar:${defaultName}`);
    const { read } = getEventLabelReaders(note);
    const customName = read(`calendar:${defaultName}`);
    const [ , setCustomValue ] = useNoteLabelByName(note, customName || defaultName);
    const [ , setStockValue ] = useNoteLabelByName(note, defaultName);

    const value = readEventLabels(read)[defaultName];
    const setValue = (newValue: string | null) => {
        if (!customName) {
            return setStockValue(newValue);
        }
        return Promise.all([ setCustomValue(newValue), newValue === null && setStockValue(null) ]);
    };

    return [ value, setValue ];
}

/**
 * The label names the event popover's own fields already speak for, so the promoted grid does not
 * repeat them (see EventDetailsBody in EventPopover.tsx): the stock names always, and whatever
 * names the note has pointed the calendar at instead.
 */
export function useEventLabelOmissions(note: FNote): string[] {
    // Read for their changes: each redraws the caller, which `drawnEventLabels()` then reads again.
    useNoteLabel(note, "calendar:startDate");
    useNoteLabel(note, "calendar:endDate");
    useNoteLabel(note, "calendar:startTime");
    useNoteLabel(note, "calendar:endTime");
    useNoteLabel(note, "calendar:recurrence");
    return drawnEventLabels(note);
}
