import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../../../components/app_context";
import type FAttachment from "../../../entities/fattachment";
import attributes from "../../../services/attributes";
import { buildNote } from "../../../test/easy-froca";
import { INK_LAYOUTS, type InkLayout, PAPER_STYLES } from "./ink_document";
import type { default as InkSurface, InkSurfaceState } from "./ink_surface";

// `HandwritingToolbar` reads whether the screen is a touch screen as it loads.
vi.stubGlobal("navigator", new Proxy(navigator, {
    get: (target, name) => (name === "maxTouchPoints" ? 5 : Reflect.get(target, name, target))
}));
const { default: HandwritingToolbar, InsertMenu, LayoutPicker, PaperPicker, TOOLS } =
    await import("./HandwritingToolbar");
vi.unstubAllGlobals();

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

describe("HandwritingToolbar", () => {
    const host = document.createElement("div");
    const callbacks = {
        onToolChange: vi.fn(), onSensitivityChange: vi.fn(), onFingerDrawingChange: vi.fn(),
        onTechnicalInfoChange: vi.fn(), onInsertImage: vi.fn(), onInsertPdf: vi.fn(),
        onInsertNote: vi.fn()
    };
    const surface = { setLayout: vi.fn(), setPaper: vi.fn(), removePdf: vi.fn() };
    const note = buildNote({ title: "Ink" });
    note.getAttachments = async () =>
        [ { attachmentId: "a1", title: "Slides.pdf" } as FAttachment ];

    afterEach(() => {
        act(() => render(null, host));
        host.remove();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    async function show(state: Partial<InkSurfaceState> = {}) {
        document.body.append(host);
        await act(async () => render(
            <HandwritingToolbar
                note={note} surfaceRef={{ current: surface as unknown as InkSurface }}
                state={{
                    zoom: 1, paper: "ruled", lightPaper: false, layout: "pages", canUndo: false,
                    canRedo: false, penErasing: false, page: 0, pageCount: 1, hasSelection: false,
                    isCropping: false, selectionStyle: undefined, pdfs: [], ...state
                }}
                activeTool="eraser" sensitivity={60} fingerDrawing={false}
                showsTechnicalInfo={false}
                {...callbacks}
            />, host));
    }

    /** Opens the menu of the settings and returns what it holds. */
    async function openMenu() {
        await act(async () =>
            host.querySelector<HTMLElement>("button[aria-label='common.more_actions']")?.click());
        return vi.waitFor(() => {
            const popup = document.querySelector<HTMLElement>(".tn-popup");
            if (!popup) throw new Error("The menu is not open.");
            return popup;
        });
    }

    async function pick(find: (popup: HTMLElement) => HTMLElement | null | undefined) {
        const item = find(await openMenu());
        expect(item).toBeTruthy();
        await act(async () => item?.click());
        // Some items keep the menu open, so the next pick starts from a new toolbar.
        await act(async () => render(null, host));
        await show();
    }

    it("marks the tool in use and picks another", async () => {
        await show();
        const buttons = TOOLS.map(({ tool }) => {
            const found = host.querySelector<HTMLElement>(
                `button[aria-label="handwriting.${tool}"]`);
            if (!found) throw new Error(`expected ${tool}`);
            return found;
        });
        expect(buttons.map((button) => button.classList.contains("active")))
            .toEqual(TOOLS.map(({ tool }) => tool === "eraser"));
        for (const [ index, { tool } ] of TOOLS.entries()) {
            act(() => buttons[index].click());
            expect(callbacks.onToolChange).toHaveBeenLastCalledWith(tool);
        }
    });

    it("sets the layout, the paper and the options from its menu", async () => {
        const setLabel = vi.spyOn(attributes, "setBooleanWithInheritance")
            .mockResolvedValue(undefined);
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(null);
        await show();
        const option = (label: string) => (popup: HTMLElement) =>
            [ ...popup.querySelectorAll<HTMLElement>("[role='option']") ]
                .find(({ textContent }) => textContent === label);
        const item = (icon: string) => (popup: HTMLElement) =>
            popup.querySelector<HTMLElement>(`.${icon}`)?.closest<HTMLElement>("li");

        await pick(option("handwriting.layout_infinite"));
        expect(surface.setLayout).toHaveBeenCalledExactlyOnceWith("infinite");
        await pick(option("handwriting.paper_dots"));
        expect(surface.setPaper).toHaveBeenCalledExactlyOnceWith("dots");
        const slider = (await openMenu()).querySelector<HTMLInputElement>("input[type='range']");
        if (!slider) throw new Error("expected the pressure slider");
        slider.value = "25";
        act(() => {
            slider.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(callbacks.onSensitivityChange).toHaveBeenCalledExactlyOnceWith(25);
        await act(async () => render(null, host));
        await show();
        await pick(item("bx-sun"));
        expect(setLabel).toHaveBeenCalledExactlyOnceWith(note, "alwaysLight", true);
        await pick(item("bxs-hand-up"));
        expect(callbacks.onFingerDrawingChange.mock.calls[0][0]).toBe(true);
        await pick(item("bx-chip"));
        expect(callbacks.onTechnicalInfoChange.mock.calls[0][0]).toBe(true);
        await pick(item("bx-cog"));
        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsHandwriting" });
    });

    it("removes a PDF by its name, and numbers one whose attachment is gone", async () => {
        const pdfs = [ "api/attachments/a1/open", "api/attachments/gone/open" ];
        const names = (popup: HTMLElement) => [ ...popup.querySelectorAll<HTMLElement>("li") ]
            .filter(({ textContent }) => /Slides|pdf_number/.test(textContent ?? ""));
        await show();
        const without = await openMenu();
        expect(without.querySelector(".submenu-row")).toBeNull();
        expect(names(without)).toEqual([]);
        await act(async () => render(null, host));

        await show({ pdfs });
        const items = names(await openMenu());
        expect(items.map(({ textContent }) => textContent?.trim()))
            .toEqual([ "Slides.pdf", "handwriting.pdf_number" ]);
        await act(async () => items[1].click());
        expect(surface.removePdf).toHaveBeenCalledExactlyOnceWith(pdfs[1]);
    });

    it("keeps the names of the current PDFs when an earlier lookup ends last", async () => {
        const lookups: ((attachments: FAttachment[]) => void)[] = [];
        vi.spyOn(note, "getAttachments").mockImplementation(() =>
            new Promise((resolve) => lookups.push(resolve)));
        const attachments = [ "a1", "a2" ].map((attachmentId) =>
            ({ attachmentId, title: `${attachmentId}.pdf` }) as FAttachment);
        const urls = attachments.map(({ attachmentId }) => `api/attachments/${attachmentId}/open`);
        await show({ pdfs: [ urls[0] ] });
        await show({ pdfs: urls });
        expect(lookups).toHaveLength(2);
        for (const finish of lookups.reverse()) {
            await act(async () => finish(attachments));
        }
        const popup = await openMenu();
        expect([ ...popup.querySelectorAll("li") ].map(({ textContent }) => textContent?.trim()))
            .toEqual(expect.arrayContaining([ "a1.pdf", "a2.pdf" ]));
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

        // The previews are as light as the paper of the note.
        const picker = () => host.querySelector(".handwriting-paper-picker");
        expect(picker()?.classList.contains("light-paper")).toBe(false);
        act(() => render(<PaperPicker paper="grid" lightPaper onChange={onChange} />, host));
        expect(picker()?.classList.contains("light-paper")).toBe(true);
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

        const picker = () => host.querySelector(".handwriting-layout-picker");
        expect(picker()?.classList.contains("light-paper")).toBe(false);
        act(() => render(<LayoutPicker layout="infinite" paper="grid" lightPaper onChange={onChange} />, host));
        expect(picker()?.classList.contains("light-paper")).toBe(true);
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
