import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../test/render";
import { renderShortcutKbds, renderShortcutKbdsHtml } from "./shortcut_kbd";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key.split(".").at(-1)
}));
const platform = vi.hoisted(() => ({ isMac: false }));
vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    isMac: () => platform.isMac
}));

describe("a shortcut as <kbd> elements", () => {
    it("gives each key its own, or on a Mac one for all of them", () => {
        platform.isMac = false;
        const markup = "<kbd>ctrl</kbd>+<kbd>shift</kbd>+<kbd>J</kbd>";
        expect(renderInto(<>{renderShortcutKbds("Ctrl+Shift+J")}</>).innerHTML).toBe(markup);
        expect(renderShortcutKbdsHtml("Ctrl+Shift+J")).toBe(markup);

        platform.isMac = true;
        const rendered = renderInto(<>{renderShortcutKbds("Ctrl+Shift+J")}</>);
        expect(rendered.querySelectorAll("kbd")).toHaveLength(1);
        expect(rendered.textContent).toMatch(/J$/);
        expect(renderShortcutKbdsHtml("Ctrl+Shift+J")).toBe(rendered.innerHTML);
    });

    it("escapes a key that is markup itself", () => {
        for (const isMac of [ false, true ]) {
            platform.isMac = isMac;
            expect(renderShortcutKbdsHtml("Ctrl+<")).toContain("&lt;</kbd>");
        }
    });
});
