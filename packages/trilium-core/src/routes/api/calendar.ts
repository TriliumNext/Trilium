import type { Request } from "../../http_interface";

import { ValidationError } from "../../errors.js";
import { splitSeries as splitSeriesAt } from "../../services/calendar_series.js";

interface SplitSeriesRequest {
    /** The date of the occurrence that starts the second part, `YYYY-MM-DD`. */
    occurrence: string;
    /** The parent through which the calendar shows the note, which the copy is placed under. */
    parentNoteId: string;
}

/** Splits a recurring event at an occurrence; see `splitSeries()` of `calendar_series.ts`. */
function splitSeries(req: Request<{ noteId: string }>) {
    const { occurrence, parentNoteId } = (req.body ?? {}) as Partial<SplitSeriesRequest>;
    if (typeof occurrence !== "string" || typeof parentNoteId !== "string") {
        throw new ValidationError("The occurrence and the parent note must be given.");
    }
    return splitSeriesAt(req.params.noteId, occurrence, parentNoteId);
}

export default {
    splitSeries
};
