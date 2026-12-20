import { afterEach, describe, expect, it, vi } from "vitest";

import { getLoopbackFlow, LoopbackError, registerLoopbackFlow } from "./loopback.js";

describe("the loopback flow of the desktop app", () => {
    afterEach(() => registerLoopbackFlow(null));

    it("is the registered one, none on a server, and fails with a code", () => {
        expect(getLoopbackFlow()).toBeNull();
        const flow = vi.fn();
        registerLoopbackFlow(flow);
        expect(getLoopbackFlow()).toBe(flow);

        const error = new LoopbackError("declined", "The sign-in was declined.");
        expect(error).toBeInstanceOf(Error);
        expect(error).toMatchObject({
            name: "LoopbackError", code: "declined", message: "The sign-in was declined."
        });
    });
});
