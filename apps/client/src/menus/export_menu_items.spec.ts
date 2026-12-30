import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context";
import froca from "../services/froca";
import { buildNote } from "../test/easy-froca";
import type { MenuCommandItem, MenuItem } from "./context_menu";
import { buildExportMenuItems, getPngScale } from "./export_menu_items";

const mocks = vi.hoisted(() => ({
    download: vi.fn(),
    downloadFileNote: vi.fn(),
    exportSubtreeToFile: vi.fn(async () => undefined),
    isElectron: vi.fn(() => false),
    triggerCommand: vi.fn(),
    triggerEvent: vi.fn(),
    downloadSvg: vi.fn(),
    downloadSvgAsPng: vi.fn(async () => undefined),
    showError: vi.fn(),
    renderMermaidSvg: vi.fn(async (source: string) => `<svg>${source}</svg>`),
    renderSavedCanvasExport: vi.fn(async (): Promise<string | undefined> => "<svg>canvas</svg>"),
    renderHandwritingExport: vi.fn(async (content: string) => `<svg>${content}</svg>`),
    downloadSpreadsheetAsXlsx: vi.fn(),
    downloadSpreadsheetAsCsv: vi.fn(async () => undefined),
    activeContext: null as { ntxId: string; note: { noteId: string } } | null
}));

vi.mock("../services/toast", () => ({ default: { showError: mocks.showError } }));

vi.mock("../components/app_context", () => ({
    default: {
        triggerCommand: mocks.triggerCommand,
        triggerEvent: mocks.triggerEvent,
        tabManager: { getActiveContext: () => mocks.activeContext }
    }
}));

vi.mock("../services/mermaid", () => ({ renderMermaidSvg: mocks.renderMermaidSvg }));
vi.mock("../widgets/type_widgets/spreadsheet/export", () => ({
    downloadSpreadsheetAsXlsx: mocks.downloadSpreadsheetAsXlsx,
    downloadSpreadsheetAsCsv: mocks.downloadSpreadsheetAsCsv
}));

vi.mock("../widgets/type_widgets/canvas/persistence", () => ({
    renderSavedCanvasExport: mocks.renderSavedCanvasExport
}));
vi.mock("../widgets/type_widgets/handwriting/handwriting_export", () => ({
    renderHandwritingExport: mocks.renderHandwritingExport
}));

vi.mock("../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../plugins/plugins", () => ({
    getPluginNoteTypeManifest: (mime: string) => ({
        "text/vnd.abc": { mime, title: "Music Sheet", extensions: [ "abc" ] },
        "text/vnd.widget": { mime, title: "Widget" }
    })[mime],
    isPluginNoteTypeDrawn: (mime: string) => mime === "text/vnd.abc",
    isPluginNoteTypePrintable: () => false
}));
vi.mock("../services/open", () => ({
    downloadFileNote: mocks.downloadFileNote,
    default: {
        download: mocks.download,
        getUrlForDownload: (url: string) => `/download/${url}`
    }
}));
vi.mock("../services/utils", async (importOriginal) => {
    const original = await importOriginal<typeof import("../services/utils")>();
    return {
        ...original,
        default: {
            ...original.default,
            isElectron: () => mocks.isElectron(),
            randomString: () => "task",
            downloadSvg: mocks.downloadSvg,
            downloadSvgAsPng: mocks.downloadSvgAsPng
        }
    };
});

beforeEach(() => {
    mocks.isElectron.mockReturnValue(false);
    mocks.activeContext = null;
    buildNote({
        id: "exportParent", title: "Parent", children: [ {
            id: "exportChild", title: "Child", children: [
                { id: "exportLeaf", title: "Leaf" },
                { id: "exportDiagram", title: "Diagram", type: "mermaid", mime: "text/vnd.mermaid" },
                { id: "exportMindMap", title: "Ideas", type: "mindMap", mime: "application/json" },
                { id: "exportCanvas", title: "Sketch", type: "canvas", mime: "application/json" },
                {
                    id: "exportInk", title: "Notes", type: "code",
                    mime: "application/vnd.triliumnotes.handwriting+json"
                },
                { id: "exportSheet", title: "Budget", type: "spreadsheet", mime: "text/x-spreadsheet" },
                { id: "exportRelations", title: "Relations", type: "relationMap", mime: "application/json" },
                { id: "exportChat", title: "Planning", type: "llmChat", mime: "application/json" },
                { id: "exportPhoto", title: "Cat.png", type: "image", mime: "image/png" },
                { id: "exportReport", title: "Report.pdf", type: "file", mime: "application/pdf" },
                {
                    id: "exportAlbum", title: "Album.jpg", type: "image", mime: "image/jpeg",
                    children: [ { id: "exportAlbumChild", title: "Child" } ]
                },
                { id: "exportDoc", title: "Doc", type: "doc" },
                { id: "exportTune", title: "Tune", type: "plugin", mime: "text/vnd.abc" },
                { id: "exportWidget", title: "Widget", type: "plugin", mime: "text/vnd.widget" },
                {
                    id: "exportSearch", title: "Search", type: "search", "#searchString": "budget",
                    children: [ { id: "exportSearchResult", title: "Result" } ]
                },
                { id: "exportGallery", title: "Gallery", type: "book", "#viewType": "grid" },
                { id: "exportSlides", title: "Slides", type: "book", "#viewType": "presentation" },
                { id: "exportSite", title: "Site", type: "webView" },
                { id: "exportGraph", title: "Graph", type: "noteMap" },
                {
                    id: "exportGraphs", title: "Graphs", type: "noteMap",
                    children: [ { id: "exportGraphChild", title: "Child" } ]
                },
                { id: "exportScriptView", title: "View", type: "render", "~renderNote": "exportLeaf" },
                { id: "exportEmptyView", title: "Empty view", type: "render" },
                { id: "exportScript", title: "Script", type: "code", mime: "text/x-python" },
                {
                    id: "exportModule", title: "Module", type: "code", mime: "text/x-python",
                    children: [ { id: "exportModuleChild", title: "Child" } ]
                }
            ]
        } ]
    });
    window.electronApi = {
        nativeExport: { exportSubtreeToFile: mocks.exportSubtreeToFile }
    } as unknown as typeof window.electronApi;
});

afterEach(() => {
    vi.clearAllMocks();
    window.electronApi = undefined;
});

describe("buildExportMenuItems", () => {
    it("for a note with children, lists the subtree formats, then the single-note ones", () => {
        const item = menuFor("exportParent/exportChild", false);
        expect(item).toMatchObject({
            title: "export.export", uiIcon: "bx bx-export", enabled: false
        });
        expect(item.items?.map(describeRow)).toStrictEqual([
            "header:export.export_type_subtree",
            "export.format_html_name .zip (export.subtree_html_tooltip)",
            "export.format_markdown_name .zip",
            "export.format_share_name .zip (export.share_tooltip)",
            "export.format_opml_name .opml (export.opml_tooltip)",
            "separator",
            "header:export.export_type_single",
            "export.format_html_name .html (export.single_html_tooltip)",
            "export.format_markdown_name .md",
            "export.format_docx_name .docx (export.docx_tooltip) [note_types.beta-feature]"
        ]);
    });

    it("for a text note without children, offers a ZIP archive alongside the single-note formats", async () => {
        const rows = menuFor("exportChild/exportLeaf").items ?? [];
        expect(rows.map(describeRow)).toStrictEqual([
            "export.format_html_name .html (export.single_html_tooltip)",
            "export.format_markdown_name .md",
            "export.format_docx_name .docx (export.docx_tooltip) [note_types.beta-feature]",
            "export.format_html_archive_name .zip (export.html_archive_tooltip)"
        ]);

        await pick(rows[1] as MenuCommandItem<never>);
        expect(mocks.download).toHaveBeenLastCalledWith(
            "/download/api/branches/exportChild_exportLeaf/export/single/markdown/task");
        await pick(rows[2] as MenuCommandItem<never>);
        expect(mocks.download).toHaveBeenLastCalledWith(
            "/download/api/branches/exportChild_exportLeaf/export/single/docx/task");
        await pick(rows[3] as MenuCommandItem<never>);
        expect(mocks.download).toHaveBeenLastCalledWith(
            "/download/api/branches/exportChild_exportLeaf/export/subtree/html/task");
    });

    it("offers the Word document for a text note only", () => {
        expect((menuFor("exportChild/exportDoc").items ?? []).map(describeRow)).toStrictEqual([
            "export.format_html_name .html (export.single_html_tooltip)",
            "export.format_markdown_name .md"
        ]);
    });

    it("offers a note map nothing of its own: a disabled Export alone, its subtree's formats with children", () => {
        expect(itemsFor("exportChild/exportGraph")).toStrictEqual(DISABLED_EXPORT);
        const [ exportItem, ...rest ] = itemsFor("exportChild/exportGraphs");
        expect(rest).toStrictEqual([]);
        expect(("items" in exportItem ? exportItem.items ?? [] : []).map(describeRow)).toStrictEqual([
            "header:export.export_type_subtree",
            "export.format_html_name .zip (export.subtree_html_tooltip)",
            "export.format_markdown_name .zip",
            "export.format_share_name .zip (export.share_tooltip)",
            "export.format_opml_name .opml (export.opml_tooltip)"
        ]);
    });

    it("offers a saved search only a disabled Export, with its results loaded or not, on the desktop too", () => {
        expect(itemsFor("exportChild/exportSearch")).toStrictEqual(DISABLED_EXPORT);
        mocks.isElectron.mockReturnValue(true);
        expect(itemsFor("exportChild/exportSearch")).toStrictEqual(DISABLED_EXPORT);
    });

    it("offers a collection and a web view nothing of their own, but a collection that prints its PDF", () => {
        for (const path of [ "exportChild/exportGallery", "exportChild/exportSlides", "exportChild/exportSite" ]) {
            expect(itemsFor(path), path).toStrictEqual(DISABLED_EXPORT);
        }

        mocks.isElectron.mockReturnValue(true);
        expect(itemsFor("exportChild/exportGallery")).toStrictEqual(DISABLED_EXPORT);
        expect(itemsFor("exportChild/exportSite")).toStrictEqual(DISABLED_EXPORT);
        expect(itemsFor("exportChild/exportSlides").map(describeRow)).toStrictEqual([
            "export.export_as_pdf .pdf (export.pdf_tooltip)"
        ]);
    });

    it("offers a render note only its PDF, on the desktop and with something to render", () => {
        expect(itemsFor("exportChild/exportScriptView")).toStrictEqual(DISABLED_EXPORT);

        mocks.isElectron.mockReturnValue(true);
        expect(itemsFor("exportChild/exportEmptyView")).toStrictEqual(DISABLED_EXPORT);
        expect(itemsFor("exportChild/exportScriptView").map(describeRow)).toStrictEqual([
            "export.export_as_pdf .pdf (export.pdf_tooltip)"
        ]);

        const [ pdfItem ] = itemsFor("exportChild/exportScriptView");
        if ("kind" in pdfItem) throw new Error("expected the PDF item");
        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportScriptView" } };
        pdfItem.handler?.(pdfItem, new MouseEvent("click") as never);
        expect(mocks.triggerCommand).toHaveBeenLastCalledWith("exportAsPdf", { ntxId: "tab1" });
    });

    it("offers a relation map as a download of its file alone, on the desktop too", () => {
        expect(itemsFor("exportChild/exportRelations").map(describeRow)).toStrictEqual([
            "file_properties.download .triliumrelmap"
        ]);
        mocks.isElectron.mockReturnValue(true);
        expect(itemsFor("exportChild/exportRelations").map(describeRow)).toStrictEqual([
            "file_properties.download .triliumrelmap"
        ]);
    });

    it("offers an image or a file as a download of itself, on the desktop too", () => {
        for (const isDesktop of [ false, true ]) {
            mocks.isElectron.mockReturnValue(isDesktop);
            expect(itemsFor("exportChild/exportPhoto").map(describeRow)).toStrictEqual([ "file_properties.download .png" ]);
            expect(itemsFor("exportChild/exportReport").map(describeRow)).toStrictEqual([ "file_properties.download .pdf" ]);
        }

        const [ download ] = itemsFor("exportChild/exportReport");
        if ("kind" in download) throw new Error("expected the download item");
        download.handler?.(download, new MouseEvent("click") as never);
        expect(mocks.downloadFileNote).toHaveBeenCalledWith(froca.getNoteFromCache("exportReport"), null, null);
    });

    it("downloads the PDF the active tab shows through its viewer, which saves pending edits first", () => {
        mocks.activeContext = { ntxId: "ntx-pdf", note: { noteId: "exportReport" } };
        const [ download ] = itemsFor("exportChild/exportReport");
        if ("kind" in download) throw new Error("expected the download item");
        download.handler?.(download, new MouseEvent("click") as never);
        expect(mocks.downloadFileNote).toHaveBeenCalledWith(
            froca.getNoteFromCache("exportReport"), appContext, "ntx-pdf"
        );
    });

    it("lists an image with children under its subtree's formats, named as an image", () => {
        expect((menuFor("exportChild/exportAlbum").items ?? []).map(describeRow).slice(-2)).toStrictEqual([
            "header:export.export_type_single",
            "note_types.image .jpg"
        ]);
    });

    it("offers an AI chat as a download of its file, and beside PDF on the desktop", () => {
        expect(itemsFor("exportChild/exportChat").map(describeRow)).toStrictEqual([
            "file_properties.download .triliumchat"
        ]);
        mocks.isElectron.mockReturnValue(true);
        expect((menuFor("exportChild/exportChat").items ?? []).map(describeRow)).toStrictEqual([
            "note_types.llm-chat .triliumchat",
            "export.format_pdf_name .pdf (export.pdf_tooltip)"
        ]);
    });

    it("offers a code note without children as a download of its file", () => {
        const items = itemsFor("exportChild/exportScript");
        expect(items.map(describeRow)).toStrictEqual([ "file_properties.download .py" ]);

        const [ download ] = items;
        if ("kind" in download) throw new Error("expected the download item");
        download.handler?.(download, new MouseEvent("click") as never);
        expect(mocks.downloadFileNote).toHaveBeenCalledWith(froca.getNoteFromCache("exportScript"), null, null);
        expect(mocks.download).not.toHaveBeenCalled();
    });

    it("offers a code note with children its subtree's formats, then its file named by its language", () => {
        expect((menuFor("exportChild/exportModule").items ?? []).map(describeRow)).toStrictEqual([
            "header:export.export_type_subtree",
            "export.format_html_name .zip (export.subtree_html_tooltip)",
            "export.format_markdown_name .zip",
            "export.format_share_name .zip (export.share_tooltip)",
            "export.format_opml_name .opml (export.opml_tooltip)",
            "separator",
            "header:export.export_type_single",
            "Python .py"
        ]);

        // An imported note can hold code in a language that the app does not know.
        buildNote({ id: "exportOdd", title: "Odd", type: "code", mime: "text/x-odd",
            children: [ { id: "exportOddChild", title: "Child" } ] });
        expect((menuFor("exportOdd").items ?? []).map(describeRow).at(-1))
            .toMatch(/^export\.format_original_name/);
    });

    it("offers a mind map as its file and as SVG and PNG pictures", () => {
        expect((menuFor("exportChild/exportMindMap").items ?? []).map(describeRow)).toStrictEqual([
            "note_types.mind-map .triliummind",
            "SVG .svg (export.svg_tooltip)",
            "PNG .png (export.png_tooltip)"
        ]);
    });

    it("draws a mind map the active tab shows, and any other from the picture its last save wrote", async () => {
        const mindMap = froca.getNoteFromCache("exportMindMap");
        if (!mindMap) throw new Error("expected the mind map");
        const [ , svgRow, pngRow ] = (menuFor("exportChild/exportMindMap").items ?? [])
            .filter((row): row is MenuCommandItem<never> => !("kind" in row));
        const click = (row: MenuCommandItem<never> | undefined) => row?.handler?.(row, new MouseEvent("click") as never);

        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportMindMap" } };
        click(pngRow);
        expect(mocks.triggerEvent).toHaveBeenLastCalledWith("exportPng", { ntxId: "tab1" });
        click(svgRow);
        expect(mocks.triggerEvent).toHaveBeenLastCalledWith("exportSvg", { ntxId: "tab1" });

        mocks.activeContext = null;
        vi.spyOn(mindMap, "getAttachments").mockResolvedValue([
            { title: "mindmap-export.svg", getBlob: async () => ({ content: "<svg/>" }) }
        ] as never);
        click(svgRow);
        await vi.waitFor(() => expect(mocks.downloadSvg).toHaveBeenCalledWith("Ideas", "<svg/>"));
        click(pngRow);
        await vi.waitFor(() => expect(mocks.downloadSvgAsPng).toHaveBeenCalledWith("Ideas", "<svg/>", 2));
        expect(mocks.showError).not.toHaveBeenCalled();

        vi.spyOn(mindMap, "getAttachments").mockResolvedValue([]);
        click(svgRow);
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledWith("svg.export_to_svg"));
    });

    it("offers a plugin note as its file, named by its manifest, and as SVG and PNG where it is drawn as a picture", async () => {
        expect((menuFor("exportChild/exportTune").items ?? []).map(describeRow)).toStrictEqual([
            "Music Sheet .abc",
            "SVG .svg (export.svg_tooltip)",
            "PNG .png (export.png_tooltip)"
        ]);
        // A manifest without extensions downloads the note under its title alone.
        expect(itemsFor("exportChild/exportWidget").map(describeRow)).toStrictEqual([ "file_properties.download undefined" ]);

        const tune = froca.getNoteFromCache("exportTune");
        if (!tune) throw new Error("expected the plugin note");
        vi.spyOn(tune, "getAttachments").mockResolvedValue([
            { title: "mindmap-export.svg", getBlob: async () => ({ content: "<svg>wrong</svg>" }) },
            { title: "plugin-export.svg", getBlob: async () => ({ content: "<svg>tune</svg>" }) }
        ] as never);
        const svgRow = (menuFor("exportChild/exportTune").items ?? [])
            .find((row): row is MenuCommandItem<never> => !("kind" in row) && row.title === "SVG");
        svgRow?.handler?.(svgRow, new MouseEvent("click") as never);
        await vi.waitFor(() => expect(mocks.downloadSvg).toHaveBeenCalledWith("Tune", "<svg>tune</svg>"));
    });

    it("offers a Mermaid diagram and a canvas as their file and as SVG and PNG pictures", () => {
        expect((menuFor("exportChild/exportDiagram").items ?? []).map(describeRow)).toStrictEqual([
            "note_types.mermaid-diagram .mermaid",
            "SVG .svg (export.svg_tooltip)",
            "PNG .png (export.png_tooltip)"
        ]);
        expect((menuFor("exportChild/exportCanvas").items ?? []).map(describeRow)).toStrictEqual([
            "note_types.canvas .excalidraw",
            "SVG .svg (export.svg_tooltip)",
            "PNG .png (export.png_tooltip)"
        ]);
    });

    it("opens the export dialog of a canvas that the active tab shows", () => {
        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportCanvas" } };
        const rows = (menuFor("exportChild/exportCanvas").items ?? [])
            .filter((row): row is MenuCommandItem<never> => !("kind" in row));
        expect(rows.map(describeRow).at(-1))
            .toBe("export.format_image_options_name undefined (export.image_options_tooltip)");

        const imageRow = rows.at(-1);
        imageRow?.handler?.(imageRow, new MouseEvent("click") as never);
        expect(mocks.triggerEvent)
            .toHaveBeenLastCalledWith("showImageExportDialog", { ntxId: "tab1" });

        // A diagram has no export dialog of its own.
        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportDiagram" } };
        expect((menuFor("exportChild/exportDiagram").items ?? []).map(describeRow))
            .not.toContain("export.format_image_options_name undefined (export.image_options_tooltip)");
        mocks.activeContext = null;
    });

    it("draws a diagram no tab shows from its source, and a canvas from its saved scene", async () => {
        const diagram = froca.getNoteFromCache("exportDiagram");
        if (!diagram) throw new Error("expected the diagram");
        vi.spyOn(diagram, "getContent").mockResolvedValue("graph TD; A-->B");
        const pictureRows = (notePath: string) => (menuFor(notePath).items ?? [])
            .filter((row): row is MenuCommandItem<never> => !("kind" in row)).slice(1);
        const click = (row: MenuCommandItem<never> | undefined) => row?.handler?.(row, new MouseEvent("click") as never);

        const [ diagramSvg ] = pictureRows("exportChild/exportDiagram");
        click(diagramSvg);
        await vi.waitFor(() => expect(mocks.downloadSvg).toHaveBeenCalledWith("Diagram", "<svg>graph TD; A-->B</svg>"));

        const [ , canvasPng ] = pictureRows("exportChild/exportCanvas");
        click(canvasPng);
        await vi.waitFor(() => expect(mocks.downloadSvgAsPng).toHaveBeenCalledWith("Sketch", "<svg>canvas</svg>", 2));
        expect(mocks.renderSavedCanvasExport).toHaveBeenCalledWith(froca.getNoteFromCache("exportCanvas"));
        expect(mocks.showError).not.toHaveBeenCalled();

        // An empty canvas has no picture.
        mocks.renderSavedCanvasExport.mockResolvedValueOnce(undefined);
        click(canvasPng);
        await vi.waitFor(() => expect(mocks.showError).toHaveBeenCalledWith("svg.export_to_png"));
    });

    it("offers a handwriting note as its file and as pictures drawn as it prints, open or not", async () => {
        const ink = froca.getNoteFromCache("exportInk");
        if (!ink) throw new Error("expected the handwriting note");
        vi.spyOn(ink, "getContent").mockResolvedValue("ink");
        const rows = (menuFor("exportChild/exportInk").items ?? [])
            .filter((row): row is MenuCommandItem<never> => !("kind" in row));
        expect(rows.map(describeRow)).toStrictEqual([
            "note_types.handwriting .triliumink",
            "SVG .svg (export.svg_tooltip)",
            "PNG .png (export.png_tooltip)"
        ]);

        // The editor has no picture of its own to export, so an open note is drawn too.
        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportInk" } };
        rows[1].handler?.(rows[1], new MouseEvent("click") as never);
        await vi.waitFor(() => expect(mocks.downloadSvg).toHaveBeenCalledWith("Notes", "<svg>ink</svg>"));
        expect(mocks.triggerEvent).not.toHaveBeenCalled();
    });

    it("rasterizes a picture at twice its size, or less to keep the PNG within the canvas limit", () => {
        expect(getPngScale(`<svg width="800" height="600"></svg>`)).toBe(2);
        expect(getPngScale(`<svg width="794" height="16384"></svg>`)).toBe(1);
        expect(getPngScale(`<svg width="100%" height="100%"></svg>`)).toBe(2);
    });

    it("offers a spreadsheet as its file, an Excel workbook and CSV", () => {
        expect((menuFor("exportChild/exportSheet").items ?? []).map(describeRow)).toStrictEqual([
            "note_types.spreadsheet .triliumsheet",
            "export.format_xlsx_name .xlsx",
            "export.format_csv_name .csv (export.csv_tooltip)"
        ]);
    });

    it("exports the spreadsheet the active tab shows, and any other from its stored content", async () => {
        const sheet = froca.getNoteFromCache("exportSheet");
        if (!sheet) throw new Error("expected the spreadsheet");
        vi.spyOn(sheet, "getContent").mockResolvedValue("{\"version\":1}");
        const [ , xlsxRow, csvRow ] = (menuFor("exportChild/exportSheet").items ?? [])
            .filter((row): row is MenuCommandItem<never> => !("kind" in row));
        const click = (row: MenuCommandItem<never> | undefined) => row?.handler?.(row, new MouseEvent("click") as never);

        mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportSheet" } };
        click(csvRow);
        expect(mocks.triggerEvent).toHaveBeenLastCalledWith("exportCsv", { ntxId: "tab1" });
        click(xlsxRow);
        expect(mocks.triggerEvent).toHaveBeenLastCalledWith("exportXlsx", { ntxId: "tab1" });

        mocks.activeContext = null;
        click(xlsxRow);
        await vi.waitFor(() => expect(mocks.downloadSpreadsheetAsXlsx).toHaveBeenCalledWith(sheet));
        click(csvRow);
        await vi.waitFor(() => expect(mocks.downloadSpreadsheetAsCsv).toHaveBeenCalledWith(sheet, "{\"version\":1}"));
    });

    describe("on the desktop", () => {
        beforeEach(() => mocks.isElectron.mockReturnValue(true));

        it("offers a code note as its own format and PDF, under Export", () => {
            const [ item, ...rest ] = itemsFor("exportChild/exportScript");
            expect(rest).toStrictEqual([]);
            expect(item).toMatchObject({ title: "export.export" });
            expect(("items" in item ? item.items ?? [] : []).map(describeRow)).toStrictEqual([
                "Python .py",
                "export.format_pdf_name .pdf (export.pdf_tooltip)"
            ]);
        });

        it("lists the code note's own entries under their heading when it has children", () => {
            expect((menuFor("exportChild/exportModule").items ?? []).map(describeRow).slice(-4)).toStrictEqual([
                "separator",
                "header:export.export_type_single",
                "Python .py",
                "export.format_pdf_name .pdf (export.pdf_tooltip)"
            ]);
        });

        it("adds PDF after a spreadsheet's formats", () => {
            expect((menuFor("exportChild/exportSheet").items ?? []).map(describeRow).at(-1))
                .toBe("export.format_pdf_name .pdf (export.pdf_tooltip)");
        });

        it("adds PDF after a text note's formats, and none to a note that cannot be printed", () => {
            expect((menuFor("exportChild/exportLeaf").items ?? []).map(describeRow).at(-1))
                .toBe("export.format_pdf_name .pdf (export.pdf_tooltip)");
            expect((menuFor("exportChild/exportDoc").items ?? []).map(describeRow)).toStrictEqual([
                "export.format_html_name .html (export.single_html_tooltip)",
                "export.format_markdown_name .md"
            ]);
        });

        it("offers a download alone again for a note it cannot print", () => {
            const script = froca.getNoteFromCache("exportScript");
            if (!script) throw new Error("expected the script note");
            vi.spyOn(script, "isContentAvailable").mockReturnValue(false);
            expect(itemsFor("exportChild/exportScript").map(describeRow)).toStrictEqual([ "file_properties.download .py" ]);
        });

        it("prints the note the active tab shows, and opens any other in the preview, as a PDF", () => {
            const pdfRow = () => {
                const row = (menuFor("exportChild/exportLeaf").items ?? []).at(-1);
                if (!row || "kind" in row) throw new Error("expected the PDF row");
                return row;
            };

            mocks.activeContext = { ntxId: "tab1", note: { noteId: "exportLeaf" } };
            pdfRow().handler?.(pdfRow(), new MouseEvent("click") as never);
            expect(mocks.triggerCommand).toHaveBeenLastCalledWith("exportAsPdf", { ntxId: "tab1" });

            mocks.activeContext = { ntxId: "tab1", note: { noteId: "elsewhere" } };
            pdfRow().handler?.(pdfRow(), new MouseEvent("click") as never);
            expect(mocks.triggerCommand).toHaveBeenLastCalledWith("showPrintPreview", {
                note: froca.getNoteFromCache("exportLeaf"), notePath: "exportChild/exportLeaf", destination: "pdf"
            });
        });
    });

    it("downloads the chosen export of the note's branch", async () => {
        const url = "/download/api/branches/exportParent_exportChild/export";
        const rows = formatRows("exportParent/exportChild");

        await pick(rows[0]);
        expect(mocks.download).toHaveBeenLastCalledWith(`${url}/subtree/html/task`);
        await pick(rows[2]);
        expect(mocks.download).toHaveBeenLastCalledWith(`${url}/subtree/share/task`);
        await pick(rows[5]);
        expect(mocks.download).toHaveBeenLastCalledWith(`${url}/single/markdown/task`);
        expect(mocks.exportSubtreeToFile).not.toHaveBeenCalled();
    });

    it("on desktop, streams a ZIP export to a file and downloads the rest", async () => {
        mocks.isElectron.mockReturnValue(true);
        const rows = formatRows("exportParent/exportChild");

        await pick(rows[1]);
        expect(mocks.exportSubtreeToFile).toHaveBeenCalledWith({
            branchId: "exportParent_exportChild", format: "markdown", title: "Child", taskId: "task"
        });
        expect(mocks.download).not.toHaveBeenCalled();

        await pick(rows[3]);
        await pick(rows[4]);
        expect(mocks.download.mock.calls.map(([ url ]) => url)).toStrictEqual([
            "/download/api/branches/exportParent_exportChild/export/subtree/opml/task",
            "/download/api/branches/exportParent_exportChild/export/single/html/task"
        ]);
    });
});

/** What a note with nothing to export gets: "Export", disabled. */
const DISABLED_EXPORT = [ { title: "export.export", uiIcon: "bx bx-export", enabled: false } ];

/** The export items of the note at the end of `notePath`. */
function itemsFor(notePath: string, enabled?: boolean) {
    const noteId = notePath.split("/").at(-1) ?? "";
    const note = froca.getNoteFromCache(noteId);
    if (!note) throw new Error(`expected note ${noteId}`);
    return buildExportMenuItems<never>(note, notePath, enabled);
}

/** The Export submenu of a note that is not a code note, its only export item. */
function menuFor(notePath: string, enabled?: boolean) {
    const [ item, ...rest ] = itemsFor(notePath, enabled);
    if (!item || "kind" in item || rest.length) throw new Error("expected a single Export submenu");
    return item;
}

function describeRow(row: MenuItem<never>) {
    if ("kind" in row) {
        return row.kind === "header" ? `header:${row.title}` : row.kind;
    }
    const tooltip = row.tooltip ? ` (${row.tooltip})` : "";
    const badges = row.badges?.map(({ title }) => ` [${title}]`).join("") ?? "";
    return `${row.title} ${row.trailingText}${tooltip}${badges}`;
}

/** The rows that export, in menu order: the four subtree formats, then the two single ones. */
function formatRows(notePath: string) {
    return (menuFor(notePath).items ?? [])
        .filter((row): row is MenuCommandItem<never> => !("kind" in row));
}

/** Picks a row and waits for the export it starts. */
async function pick(row: MenuCommandItem<never> | undefined) {
    const exports = () =>
        mocks.download.mock.calls.length + mocks.exportSubtreeToFile.mock.calls.length;
    const before = exports();
    expect(row?.handler).toBeTypeOf("function");
    row?.handler?.(row, new MouseEvent("click") as never);
    await vi.waitFor(() => expect(exports()).toBe(before + 1));
}
