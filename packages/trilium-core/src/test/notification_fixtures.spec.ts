import { afterEach, describe, expect, it, vi } from "vitest";

import { NotificationError } from "../services/notifications/model.js";
import { codeOf, failOnCall } from "./notification_fixtures.js";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("codeOf", () => {
    it("gives null, the code of a NotificationError, or any other error as text", () => {
        expect(codeOf(() => undefined)).toBeNull();
        expect(codeOf(() => {
            throw new NotificationError("not-found");
        })).toBe("not-found");
        expect(codeOf(() => {
            throw new Error("boom");
        })).toBe("thrown: Error: boom");
    });
});

describe("failOnCall", () => {
    it("throws on the call of the given number alone, and passes the others through", () => {
        const counter = {
            value: 0,
            add(amount: number) {
                this.value += amount;
                return this.value;
            }
        };
        failOnCall(counter, "add", 2);

        expect(counter.add(1)).toBe(1);
        expect(() => counter.add(1)).toThrow("injected");
        expect(counter.add(2)).toBe(3);
    });
});
