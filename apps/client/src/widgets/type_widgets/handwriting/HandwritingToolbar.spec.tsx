import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CustomPressureItem, InsertMenu, WritingHandMenu } from "./HandwritingToolbar";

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

describe("WritingHandMenu", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("offers both hands, checks the current one and picks the other", () => {
        const onChange = vi.fn();
        act(() => render(<WritingHandMenu hand="right" onChange={onChange} />, host));

        expect(host.querySelector(".submenu-row")?.textContent).toBe("handwriting.writing_hand");
        const items = [ ...host.querySelectorAll<HTMLElement>("li.dropdown-item") ];
        expect(items.map((item) => item.textContent?.trim())).toEqual([ "handwriting.hand_right", "handwriting.hand_left" ]);
        expect(items.map((item) => !!item.querySelector(".bx-check"))).toEqual([ true, false ]);

        act(() => items[1].click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith("left");
    });
});
