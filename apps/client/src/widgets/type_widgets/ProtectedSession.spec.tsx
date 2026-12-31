import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import protectedSession from "../../services/protected_session";
import { renderInto } from "../../test/render";
import ProtectedSession from "./ProtectedSession";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("ProtectedSession", () => {
    it("starts the session with the password, without keeping it or reloading the page", () => {
        const setup = vi.spyOn(protectedSession, "setupProtectedSession")
            .mockResolvedValue(true);
        const container = renderInto(<ProtectedSession />);
        const input = container.querySelector("input");
        const form = container.querySelector("form");
        if (!input || !form) throw new Error("the form did not render");

        input.value = "s3cret ";
        const submit = new Event("submit", { bubbles: true, cancelable: true });
        act(() => void form.dispatchEvent(submit));

        expect(setup).toHaveBeenCalledExactlyOnceWith("s3cret ");
        expect(input.value).toBe("");
        expect(submit.defaultPrevented).toBe(true);
    });
});
