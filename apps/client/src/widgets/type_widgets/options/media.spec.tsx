import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The images card: everything that happens to an image on its way in, compression included — the
 * tool's own rows, driving the options that govern every image arriving in the database rather than
 * a run the user is watching.
 *
 * What is worth holding here is the wiring, since the rows themselves are tested where they live —
 * that each row reads and writes the option it stands for, that the group hangs off the switch
 * above it, and that the sentences the settings carried before they became rows are still on the
 * page.
 */
const mocks = vi.hoisted(() => ({
    stored: {} as Record<string, string>,
    saved: vi.fn<(name: string, value: string) => void>(),
    standalone: false,
    /** How the batch run reports itself, read again on every poll. */
    progress: { inProgress: false, total: 0, processed: 0, failed: 0, percentage: 0 },
    /** Whether asking for a run is accepted at all. */
    startResult: { success: true } as { success: boolean; message?: string },
    showMessage: vi.fn(),
    showError: vi.fn()
}));

// Replacing the shared server mock means also answering what the modules pulled in alongside the
// page ask for on import — the keyboard actions, which expect a list.
vi.mock("../../../services/server", () => ({
    default: {
        get: async (url: string) => {
            if (url === "ocr/batch-progress") return mocks.progress;
            if (url === "keyboard-actions") return [];
            return {};
        },
        post: async (url: string) => (url === "ocr/batch-process" ? mocks.startResult : {})
    }
}));

vi.mock("../../../services/toast", () => ({
    default: { showMessage: mocks.showMessage, showError: mocks.showError }
}));

// `isStandalone` is a const in the target, read here through a getter so a scenario can flip which
// kind of client we are pretending to be. Partial-mock, so the rest of utils stays real.
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    get isStandalone() {
        return mocks.standalone;
    }
}));

// i18next is never initialised for these tests and answers `undefined` until it is, which would
// make every assertion about a description true of any string at all.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
    translationsInitializedPromise: Promise.resolve(),
    initLocale: async () => {},
    getAvailableLocales: () => [],
    getLocaleById: () => null,
    getCurrentLanguage: () => "en"
}));

// A stand-in options store: the page reads through these hooks and writes back through them, so
// this is the whole of what the card touches. Partial-mocked, since sibling components below it
// use other hooks from the same module.
vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useTriliumOption: (name: string) => [ mocks.stored[name], (value: string) => mocks.saved(name, value) ],
    useTriliumOptionBool: (name: string) => [
        mocks.stored[name] === "true",
        (value: boolean) => mocks.saved(name, String(value))
    ],
    useTriliumOptionInt: (name: string) => [
        parseInt(mocks.stored[name] ?? "", 10),
        (value: number) => mocks.saved(name, String(value))
    ]
}));
vi.mock("../../react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/note_context")>()),
    useNoteContext: () => ({ note: undefined })
}));

vi.mock("./components/OptionsPageHeader", () => ({ default: () => <div className="header-stub" /> }));
vi.mock("./components/RelatedSettings", () => ({ default: () => <div className="related-stub" /> }));

import { preloadDropdownPopups } from "../../react/Dropdown";
import MediaSettings from "./media";

beforeAll(() => preloadDropdownPopups());

/** What an untouched install has: everything on, PNGs converted, as automatic shrinking always did. */
const DEFAULTS: Record<string, string> = {
    compressImages: "true",
    imageResize: "true",
    imageMaxWidthHeight: "2000",
    imageJpegHandling: "compress",
    imagePngHandling: "optimize",
    imageJpegQuality: "75",
    imageConversionQuality: "75",
    downloadImagesAutomatically: "true"
};

let host: HTMLElement;

function open(overrides: Record<string, string> = {}) {
    mocks.stored = { ...DEFAULTS, ...overrides };

    void act(() => {
        render(<MediaSettings />, host);
    });
}

/** The card's rows, in the order they are drawn, named by their titles. */
function rowTitles(): (string | undefined)[] {
    return rows().map(titleOf);
}

function rows(): HTMLElement[] {
    return [ ...host.querySelectorAll<HTMLElement>(".media-images .tn-card-section") ];
}

function row(title: string): HTMLElement | undefined {
    return rows().find((candidate) => titleOf(candidate) === title);
}

/**
 * What a row is called, whichever of the two kinds it is: the page's own option rows carry the
 * sentence inside the label, so the title is the text ahead of it, where the compression tool's
 * rows keep the title in an element of its own.
 */
function titleOf(row: Element): string | undefined {
    const label = row.querySelector(".tn-card-option-label");

    return label
        ? label.childNodes[0]?.textContent ?? undefined
        : row.querySelector(".tn-card-option-title")?.textContent ?? undefined;
}

/** The sentence beneath a row's title. Both kinds of row are built on the same option row now. */
function describes(title: string): string | undefined {
    return rowOrFail(title).querySelector(".tn-card-option-description")?.textContent ?? undefined;
}

function rowOrFail(title: string): HTMLElement {
    const found = row(title);
    if (!found) {
        throw new Error(`No row titled "${title}".`);
    }

    return found;
}

/** Opens a row's choice menu and runs the entry with the given label. */
async function choose(title: string, label: string) {
    await act(async () => {
        rowOrFail(title).querySelector<HTMLButtonElement>(".dropdown > button")?.click();
    });
    const entry = [ ...document.body.querySelectorAll<HTMLElement>(".image-compression-choice-menu li.dropdown-item") ]
        .find((candidate) => candidate.textContent?.trim().startsWith(label));
    expect(entry).toBeDefined();

    await act(async () => {
        entry?.click();
    });
}

beforeEach(() => {
    mocks.standalone = false;
    mocks.progress = { inProgress: false, total: 0, processed: 0, failed: 0, percentage: 0 };
    mocks.startResult = { success: true };
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
    vi.clearAllMocks();
});

describe("the images card", () => {
    it("hangs the whole group off its switch, nesting what qualifies each choice", () => {
        open();

        // What an untouched install shows, in order: fetching a referenced image at all, then the
        // switch over what is done to the ones that arrive, scaling with its bound, and one
        // exclusive choice per format. Recompressing a JPEG brings a quality with it; optimizing
        // a PNG does not, there being no quality to reducing it to a palette — so only one of the
        // two choices carries a nested row here.
        expect(rowTitles()).toEqual([
            "images.download_images_automatically",
            "images.automatic_image_compression",
            "space_usage.compress_resize",
            "space_usage.compress_max_dimensions",
            "space_usage.compress_jpeg_handling",
            "space_usage.compress_quality",
            "space_usage.compress_png_handling"
        ]);

        // Switched off, the settings are not merely greyed out but gone: there is nothing for them
        // to govern, and a bound sitting there would read as one still in force. What the switch
        // does not govern stays where it was — the card is not the compression alone.
        open({ compressImages: "false" });
        expect(rowTitles()).toEqual([
            "images.download_images_automatically",
            "images.automatic_image_compression"
        ]);
    });

    it("drops a quality that no longer qualifies anything", () => {
        open({ imageJpegHandling: "keep", imagePngHandling: "keep" });

        // Neither format is being re-encoded, so neither quality is in force — and resizing is
        // still on offer, being the one step that reaches an image whatever its encoding.
        expect(rowTitles()).toEqual([
            "images.download_images_automatically",
            "images.automatic_image_compression",
            "space_usage.compress_resize",
            "space_usage.compress_max_dimensions",
            "space_usage.compress_jpeg_handling",
            "space_usage.compress_png_handling"
        ]);

        // And the bound goes with scaling, for the same reason.
        open({ imageResize: "false" });
        expect(rowTitles()).not.toContain("space_usage.compress_max_dimensions");
    });

    it("carries the sentences the settings had before they were rows", () => {
        open();

        expect(describes("images.automatic_image_compression")).toBe("images.enable_image_compression_description");
        expect(describes("space_usage.compress_resize")).toBe("images.max_image_dimensions_description");
        // Both qualities take the same advice, being the same scale read twice.
        expect(describes("space_usage.compress_quality")).toBe("images.jpeg_quality_description");
        // A choice describes each entry in its menu rather than the row.
        expect(describes("space_usage.compress_png_handling")).toBeUndefined();
    });

    it("writes each choice back to the option it stands for", async () => {
        open();

        await choose("space_usage.compress_png_handling", "space_usage.compress_png_optimize");
        expect(mocks.saved).toHaveBeenCalledWith("imagePngHandling", "optimize");

        await choose("space_usage.compress_jpeg_handling", "space_usage.compress_jpeg_keep");
        expect(mocks.saved).toHaveBeenCalledWith("imageJpegHandling", "keep");

        // Each row writes its own and only its own: the settings are separate synced options, not
        // one blob, so a client that has never heard of the newer ones still reads the older ones.
        expect(mocks.saved.mock.calls.map(([ name ]) => name)).toEqual([ "imagePngHandling", "imageJpegHandling" ]);
    });
});

describe("the figures of the compression", () => {
    it("are each written to the option of their own row", () => {
        open({ imagePngHandling: "jpeg", imageJpegQuality: "60", imageConversionQuality: "90" });
        const change = (
            input: HTMLInputElement | null | undefined, value: string, type: string
        ) => {
            if (!input) throw new Error("The row has no box.");
            act(() => {
                input.value = value;
                input.dispatchEvent(new Event(type, { bubbles: true }));
            });
        };
        const toggle = rowOrFail("space_usage.compress_resize")
            .querySelector<HTMLInputElement>("input.switch-toggle");
        act(() => void toggle?.dispatchEvent(new Event("input", { bubbles: true })));
        expect(mocks.saved.mock.calls).toEqual([ [ "imageResize", "false" ] ]);

        mocks.saved.mockClear();
        const bound = rowOrFail("space_usage.compress_max_dimensions")
            .querySelector<HTMLInputElement>("input");
        change(bound, "1200", "input");
        change(bound, "1200", "change");
        expect(new Set(mocks.saved.mock.calls.map((call) => call.join("=")))).toEqual(
            new Set([ "imageMaxWidthHeight=1200" ]));

        mocks.saved.mockClear();
        const sliders = [
            ...host.querySelectorAll<HTMLInputElement>(".media-images input[type='range']")
        ];
        expect(sliders.map((slider) => slider.value)).toEqual([ "60", "90" ]);
        change(sliders[0], "70", "input");
        change(sliders[1], "85", "input");
        expect(mocks.saved.mock.calls)
            .toEqual([ [ "imageJpegQuality", "70" ], [ "imageConversionQuality", "85" ] ]);
    });
});

describe("the OCR card", () => {
    // Extracting text needs the engine the server holds. A standalone client reads OCR text that was
    // extracted elsewhere and synced to it, so the settings governing extraction stay — they are
    // synced options, read by whichever server does the work — but the button that would run it here
    // goes, rather than answering a press with a 404.
    it("offers batch processing only where OCR can actually run", () => {
        open();
        expect(host.querySelector(".media-batch-ocr")).not.toBeNull();
        expect(host.querySelector(".media-ocr .tn-card-option")).not.toBeNull();

        render(null, host);
        mocks.standalone = true;
        open();
        expect(host.querySelector(".media-batch-ocr")).toBeNull();
        // The card itself stays: its two settings govern the extraction wherever it happens.
        expect(host.querySelector(".media-ocr .tn-card-option")).not.toBeNull();
    });

    it("hides the engine and provider settings in standalone, where OCR never runs", () => {
        const ocrTitles = () => [ ...host.querySelectorAll<HTMLElement>(".media-ocr .tn-card-section") ]
            .map(section => section.querySelector(".tn-card-option-label")?.childNodes[0]?.textContent ?? undefined);

        open({ ocrEngine: "paddle-hosted" });
        expect(ocrTitles()).toContain("images.ocr_engine");
        expect(ocrTitles()).toContain("images.ocr_paddle_access_token");

        render(null, host);
        mocks.standalone = true;
        open({ ocrEngine: "paddle-hosted" });

        // Device-only engine settings would configure nothing here; the synced
        // settings that govern extraction wherever it happens stay.
        expect(ocrTitles()).not.toContain("images.ocr_engine");
        expect(ocrTitles()).not.toContain("images.ocr_paddle_access_token");
        expect(host.querySelector(".media-ocr .tn-card-option")).not.toBeNull();
    });
});

/**
 * Running OCR over everything already stored. The run belongs to the server, so the page's part is
 * asking for it and then reporting what it hears back — polled, because there is nothing pushed.
 */
describe("processing every image at once", () => {
    const startButton = () => host.querySelector<HTMLButtonElement>("button[name='batch-ocr-start-button']");
    const progressBar = () => host.querySelector(".media-batch-ocr-progress");

    /** Presses the button and lets the request and its first poll settle. */
    async function start() {
        await act(async () => startButton()?.click());
        await act(async () => {});
    }

    it("swaps the button for a bar once a run is under way", async () => {
        mocks.progress = { inProgress: true, total: 10, processed: 3, failed: 0, percentage: 30 };
        open();
        await start();

        expect(startButton()).toBeNull();
        expect(progressBar()).not.toBeNull();
    });

    it("puts the button back and says what the run came to, once it is over", async () => {
        mocks.progress = { inProgress: false, total: 4, processed: 4, failed: 0, percentage: 100 };
        open();
        await start();

        expect(progressBar()).toBeNull();
        expect(startButton()).not.toBeNull();
        expect(mocks.showMessage).toHaveBeenCalledWith(expect.stringContaining("images.batch_ocr_completed"));
    });

    it("reports a run that finished with failures as a failure, not as a success", async () => {
        mocks.progress = { inProgress: false, total: 4, processed: 3, failed: 1, percentage: 100 };
        open();
        await start();

        expect(mocks.showError).toHaveBeenCalledWith(expect.stringContaining("images.batch_ocr_completed_with_failures"));
    });

    it("says why when the server will not start one at all", async () => {
        mocks.startResult = { success: false, message: "no engine" };
        open();
        await start();

        expect(mocks.showError).toHaveBeenCalledWith("no engine");
        expect(progressBar()).toBeNull();

        mocks.startResult = { success: false };
        await start();
        expect(mocks.showError)
            .toHaveBeenLastCalledWith("images.batch_ocr_error {\"error\":\"Unknown\"}");
    });
});
