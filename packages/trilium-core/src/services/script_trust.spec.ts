import { afterEach, describe, expect, it, vi } from "vitest";

import * as cls from "./context.js";
import { canRunBackendCode } from "./script_trust.js";
import { getSql } from "./sql/index.js";

describe("the users that decide which scripts are trusted", () => {
    afterEach(() => vi.restoreAllMocks());

    it("trusts a database without a users table, but not one that cannot be read", () => {
        const failWith = (error: unknown) => vi.spyOn(getSql(), "getValue").mockImplementation(() => {
            throw error;
        });

        failWith(new Error("no such table: users"));
        expect(cls.init(canRunBackendCode)).toBe(true);

        for (const error of [ new Error("database disk image is malformed"), "not an error" ]) {
            failWith(error);
            expect(() => cls.init(canRunBackendCode)).toThrow(error);
        }
    });
});
