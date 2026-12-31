/**
 * The dialog showing the text OCR pulled out of an image or a document.
 *
 * Reading and extracting are two different capabilities: the text is stored on the blob and travels
 * with it, so any client can show it, but running the extraction needs the engine only the server
 * has. What is held here is that the dialog offers exactly what the client it is running in can do.
 */
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import { copyTextWithToast } from "../../services/clipboard_ext";
import server from "../../services/server";
import toast, { type ToastOptions } from "../../services/toast";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import OcrTextDialog from "./ocr_text";

const mocks = vi.hoisted(() => ({ standalone: false }));

vi.mock("../../services/i18n", () => ({
    t: (key: string, values: Record<string, unknown> = {}) => (key.includes("confidence")
        ? [ key, ...Object.entries(values).map(([ name, value ]) => `${name}=${value}`) ].join(" ")
        : key)
}));
vi.mock("../../components/app_context", () => ({ default: { triggerCommand: vi.fn() } }));
vi.mock("../../services/toast", () => ({
    default: { showError: vi.fn(), showMessage: vi.fn(), showPersistent: vi.fn() }
}));
vi.mock("../../services/clipboard_ext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/clipboard_ext")>()),
    copyTextWithToast: vi.fn()
}));
// Answer the dialog's own request and nothing else: the modal's shortcut hints go through the same
// service, and handing them this payload instead of the list they expect throws inside their fetch.
vi.mock("../../services/server", () => ({
    default: {
        get: vi.fn(async (): Promise<object> => []),
        post: vi.fn()
    }
}));

// `isStandalone` is a const in the target, read here through a getter so a scenario can flip which
// kind of client we are pretending to be. Partial-mock, so the rest of utils stays real.
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    get isStandalone() {
        return mocks.standalone;
    }
}));

/** Opens the dialog on a note, as the command that shows it does, and waits for the text to arrive. */
async function open() {
    const host = new Component();
    renderInto(
        <ParentComponent.Provider value={host}>
            <OcrTextDialog />
        </ParentComponent.Provider>
    );

    await act(async () => {
        await host.handleEvent("showOcrTextDialog", {
            textUrl: "ocr/notes/n1/text",
            processUrl: "ocr/process-note/n1"
        });
    });
}

/** Clicks "Process now" and lets the request and the toast it leads to settle. */
async function processNow(result: object, minConfidence = 0) {
    vi.mocked(server.post).mockResolvedValue({ success: true, result, minConfidence });
    await press("ocr.process_now");
}

async function press(text: string) {
    const button = [ ...document.querySelectorAll(".ocr-text-modal .modal-footer button") ]
        .find((b) => b.textContent?.trim() === text);
    expect(button).toBeDefined();
    await act(async () => {
        button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
}

/** Makes the request for the text answer with `response`, and the others with nothing. */
function answerText(response: () => object) {
    vi.mocked(server.get).mockImplementation(async (url: string) =>
        (url.endsWith("/text") ? response() : []));
}

function footerButtons(): string[] {
    return [ ...document.querySelectorAll(".ocr-text-modal .modal-footer button") ]
        .map((button) => button.textContent?.trim() ?? "");
}

describe("OcrTextDialog", () => {
    beforeEach(() => {
        mocks.standalone = false;
        document.body.innerHTML = "";
        vi.clearAllMocks();
        answerText(() => ({ success: true, hasOcr: true, text: "scanned text" }));
    });

    it("shows the text, and offers to extract it again where an engine can", async () => {
        await open();

        expect(document.querySelector(".ocr-text-modal-content")?.textContent).toBe("scanned text");
        expect(footerButtons()).toContain("ocr.process_now");
    });

    it("drops the offer to extract in standalone, which has no engine to run", async () => {
        mocks.standalone = true;
        await open();

        // The text still shows: it was extracted wherever OCR ran and synced here with the blob.
        expect(document.querySelector(".ocr-text-modal-content")?.textContent).toBe("scanned text");
        expect(footerButtons()).not.toContain("ocr.process_now");
        // Copying is not extraction, and stays.
        expect(footerButtons()).toContain("info.copy_to_clipboard");
    });

    it("says no text was recognized when a PDF yields none", async () => {
        await open();
        await processNow({ text: "", confidence: 0, extractedAt: "", processingType: "pdf" }, 0.75);

        expect(toast.showMessage).toHaveBeenCalledWith(
            "ocr.no_text_recognized", expect.any(Number), expect.any(String));
        expect(toast.showPersistent).not.toHaveBeenCalled();
    });

    it("warns about the pages OCR failed on", async () => {
        await open();
        await processNow({
            text: "page two", confidence: 0.8, extractedAt: "", processingType: "pdf", failedPageCount: 1
        });

        expect(toast.showPersistent).toHaveBeenCalledWith(
            expect.objectContaining({ message: "ocr.pages_failed" }));
        expect(toast.showMessage).not.toHaveBeenCalled();
    });

    it("tells apart a text that is missing from one that failed to load", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const errorOf = () => document.querySelector(".ocr-text-modal-error")?.textContent?.trim();
        const reopen = async (response: () => object) => {
            document.body.innerHTML = "";
            answerText(response);
            await open();
        };

        await reopen(() => ({ success: true, hasOcr: false, text: "" }));
        expect(document.querySelector(".ocr-text-modal-empty")).not.toBeNull();
        expect(errorOf()).toBeUndefined();
        // There is nothing to copy, and the text can still be extracted.
        expect(footerButtons()).toEqual([ "ocr.process_now" ]);

        await reopen(() => ({ success: false, message: "No such note" }));
        expect(errorOf()).toBe("No such note");
        expect(document.querySelector(".ocr-text-modal-empty")).toBeNull();

        await reopen(() => ({ success: false }));
        expect(errorOf()).toBe("ocr.failed_to_load");

        await reopen(() => {
            throw new Error("Connection lost");
        });
        expect(errorOf()).toBe("Connection lost");

        await reopen(() => {
            throw new Error();
        });
        expect(errorOf()).toBe("ocr.failed_to_load");
        vi.mocked(console.error).mockRestore();
    });

    it("loads the text again once it was extracted", async () => {
        await open();
        vi.useFakeTimers();
        try {
            answerText(() => ({ success: true, hasOcr: true, text: "better text" }));
            await processNow({ text: "better text", confidence: 0.9 });
            expect(server.post)
                .toHaveBeenCalledExactlyOnceWith("ocr/process-note/n1", { forceReprocess: true });
            expect(toast.showMessage).toHaveBeenCalledExactlyOnceWith("ocr.processing_complete");
            await act(async () => {
                await vi.advanceTimersByTimeAsync(500);
            });
            expect(document.querySelector(".ocr-text-modal-content")?.textContent)
                .toBe("better text");
        } finally {
            vi.useRealTimers();
        }
    });

    it("offers the settings when the confidence is too low to keep the text", async () => {
        await open();
        await processNow({ text: "", confidence: 0.417 }, 0.75);
        const options = vi.mocked(toast.showPersistent).mock.lastCall?.[0] as ToastOptions;
        expect(options.message)
            .toBe("ocr.text_filtered_low_confidence confidence=42 threshold=75");
        expect(toast.showMessage).not.toHaveBeenCalled();

        const dismissToast = vi.fn();
        options.buttons?.[0].onClick({ dismissToast });
        expect(appContext.triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsMedia" });
        expect(dismissToast).toHaveBeenCalledOnce();
    });

    it("reports a failed extraction and can be asked again", async () => {
        await open();
        const post = vi.mocked(server.post);
        post.mockResolvedValueOnce({ success: false, message: "Unsupported file" });
        await press("ocr.process_now");
        expect(toast.showError).toHaveBeenLastCalledWith("Unsupported file");
        post.mockResolvedValueOnce({ success: false });
        await press("ocr.process_now");
        expect(toast.showError).toHaveBeenLastCalledWith("ocr.processing_failed");
        // The server service already reports a request that failed.
        post.mockRejectedValueOnce(new Error("500"));
        await press("ocr.process_now");
        expect(toast.showError).toHaveBeenCalledTimes(2);
        expect(footerButtons()).toContain("ocr.process_now");
    });

    it("holds its button while the text is extracted", async () => {
        await open();
        let answer: (response: object) => void = () => {};
        vi.mocked(server.post).mockReturnValue(new Promise((resolve) => {
            answer = resolve;
        }));
        const button = document
            .querySelector<HTMLButtonElement>(".ocr-text-modal .modal-footer button");
        await press("ocr.process_now");
        expect(button?.disabled).toBe(true);
        expect(button?.textContent?.trim()).toBe("ocr.processing");
        expect(button?.querySelector(".bx-spin")).not.toBeNull();

        // Without a confidence to reach, an empty text is no text rather than a rejected one.
        await act(async () => answer({ success: true, result: { text: "", confidence: 0.4 } }));
        expect(button?.disabled).toBe(false);
        expect(button?.textContent?.trim()).toBe("ocr.process_now");
        expect(button?.querySelector(".bx-spin")).toBeNull();
        expect(toast.showMessage).toHaveBeenCalledExactlyOnceWith(
            "ocr.no_text_recognized", expect.any(Number), expect.any(String));
        expect(toast.showPersistent).not.toHaveBeenCalled();
    });

    it("copies the text", async () => {
        await open();
        await press("info.copy_to_clipboard");
        expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith("scanned text");
    });
});
