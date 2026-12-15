import { describe, expect, it } from "vitest";

import {
    KEYRING_ERROR_CODES,
    KEYRING_LOCK_REASONS,
    KEYRING_PROTECTORS,
    KEYRING_ROUTE_ERROR_CODES
} from "./keyring.js";

describe("the codes of the keyring", () => {
    it("lists each lock reason, protector and error code once", () => {
        const lists = [
            KEYRING_LOCK_REASONS, KEYRING_PROTECTORS, KEYRING_ERROR_CODES, KEYRING_ROUTE_ERROR_CODES
        ];
        for (const list of lists) {
            expect(new Set(list).size).toBe(list.length);
        }
        expect(KEYRING_PROTECTORS).toEqual([ "file", "password", "os" ]);
        expect(KEYRING_LOCK_REASONS).toContain("no-document");
        expect(KEYRING_ERROR_CODES).toContain("not-approved");
        expect(KEYRING_ROUTE_ERROR_CODES).toEqual(expect.arrayContaining([
            ...KEYRING_ERROR_CODES, "not-found", "wrong-code", "stopped", "protected-bundle"
        ]));
    });
});
