import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock Tesseract.js so no real OCR model is ever loaded.
const mockWorker = {
    recognize: vi.fn(),
    terminate: vi.fn().mockResolvedValue(undefined)
};

const mockTesseract = {
    createWorker: vi.fn()
};

vi.mock("tesseract.js", () => ({
    default: mockTesseract
}));

// Avoid touching the real filesystem for the worker cache directory.
const mockFs = {
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
};

vi.mock("fs", () => ({
    default: mockFs
}));

vi.mock("../data_dir.js", () => ({
    default: {
        OCR_CACHE_DIR: "/tmp/trilium-ocr-test-cache"
    }
}));

const mockOptions = {
    getOption: vi.fn()
};

const mockLog = {
    info: vi.fn(),
    error: vi.fn()
};

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        options: mockOptions,
        getLog: () => mockLog
    };
});

// A fresh singleton is imported per test so worker state never leaks between them.
let recognizer: typeof import("./tesseract_recognizer.js").default;

beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    mockOptions.getOption.mockReturnValue("0");
    mockTesseract.createWorker.mockResolvedValue(mockWorker);
    recognizer = (await import("./tesseract_recognizer.js")).default;
});

afterEach(() => {
    vi.restoreAllMocks();
});

const image = Buffer.from("fake-image");

/**
 * A recognition result in the shape tesseract.js actually answers with when the `blocks` output
 * format is requested: the words are nested under blocks → paragraphs → lines, and there is no
 * top-level `words` array to read them from.
 */
function pageWithLines(confidence: number, lines: [ text: string, confidence: number ][][]) {
    return {
        text: lines.map(line => line.map(([ text ]) => text).join(" ")).join("\n"),
        confidence,
        blocks: [ {
            paragraphs: [ {
                lines: lines.map(line => ({
                    text: line.map(([ text ]) => text).join(" "),
                    words: line.map(([ text, wordConfidence ]) => ({ text, confidence: wordConfidence }))
                }))
            } ]
        } ]
    };
}

/** What a recognition with no readable text answers with: text, a score, and `blocks: null`. */
function pageWithoutBlocks(text: string, confidence: number) {
    return { text, confidence, blocks: null };
}

describe("TesseractRecognizer", () => {
    it("recognizes text and reports overall confidence when no threshold is set", async () => {
        mockWorker.recognize.mockResolvedValue({
            data: pageWithoutBlocks("  hello world  ", 88)
        });

        const result = await recognizer.recognize(image, "eng");

        expect(result.text).toBe("hello world");
        expect(result.confidence).toBeCloseTo(0.88);
        expect(mockTesseract.createWorker).toHaveBeenCalledWith(
            "eng",
            1,
            expect.objectContaining({ cachePath: "/tmp/trilium-ocr-test-cache" })
        );
    });

    it("spawns the bundled worker when the build placed one beside the bundle", async () => {
        mockWorker.recognize.mockResolvedValue({ data: pageWithoutBlocks("text", 90) });

        mockFs.existsSync.mockReturnValue(true);
        await recognizer.recognize(image, "eng");
        const bundledConfig = mockTesseract.createWorker.mock.calls[0][2];
        expect(mockFs.existsSync).toHaveBeenCalledWith(expect.stringMatching(/tesseract_worker\.cjs$/));
        expect(bundledConfig.workerPath).toMatch(/tesseract_worker\.cjs$/);

        // From source there is no bundle, and an explicit `workerPath: undefined` would override
        // the default tesseract.js resolves inside its own package.
        mockFs.existsSync.mockReturnValue(false);
        await recognizer.recognize(image, "ron");
        const sourceConfig = mockTesseract.createWorker.mock.calls[1][2];
        expect(sourceConfig).not.toHaveProperty("workerPath");
    });

    it("asks tesseract for the per-word breakdown the confidence filter needs", async () => {
        mockWorker.recognize.mockResolvedValue({ data: pageWithLines(80, [ [ [ "x", 80 ] ] ]) });

        await recognizer.recognize(image, "eng");

        // Without this output format the result carries the plain text alone, and every image is
        // judged by its mean confidence instead of word by word.
        expect(mockWorker.recognize).toHaveBeenCalledWith(image, {}, { blocks: true });
    });

    it("reuses the worker for the same language and recreates it when the language changes", async () => {
        mockWorker.recognize.mockResolvedValue({
            data: pageWithLines(50, [ [ [ "a", 50 ] ] ])
        });

        await recognizer.recognize(image, "eng");
        await recognizer.recognize(image, "eng");
        expect(mockTesseract.createWorker).toHaveBeenCalledTimes(1);
        expect(mockWorker.terminate).not.toHaveBeenCalled();

        await recognizer.recognize(image, "deu");
        expect(mockWorker.terminate).toHaveBeenCalledTimes(1);
        expect(mockTesseract.createWorker).toHaveBeenCalledTimes(2);
    });

    it("serializes overlapping calls so a language switch cannot tear down an in-flight worker", async () => {
        // Hold the first recognition open so the second call is issued while it runs.
        let releaseFirst: (value: unknown) => void = () => {};
        const firstRecognition = new Promise((resolve) => { releaseFirst = resolve; });
        mockWorker.recognize
            .mockReturnValueOnce(firstRecognition)
            .mockResolvedValue({ data: pageWithLines(50, [ [ [ "second", 50 ] ] ]) });

        const p1 = recognizer.recognize(image, "eng");
        const p2 = recognizer.recognize(image, "deu");

        // Let microtasks settle while the first job is still running.
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The second (different-language) job must not have started: no second worker
        // was created and the in-flight worker was not terminated mid-recognition.
        expect(mockTesseract.createWorker).toHaveBeenCalledTimes(1);
        expect(mockWorker.terminate).not.toHaveBeenCalled();

        releaseFirst({ data: pageWithLines(50, [ [ [ "first", 50 ] ] ]) });
        const [r1, r2] = await Promise.all([p1, p2]);

        expect(r1.text).toBe("first");
        expect(r2.text).toBe("second");
        // Only after the first job finished did the language switch tear down and rebuild.
        expect(mockWorker.terminate).toHaveBeenCalledTimes(1);
        expect(mockTesseract.createWorker).toHaveBeenCalledTimes(2);
    });

    it("moves on to the next image when the worker of a language cannot be set up", async () => {
        // tesseract.js reports the failure of a download to its error handler alone, and its promise never settles.
        const terminate = vi.fn(async () => 0);
        mockTesseract.createWorker.mockImplementationOnce((_language, _oem, config) => {
            process.nextTick(() => process.emit("worker", { terminate } as never));
            setTimeout(() => config.errorHandler("Network error while fetching"), 0);
            return new Promise(() => undefined);
        });
        mockWorker.recognize.mockResolvedValue({ data: pageWithoutBlocks("text", 90) });

        const failed = expect(recognizer.recognize(image, "xyz")).rejects.toThrow(/Network error/);
        const next = recognizer.recognize(image, "eng");
        await failed;
        expect((await next).text).toBe("text");
        expect(terminate).toHaveBeenCalledTimes(1);

        // The failure of a later job rejects that job alone, and the worker stays.
        mockTesseract.createWorker.mock.calls[1][2].errorHandler("undecodable image");
        await recognizer.recognize(image, "eng");
        expect(mockTesseract.createWorker).toHaveBeenCalledTimes(2);
        expect(terminate).toHaveBeenCalledTimes(1);
    }, 2_000);

    it("gives up on a worker that never answers", async () => {
        vi.useFakeTimers();
        try {
            mockTesseract.createWorker.mockReturnValueOnce(new Promise(() => undefined));
            mockWorker.recognize.mockResolvedValue({ data: pageWithoutBlocks("text", 90) });
            const failed = expect(recognizer.recognize(image, "eng")).rejects.toThrow(/did not start/);
            const next = recognizer.recognize(image, "eng");
            await vi.advanceTimersByTimeAsync(10 * 60_000);
            await failed;
            expect((await next).text).toBe("text");
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    }, 2_000);

    it("invokes the recognizing-text logger callback", async () => {
        mockWorker.recognize.mockResolvedValue({
            data: pageWithLines(50, [ [ [ "a", 50 ] ] ])
        });

        await recognizer.recognize(image, "eng");

        const config = mockTesseract.createWorker.mock.calls[0][2];
        config.logger({ status: "recognizing text", progress: 0.5 });
        config.logger({ status: "loading", progress: 0.1 });

        expect(mockLog.info).toHaveBeenCalledWith(
            expect.stringContaining("OCR progress")
        );
    });

    it("passes an errorHandler that logs worker errors instead of rethrowing them", async () => {
        mockWorker.recognize.mockResolvedValue({
            data: pageWithLines(50, [ [ [ "a", 50 ] ] ])
        });

        await recognizer.recognize(image, "eng");

        // Without an errorHandler, tesseract.js turns job failures into uncaught
        // exceptions, which surface as Electron's "JavaScript error" dialog (#9754).
        const config = mockTesseract.createWorker.mock.calls[0][2];
        expect(() => config.errorHandler("Error attempting to read image.")).not.toThrow();
        expect(mockLog.error).toHaveBeenCalledWith(
            "Tesseract worker error: Error attempting to read image."
        );
    });

    it("propagates recognition errors to the caller", async () => {
        mockWorker.recognize.mockRejectedValue(new Error("recognize failed"));

        await expect(recognizer.recognize(image, "eng")).rejects.toThrow("recognize failed");
    });

    describe("confidence filtering", () => {
        it("keeps the words above the threshold on the lines they were read on", async () => {
            mockOptions.getOption.mockReturnValue("0.8");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithLines(70, [
                    [ [ "good", 90 ], [ "bad", 50 ] ],
                    [ [ "also", 95 ], [ "good", 85 ] ]
                ])
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("good\nalso good");
            expect(result.confidence).toBeCloseTo((0.9 + 0.95 + 0.85) / 3);
        });

        it("keeps well-read words on an image whose mean confidence is below the threshold", async () => {
            // The mean is dragged under the line by the marks Tesseract misread as text, which is
            // exactly what the per-word filter is for — judging the image by that mean instead
            // would throw away every word on it.
            mockOptions.getOption.mockReturnValue("0.75");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithLines(60, [ [ [ "Invoice", 96 ], [ "®", 0 ], [ "total", 94 ] ] ])
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("Invoice total");
        });

        it("leaves no blank line where every word of one was dropped", async () => {
            mockOptions.getOption.mockReturnValue("0.8");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithLines(70, [
                    [ [ "kept", 90 ] ],
                    [ [ "noise", 10 ] ],
                    [ [ "also-kept", 90 ] ]
                ])
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("kept\nalso-kept");
        });

        it("reads past blocks, paragraphs and lines that carry nothing beneath them", async () => {
            mockOptions.getOption.mockReturnValue("0.5");
            mockWorker.recognize.mockResolvedValue({
                data: {
                    text: "word",
                    confidence: 90,
                    blocks: [
                        { paragraphs: null },
                        { paragraphs: [
                            { lines: null },
                            { lines: [
                                { text: "", words: null },
                                { text: "word", words: [ { text: "word", confidence: 90 } ] }
                            ] }
                        ] }
                    ]
                }
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("word");
            expect(result.confidence).toBeCloseTo(0.9);
            expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining("1 words kept out of 1 total words"));
        });

        it("returns empty text and no confidence when no word passes the threshold", async () => {
            mockOptions.getOption.mockReturnValue("0.99");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithLines(10, [ [ [ "low", 10 ] ] ])
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("");
            expect(result.confidence).toBe(0);
        });

        it("falls back to overall confidence when nothing was broken down into words", async () => {
            mockOptions.getOption.mockReturnValue("0.5");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithoutBlocks("  whole text  ", 80)
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("whole text");
            expect(result.confidence).toBeCloseTo(0.8);
        });

        it("drops all text via the fallback when overall confidence is too low", async () => {
            mockOptions.getOption.mockReturnValue("0.9");
            mockWorker.recognize.mockResolvedValue({
                data: pageWithoutBlocks("whole text", 40)
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("");
            expect(result.confidence).toBeCloseTo(0.4);
            expect(mockLog.info).toHaveBeenCalledWith(
                expect.stringContaining("Entire text filtered out")
            );
        });

        it("defaults the threshold to 0 when the option is null", async () => {
            mockOptions.getOption.mockReturnValue(null);
            mockWorker.recognize.mockResolvedValue({
                data: pageWithLines(30, [ [ [ "kept", 30 ] ] ])
            });

            const result = await recognizer.recognize(image, "eng");

            expect(result.text).toBe("kept");
        });
    });
});
