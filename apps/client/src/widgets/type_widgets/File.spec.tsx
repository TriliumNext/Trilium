import { XLSX_MIME } from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const showCodeBlock = vi.fn(async (_code: HTMLElement, _view: { mime: string }) => {});
vi.mock("../../services/syntax_highlight", () => ({ showCodeBlock }));

vi.mock("../../services/clipboard_ext", () => ({ copyTextWithToast: vi.fn() }));

// ActionButton drags in tooltips and command wiring that are irrelevant here.
vi.mock("../react/ActionButton", () => ({ default: () => <button class="code-block-copy" /> }));

// Stub the sibling previews (and the blob hook they feed on) so their service imports stay out of
// the module graph; the markers let FileTypeWidget's mime routing be asserted without rendering them.
vi.mock("../react/hooks/note", () => ({
    useNoteBlob: vi.fn(() => null)
}));
vi.mock("./file/MediaPreview", () => ({ default: () => <div class="media-preview-stub" /> }));
vi.mock("./file/FontPreview", () => ({ default: () => <div class="font-preview-stub" /> }));
vi.mock("./file/Office", () => ({ default: () => <div class="office-preview-stub" /> }));
vi.mock("./file/Pdf", () => ({ default: () => <div class="pdf-preview-stub" /> }));
vi.mock("./file/GpxPreview", () => ({
    default: ({ blob }: { blob?: { content: string } }) =>
        <div class="gpx-preview-stub">{blob?.content}</div>
}));
const spreadsheetProps = vi.hoisted(() => [] as { onError: () => void; isVisible?: boolean }[]);
vi.mock("./spreadsheet/Spreadsheet", () => ({
    SpreadsheetFile: (props: { onError: () => void; isVisible?: boolean }) => {
        spreadsheetProps.push(props);
        return <div class="spreadsheet-file-stub" />;
    }
}));

const { useNoteBlob } = await import("../react/hooks/note");
const { default: FileTypeWidget, TextPreview } = await import("./File");

let container: HTMLDivElement;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
});

afterEach(() => {
    render(null, container);
    container.remove();
    vi.clearAllMocks();
});

/** The MIME type of each code block that was shown. */
function getShownMimes() {
    return showCodeBlock.mock.calls.map(([ , view ]) => view.mime);
}

describe("FileTypeWidget", () => {
    const mount = (mime: string, noteContext?: unknown) => {
        const props = { note: { noteId: "note1", mime }, noteContext } as unknown as Parameters<typeof FileTypeWidget>[0];
        render(<FileTypeWidget {...props} />, container);
    };

    it("previews text content through TextPreview, colored by the note's mime", () => {
        vi.mocked(useNoteBlob).mockReturnValue({ content: "<ink/>" } as ReturnType<typeof useNoteBlob>);
        mount("application/inkml+xml");

        expect(container.querySelector("pre.file-preview-content > code")?.textContent).toBe("<ink/>");
        // The mime reached TextPreview: the +xml suffix resolves to the base XML syntax.
        expect(getShownMimes()).toEqual([ "text/xml" ]);
    });

    it("routes non-text blobs by mime: PDF, media, fonts, and a no-preview fallback", () => {
        // mockReturnValue outlives clearAllMocks, so drop the previous test's text blob explicitly.
        vi.mocked(useNoteBlob).mockReturnValue(null);

        // PDF renders only when a note context is available to hand down.
        mount("application/pdf", {});
        expect(container.querySelector(".pdf-preview-stub")).not.toBeNull();

        mount("video/mp4");
        expect(container.querySelector(".media-preview-stub")).not.toBeNull();
        mount("audio/mpeg");
        expect(container.querySelector(".media-preview-stub")).not.toBeNull();

        mount("font/woff2");
        expect(container.querySelector(".font-preview-stub")).not.toBeNull();
        // EOT is a font the engine will not load, so it keeps the fallback.
        mount("application/vnd.ms-fontobject");
        expect(container.querySelector(".font-preview-stub")).toBeNull();
        expect(container.querySelector(".alert")).not.toBeNull();

        mount("application/octet-stream");
        expect(container.querySelector(".media-preview-stub")).toBeNull();
        expect(container.querySelector(".alert")).not.toBeNull();
    });

    it("draws a GPX track on its map instead of as the text it also is", () => {
        vi.mocked(useNoteBlob)
            .mockReturnValue({ content: "<gpx/>" } as ReturnType<typeof useNoteBlob>);
        mount("application/gpx+xml");
        expect(container.querySelector(".gpx-preview-stub")?.textContent).toBe("<gpx/>");
        expect(container.querySelector("pre.file-preview-content")).toBeNull();

        mount("application/xml");
        expect(container.querySelector(".gpx-preview-stub")).toBeNull();
        expect(container.querySelector("pre.file-preview-content")).not.toBeNull();
    });

    it("routes office documents to OfficePreview without fetching the blob", () => {
        vi.mocked(useNoteBlob).mockReturnValue(null);

        mount("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        expect(container.querySelector(".office-preview-stub")).not.toBeNull();
        // The preview is server-rendered — fetching the blob would download the file twice.
        expect(vi.mocked(useNoteBlob).mock.calls[0][0]).toBeNull();
    });

    it("shows an XLSX workbook in the read-only spreadsheet, and the HTML preview if it is none", async () => {
        vi.mocked(useNoteBlob).mockReturnValue(null);

        mount("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        await vi.waitFor(() => expect(container.querySelector(".spreadsheet-file-stub")).not.toBeNull());
        expect(container.querySelector(".office-preview-stub")).toBeNull();
        expect(vi.mocked(useNoteBlob).mock.calls[0][0]).toBeNull();

        await act(async () => spreadsheetProps.at(-1)?.onError());
        expect(container.querySelector(".office-preview-stub")).not.toBeNull();
        expect(container.querySelector(".spreadsheet-file-stub")).toBeNull();
    });

    it("tells the spreadsheet whether it shows", async () => {
        vi.mocked(useNoteBlob).mockReturnValue(null);
        for (const isVisible of [ false, true ]) {
            await showWorkbook("blob1", isVisible);
            await vi.waitFor(() => expect(spreadsheetProps.at(-1)?.isVisible).toBe(isVisible));
        }
    });

    it("tries the spreadsheet again once the failed workbook's content changes", async () => {
        vi.mocked(useNoteBlob).mockReturnValue(null);
        await showWorkbook("blob1");
        await vi.waitFor(() => expect(container.querySelector(".spreadsheet-file-stub")).not.toBeNull());

        await act(async () => spreadsheetProps.at(-1)?.onError());
        expect(container.querySelector(".spreadsheet-file-stub")).toBeNull();
        await showWorkbook("blob1");
        expect(container.querySelector(".spreadsheet-file-stub")).toBeNull();

        await showWorkbook("blob2");
        expect(container.querySelector(".spreadsheet-file-stub")).not.toBeNull();
    });

    const showWorkbook = (blobId: string, isVisible = true) => act(async () => {
        const props = { note: { noteId: "note1", mime: XLSX_MIME, blobId }, isVisible } as unknown as Parameters<typeof FileTypeWidget>[0];
        render(<FileTypeWidget {...props} />, container);
    });

    it("prefers OfficePreview over the text branch for RTF, whose blob content is a string", () => {
        // text/rtf arrives as string content; without the office check running first it
        // would fall into the blob.content branch and render as raw markup.
        vi.mocked(useNoteBlob).mockReturnValue({ content: "{\\rtf1 raw}" } as ReturnType<typeof useNoteBlob>);

        mount("text/rtf");
        expect(container.querySelector(".office-preview-stub")).not.toBeNull();
        expect(container.querySelector("pre.file-preview-content")).toBeNull();
    });
});

describe("TextPreview", () => {
    it("renders the content as text in a code block, colored by its MIME type", () => {
        render(<TextPreview content={"<p>hello</p>"} mime="text/html" />, container);

        const code = container.querySelector("pre.file-preview-content > code");
        expect(code?.textContent).toBe("<p>hello</p>");
        // Rendered verbatim rather than parsed — no element was created from it.
        expect(container.querySelector("p")).toBeNull();
        expect(getShownMimes()).toEqual([ "text/html" ]);
    });

    it("colors structured-syntax suffixes (+xml, +json) as their base syntax", () => {
        render(<TextPreview content={"<ink/>"} mime="application/inkml+xml" />, container);
        render(null, container);
        render(<TextPreview content={"{}"} mime="application/fhir+json" />, container);
        expect(getShownMimes()).toEqual([ "text/xml", "application/json" ]);
    });

    it("shows content without a MIME type as plain text", () => {
        render(<TextPreview content={"plain"} />, container);

        expect(container.querySelector("pre.file-preview-content > code")?.textContent).toBe("plain");
        expect(getShownMimes()).toEqual([ "text/plain" ]);
    });

    it("truncates oversized content, shows the size warning and drops the copy button", () => {
        render(<TextPreview content={"x".repeat(6000)} mime="text/plain" />, container);

        expect(container.querySelector("pre.file-preview-content > code")?.textContent).toHaveLength(5000);
        expect(container.querySelector(".alert")).not.toBeNull();
        // Copying only the visible half of the file would read as copying all of it.
        expect(container.querySelector(".code-block-copy")).toBeNull();
    });

    it("shows the copy button when the content fits the preview", () => {
        render(<TextPreview content={"short"} mime="text/plain" />, container);

        expect(container.querySelector(".alert")).toBeNull();
        expect(container.querySelector(".code-block-copy")).not.toBeNull();
    });
});
