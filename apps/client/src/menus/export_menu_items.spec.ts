import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import froca from "../services/froca";
import { buildNote } from "../test/easy-froca";
import type { MenuCommandItem, MenuItem } from "./context_menu";
import { buildExportMenuItems } from "./export_menu_items";

const mocks = vi.hoisted(() => ({
    download: vi.fn(),
    downloadFileNote: vi.fn(),
    exportSubtreeToFile: vi.fn(async () => undefined),
    isElectron: vi.fn(() => false)
}));

vi.mock("../services/i18n", () => ({ t: (key: string) => key }));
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
            randomString: () => "task"
        }
    };
});

beforeEach(() => {
    buildNote({
        id: "exportParent", title: "Parent", children: [ {
            id: "exportChild", title: "Child", children: [
                { id: "exportLeaf", title: "Leaf" },
                { id: "exportDiagram", title: "Diagram", type: "mermaid", mime: "text/vnd.mermaid" },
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

    it("for a note without children, lists only the single-note formats, unheaded", async () => {
        const rows = menuFor("exportChild/exportLeaf").items ?? [];
        expect(rows.map(describeRow)).toStrictEqual([
            "export.format_html_name .html (export.single_html_tooltip)",
            "export.format_markdown_name .md",
            "export.format_docx_name .docx (export.docx_tooltip) [note_types.beta-feature]"
        ]);

        await pick(rows[1] as MenuCommandItem<never>);
        expect(mocks.download).toHaveBeenLastCalledWith(
            "/download/api/branches/exportChild_exportLeaf/export/single/markdown/task");
        await pick(rows[2] as MenuCommandItem<never>);
        expect(mocks.download).toHaveBeenLastCalledWith(
            "/download/api/branches/exportChild_exportLeaf/export/single/docx/task");
    });

    it("offers the Word document for a text note only", () => {
        expect((menuFor("exportChild/exportDiagram").items ?? []).map(describeRow)).toStrictEqual([
            "export.format_html_name .html (export.single_html_tooltip)",
            "export.format_markdown_name .md"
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

    it("offers a code note with children its subtree's formats, and the note as a download", () => {
        const [ exportItem, download ] = itemsFor("exportChild/exportModule");
        expect(exportItem).toMatchObject({ title: "export.export", uiIcon: "bx bx-export" });
        expect(("items" in exportItem ? exportItem.items ?? [] : []).map(describeRow)).toStrictEqual([
            "export.format_html_name .zip (export.subtree_html_tooltip)",
            "export.format_markdown_name .zip",
            "export.format_share_name .zip (export.share_tooltip)",
            "export.format_opml_name .opml (export.opml_tooltip)"
        ]);
        expect(describeRow(download)).toBe("file_properties.download .py");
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
