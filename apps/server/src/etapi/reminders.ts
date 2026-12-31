/**
 * @module
 *
 * The query of reminders through ETAPI, `GET /etapi/reminders`, as an adapter over
 * `findReminders()` of core. A program creates and removes a reminder through the attribute
 * routes, which write its labels.
 */
import {
    findReminders, ReminderApiError
} from "@triliumnext/core/src/services/reminders/api.js";
import type { Router } from "express";

import eu from "./etapi_utils.js";
import {
    parseBoolean, parseInteger, parseOrderDirection, parseString, SEARCH_PARAM_ERROR
} from "./notes.js";

function register(router: Router) {
    eu.route(router, "get", "/etapi/reminders", (req, res) => {
        const range = parseString(req.query.range);
        if (!range?.trim()) {
            throw new eu.EtapiError(400, "REMINDER_RANGE_MANDATORY",
                "'range' query parameter is mandatory.");
        }
        const params = {
            class: parseString(req.query.class),
            includeDismissed: parseBoolean(req.query, "includeDismissed"),
            includeAdvanceNotification: parseBoolean(req.query, "includeAdvanceNotification"),
            startsAfter: parseString(req.query.startsAfter),
            ancestorNoteId: parseString(req.query.ancestorNoteId),
            ancestorDepth: parseString(req.query.ancestorDepth),
            orderBy: parseString(req.query.orderBy),
            orderDirection: parseOrderDirection(req.query, "orderDirection"),
            limit: parseInteger(req.query, "limit")
        };

        // `TODAY` and `NOW` make the answer depend on the clock.
        res.set("Cache-Control", "no-store").json({ results: findOrRefuse(range, params) });
    });
}

/** The results of the query; a refusal of core as the error of ETAPI. */
function findOrRefuse(range: string, params: Record<string, unknown>) {
    try {
        return findReminders(range, params);
    } catch (e) {
        if (!(e instanceof ReminderApiError)) {
            throw e;
        }
        if (e.code === "invalid-range" || e.code === "end-before-start") {
            throw new eu.EtapiError(400, "REMINDER_RANGE_INVALID",
                "The range or 'startsAfter' cannot be read, or the range ends before it starts.");
        }
        throw new eu.EtapiError(400, SEARCH_PARAM_ERROR, `Invalid search parameter: ${e.code}.`);
    }
}

export default {
    register
};
