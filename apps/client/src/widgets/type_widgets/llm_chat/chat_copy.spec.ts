import { afterEach, describe, expect, it, vi } from "vitest";

import toast from "../../../services/toast.js";
import { canCopyMessage, copyMessageToClipboard } from "./chat_copy.js";

describe("canCopyMessage", () => {
    it("offers the command with no selection and a non-empty message", () => {
        expect(canCopyMessage(false, "some reply text")).toBe(true);
    });

    it("hides the command when text is selected (the selection commands apply instead)", () => {
        expect(canCopyMessage(true, "some reply text")).toBe(false);
    });

    it("hides the command when the message has no text to copy", () => {
        expect(canCopyMessage(false, "")).toBe(false);
        expect(canCopyMessage(false, "   \n\t ")).toBe(false);
    });
});

describe("copyMessageToClipboard", () => {
    const { execCommand } = document;

    afterEach(() => {
        document.execCommand = execCommand;
        vi.restoreAllMocks();
    });

    it("copies the message as rich text and as its source, and says whether it worked", () => {
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const copied: Record<string, string> = {};
        document.execCommand = () => {
            const clipboardData = {
                setData: (type: string, data: string) => { copied[type] = data; }
            };
            document.dispatchEvent(Object.assign(new Event("copy"), { clipboardData }));
            return true;
        };
        copyMessageToClipboard("Some **bold** text");
        expect(copied["text/plain"]).toBe("Some **bold** text");
        expect(copied["text/html"]).toContain("<strong>bold</strong>");
        expect(showMessage).toHaveBeenCalledTimes(1);
        expect(showError).not.toHaveBeenCalled();

        document.execCommand = () => false;
        copyMessageToClipboard("Refused");
        expect(showMessage).toHaveBeenCalledTimes(1);
        expect(showError).toHaveBeenCalledTimes(1);
    });
});
