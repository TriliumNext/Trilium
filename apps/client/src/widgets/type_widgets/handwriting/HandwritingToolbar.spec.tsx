import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CustomPressureItem, InsertMenu, LayoutPicker, LeftHandedToggle, PaperPicker } from "./HandwritingToolbar";
import { INK_LAYOUTS, type InkLayout, PAPER_STYLES } from "./ink_document";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// Renders a submenu as its row followed by its rows, as the menu draws them once it is open.
vi.mock("../../react/FormList", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/FormList")>()),
    FormDropdownSubmenu: ({ title, children }: { title: ComponentChildren, children: ComponentChildren }) => (
        <>
            <div className="submenu-row">{title}</div>
            {children}
        </>
    )
}));

describe("CustomPressureItem", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => render(null, host));

    it("puts the focus in its box when the row is picked, as Enter does from the keyboard", () => {
        render(<CustomPressureItem value={60} onChange={() => {}} />, host);
        const row = host.querySelector<HTMLElement>(".dropdown-item");
        const input = host.querySelector<HTMLInputElement>("input");
        if (!row || !input) throw new Error("expected the row and its box");

        row.click();
        expect(document.activeElement).toBe(input);
    });
});

describe("PaperPicker", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("shows each paper as a preview, with the current one selected, and picks on click", () => {
        const onChange = vi.fn();
        act(() => render(<PaperPicker paper="grid" lightPaper={false} onChange={onChange} />, host));
        const options = [ ...host.querySelectorAll<HTMLElement>("[role='option']") ];
        expect(options.map((option) => option.textContent)).toEqual(PAPER_STYLES.map((paper) => `handwriting.paper_${paper}`));
        expect(options.filter((option) => option.getAttribute("aria-selected") === "true"))
            .toEqual([ options[PAPER_STYLES.indexOf("grid")] ]);

        // Every paper but the blank one draws its lines or dots, and the dots are outlined to stay visible.
        const previews = options.map((option) => option.querySelector("svg .handwriting-paper path"));
        expect(previews.map((path) => path !== null)).toEqual(PAPER_STYLES.map((paper) => paper !== "blank"));
        expect(previews[PAPER_STYLES.indexOf("dots")]?.getAttribute("stroke-width")).toBe("1.5");
        expect(previews[PAPER_STYLES.indexOf("grid")]?.getAttribute("stroke-width")).toBe("1");

        options[PAPER_STYLES.indexOf("dots")].click();
        expect(onChange).toHaveBeenCalledWith("dots");
    });
});

describe("LayoutPicker", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("shows the layouts on the current paper, with the current one selected, and picks on click", () => {
        const onChange = vi.fn();
        act(() => render(<LayoutPicker layout="infinite" paper="grid" lightPaper={false} onChange={onChange} />, host));
        const options = [ ...host.querySelectorAll<HTMLElement>("[role='option']") ];
        expect(options.map((option) => option.textContent)).toEqual(INK_LAYOUTS.map((layout) => `handwriting.layout_${layout}`));
        expect(options.filter((option) => option.getAttribute("aria-selected") === "true"))
            .toEqual([ options[INK_LAYOUTS.indexOf("infinite")] ]);

        // Pages show two sheets with the paper on each, the infinite canvas the paper alone.
        const [ pages, infinite ] = [ "pages", "infinite" ].map((layout) => options[INK_LAYOUTS.indexOf(layout as InkLayout)]);
        expect(pages.querySelectorAll("rect.handwriting-sheet")).toHaveLength(2);
        expect(pages.querySelectorAll(".handwriting-paper")).toHaveLength(2);
        expect(infinite.querySelectorAll("rect.handwriting-sheet")).toHaveLength(0);
        expect(infinite.querySelectorAll(".handwriting-paper")).toHaveLength(1);

        pages.click();
        expect(onChange).toHaveBeenCalledWith("pages");
    });
});

describe("InsertMenu", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("offers an image, a PDF and a note behind one button, each with its own chooser", async () => {
        const onImage = vi.fn();
        const onPdf = vi.fn();
        const onNote = vi.fn();
        act(() => render(<InsertMenu onInsertImage={onImage} onInsertPdf={onPdf} onInsertNote={onNote} />, host));

        const toggle = host.querySelector<HTMLButtonElement>(".tn-overlay-control-dropdown > button");
        expect(toggle?.getAttribute("aria-label")).toBe("handwriting.insert");
        expect(toggle?.querySelector(".bx-plus")).not.toBeNull();

        await act(async () => toggle?.click());
        const items = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
            expect(found).toHaveLength(3);
            return found;
        });
        expect(items.map((item) => item.textContent?.trim())).toEqual([ "handwriting.insert_image", "handwriting.insert_pdf", "handwriting.insert_note" ]);
        const icons = [ "bx-image-add", "bxs-file-pdf", "bx-note" ];
        expect(items.map((item, index) => item.querySelector(".bx")?.classList.contains(icons[index])))
            .toEqual([ true, true, true ]);

        await act(async () => items[1].click());
        expect(onPdf).toHaveBeenCalledOnce();
        expect(onImage).not.toHaveBeenCalled();
        expect(onNote).not.toHaveBeenCalled();
        await act(async () => items[2].click());
        expect(onNote).toHaveBeenCalledOnce();
    });
});

describe("LeftHandedToggle", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("is a toggle that is on for the left hand and switches to the other hand", async () => {
        const onChange = vi.fn();
        const toggle = (hand: "left" | "right") => {
            act(() => render(<LeftHandedToggle hand={hand} onChange={onChange} />, host));
            const row = host.querySelector<HTMLElement>("li.tn-menu-toggle");
            const input = row?.querySelector<HTMLInputElement>("input[type=checkbox]");
            if (!row || !input) throw new Error("The toggle is missing.");
            return { row, input };
        };

        const right = toggle("right");
        expect(right.row.textContent?.trim()).toBe("handwriting.left_handed");
        expect(right.input.checked).toBe(false);
        await act(async () => right.row.click());
        expect(onChange).toHaveBeenLastCalledWith("left");

        const left = toggle("left");
        expect(left.input.checked).toBe(true);
        await act(async () => left.row.click());
        expect(onChange).toHaveBeenLastCalledWith("right");
    });
});
