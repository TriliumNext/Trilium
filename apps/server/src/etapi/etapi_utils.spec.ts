import { getLog } from "@triliumnext/core";
import type { Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import etapiUtils from "./etapi_utils.js";

describe("handleRequestError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("answers an ETAPI error with its code, and anything else as the generic error", () => {
        const logged = vi.spyOn(getLog(), "error").mockImplementation(() => {});

        const notFound = fakeResponse();
        const error = new etapiUtils.EtapiError(404, "NOTE_NOT_FOUND", "Note 'x' not found.");
        etapiUtils.handleRequestError(error, notFound.res, "get", "/etapi/notes/x");
        expect(notFound.sent()).toEqual({
            status: 404, code: "NOTE_NOT_FOUND", message: "Note 'x' not found."
        });

        const thrownString = fakeResponse();
        const path = "/etapi/notes";
        etapiUtils.handleRequestError("search worker died", thrownString.res, "get", path);
        expect(thrownString.sent()).toEqual({
            status: 500, code: etapiUtils.GENERIC_CODE, message: "search worker died"
        });
        expect(logged).toHaveBeenLastCalledWith(
            expect.stringContaining("get /etapi/notes threw exception search worker died"));
    });
});

function fakeResponse() {
    let status = 0;
    let body = "";
    const res = {
        set: () => res,
        status: (code: number) => {
            status = code;
            return res;
        },
        send: (payload: string) => {
            body = payload;
            return res;
        }
    };

    return {
        res: res as unknown as Response,
        sent: () => ({ ...JSON.parse(body), status })
    };
}
