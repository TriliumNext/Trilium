import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPluginNoteType } = vi.hoisted(() => ({ getPluginNoteType: vi.fn() }));

vi.mock("../../services/plugins", () => ({ getPluginNoteType }));
vi.mock("../../services/i18n", () => ({ t: (key: string, params: object) => `${key} ${JSON.stringify(params)}` }));

import type FNote from "../../entities/fnote";
import Plugin, { Unsupported } from "./Plugin";
import type { TypeWidgetProps } from "./type_widget";

const container = document.createElement("div");
document.body.appendChild(container);

const props = (note: Partial<FNote>) => ({ note, ntxId: "pane", noteContext: undefined }) as unknown as TypeWidgetProps;

describe("Plugin type widget", () => {
    afterEach(async () => {
        await act(async () => render(null, container));
        vi.clearAllMocks();
    });

    it("mounts the note type of the note's MIME type and releases it before the note goes away", async () => {
        const events: string[] = [];
        getPluginNoteType.mockImplementation(async (mime: string) => ({
            mount(element: HTMLElement) {
                element.textContent = `shown by ${mime}`;
                return () => events.push(`disposed ${mime}, attached: ${element.isConnected}`);
            }
        }));

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
        const content = container.querySelector(".note-detail-plugin-content");
        expect(content?.textContent).toBe("shown by application/x-one");

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-two" })} />, container));
        expect(events).toEqual([ "disposed application/x-one, attached: true" ]);
        expect(container.querySelector(".note-detail-plugin-content")?.textContent).toBe("shown by application/x-two");

        await act(async () => render(null, container));
        expect(events).toEqual([ "disposed application/x-one, attached: true", "disposed application/x-two, attached: true" ]);
    });

    it("does not mount a note type that resolves after the note went away", async () => {
        const mount = vi.fn();
        let resolve: (noteType: { mount: typeof mount }) => void = () => {};
        getPluginNoteType.mockReturnValue(new Promise((r) => { resolve = r; }));

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-slow" })} />, container));
        await act(async () => render(null, container));
        await act(async () => resolve({ mount }));
        expect(mount).not.toHaveBeenCalled();
    });

    it("says why a note cannot be displayed", async () => {
        await act(async () => render(<Unsupported {...props({ type: "plugin", mime: "application/x-missing" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.missing-plugin {"mime":"application/x-missing"}`);

        await act(async () => render(<Unsupported {...props({ type: "future" as FNote["type"], mime: "" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.unknown-type {"type":"future"}`);
    });
});
