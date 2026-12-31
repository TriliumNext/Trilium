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

import HandwritingSettings from "./handwriting";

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
        render(<HandwritingSettings />, host);
    });
}

/** The switches, keyed by the setting each one carries; their ids are `<name>-<random>`. */
function toggle(name: string) {
    return host.querySelector<HTMLInputElement>(`input.switch-toggle[id^='${name}-']`);
}

function slider() {
    const input = host.querySelector<HTMLInputElement>("input[type='range']");
    if (!input) throw new Error("expected the pressure slider");
    return input;
}

describe("the handwriting settings", () => {
    it("shows the pressure sensitivity, the default one when none is saved, and saves a new one", () => {
        open();
        expect(slider().value).toBe("60");

        mocks.stored = { handwritingPressureSensitivity: "35" };
        open();
        expect(slider().value).toBe("35");

        slider().value = "80";
        act(() => {
            slider().dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(mocks.saved).toContainEqual([ "handwritingPressureSensitivity", 80 ]);
    });

    it("writes the hand as left or right from the left-handed switch", () => {
        open();
        expect(toggle("handwriting-left-handed")?.checked).toBe(false);
        act(() => {
            toggle("handwriting-left-handed")?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.saved).toContainEqual([ "handwritingHand", "left" ]);

        mocks.stored = { handwritingHand: "left" };
        mocks.saved = [];
        open();
        expect(toggle("handwriting-left-handed")?.checked).toBe(true);
        act(() => {
            toggle("handwriting-left-handed")?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.saved).toContainEqual([ "handwritingHand", "right" ]);
    });

    it("edits the palette of the pen and the highlighter, and resets it to the colors of notes", () => {
        mocks.stored = { handwritingColors: JSON.stringify([ "#123456", "#abcdef" ]) };
        open();
        const chips = [ ...host.querySelectorAll(".handwriting-palette .tn-chip") ];
        expect(chips).toHaveLength(2);

        act(() => {
            chips[0].querySelector<HTMLElement>(".tn-chip-remove")?.click();
        });
        expect(mocks.saved).toContainEqual([ "handwritingColors", JSON.stringify([ "#abcdef" ]) ]);

        const reset = host.querySelector<HTMLButtonElement>(".handwriting-palette-reset");
        expect(reset?.disabled).toBe(false);
        act(() => reset?.click());
        expect(mocks.saved).toContainEqual([ "handwritingColors", "" ]);

        // Removing the last color leaves the palette empty rather than bringing the default back.
        mocks.stored = { handwritingColors: JSON.stringify([ "#123456" ]) };
        mocks.saved = [];
        open();
        act(() => {
            host.querySelector<HTMLElement>(".handwriting-palette .tn-chip-remove")?.click();
        });
        expect(mocks.saved).toContainEqual([ "handwritingColors", "[]" ]);
        mocks.stored = { handwritingColors: "[]" };
        open();
        expect(host.querySelectorAll(".handwriting-palette .tn-chip")).toHaveLength(0);
        expect(host.querySelector<HTMLButtonElement>(".handwriting-palette-reset")?.disabled).toBe(false);

        // With the colors of notes, there is nothing to reset.
        mocks.stored = {};
        open();
        expect(host.querySelectorAll(".handwriting-palette .tn-chip").length).toBeGreaterThan(2);
        expect(host.querySelector<HTMLButtonElement>(".handwriting-palette-reset")?.disabled).toBe(true);
    });

    it("shows and saves finger drawing", () => {
        mocks.stored = { handwritingFingerDrawing: true };
        open();
        expect(toggle("handwriting-finger-drawing")?.checked).toBe(true);
        act(() => {
            toggle("handwriting-finger-drawing")?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.saved).toContainEqual([ "handwritingFingerDrawing", false ]);
    });

    it("shows and saves two-finger tap to undo", () => {
        mocks.stored = { handwritingTwoFingerUndo: true };
        open();
        expect(toggle("handwriting-two-finger-undo")?.checked).toBe(true);
        act(() => {
            toggle("handwriting-two-finger-undo")?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(mocks.saved).toContainEqual([ "handwritingTwoFingerUndo", false ]);
    });
});
