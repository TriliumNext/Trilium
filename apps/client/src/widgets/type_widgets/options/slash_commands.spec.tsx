import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    stored: {} as Record<string, string | boolean>,
    saved: [] as [ string, unknown ][]
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useTriliumOption: (name: string) => [
        String(mocks.stored[name] ?? ""),
        (value: unknown) => void mocks.saved.push([ name, value ])
    ],
    useTriliumOptionBool: (name: string) => [
        mocks.stored[name] === true,
        (value: boolean) => void mocks.saved.push([ name, value ])
    ],
    useTriliumOptionInt: (name: string) => [
        parseInt(String(mocks.stored[name] ?? ""), 10),
        (value: number) => void mocks.saved.push([ name, value ])
    ]
}));

vi.mock("./components/OptionsPageHeader", () => ({ default: () => <div className="header-stub" /> }));

import { SlashHandwritingSettings } from "./slash_commands";

let host: HTMLElement;

beforeEach(() => {
    mocks.stored = {};
    mocks.saved = [];
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
});

function open() {
    act(() => {
        render(<SlashHandwritingSettings />, host);
    });
}

/** The switches, keyed by the setting each one carries; their ids are `<name>-<random>`. */
function toggle(name: string) {
    return host.querySelector<HTMLInputElement>(`input.switch-toggle[id^='${name}-']`);
}

describe("the settings of /handwriting", () => {
    it("shows a canvas without bounds on grid paper until something else is chosen, and saves the choice", () => {
        open();
        const tiles = () => [ ...host.querySelectorAll<HTMLElement>("[role='option']") ];
        const tile = (name: string) => tiles().find((element) => element.textContent?.includes(name));
        expect(tiles().filter((element) => element.getAttribute("aria-selected") === "true").map((element) => element.textContent))
            .toEqual([ "handwriting.layout_infinite", "handwriting.paper_grid" ]);

        act(() => tile("handwriting.paper_ruled")?.click());
        act(() => tile("handwriting.layout_pages")?.click());
        act(() => {
            toggle("handwriting-drawing-always-light")?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.saved).toEqual([
            [ "handwritingDrawingPaper", "ruled" ], [ "handwritingDrawingLayout", "pages" ],
            [ "handwritingDrawingAlwaysLight", true ]
        ]);
    });
});
