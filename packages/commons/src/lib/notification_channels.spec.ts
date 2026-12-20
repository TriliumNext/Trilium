import { describe, expect, it } from "vitest";

import {
    getTestDiagnostic, NOTIFICATION_TEST_DIAGNOSTIC_MAX_LENGTH
} from "./notification_channels.js";

describe("the diagnostic of a test send", () => {
    it("is the message of what the script threw, cut at its longest", () => {
        expect(getTestDiagnostic(new Error("The receiver refused"))).toBe("The receiver refused");
        expect(getTestDiagnostic("a thrown string")).toBe("a thrown string");
        expect(getTestDiagnostic(undefined)).toBe("undefined");

        const long = getTestDiagnostic(new Error(`Refused: ${"x".repeat(2000)}`));
        expect(long).toHaveLength(NOTIFICATION_TEST_DIAGNOSTIC_MAX_LENGTH);
        expect(long.startsWith("Refused: x")).toBe(true);
    });
});
