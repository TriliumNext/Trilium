import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import type FNote from "../../entities/fnote";
import options from "../../services/options";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import InlineTitle, { NoteTitleDetails } from "./InlineTitle";

vi.mock("../note_icon", () => ({ default: () => null }));
vi.mock("../note_title", () => ({ default: () => <input className="note-title" /> }));
vi.mock("react-i18next", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react-i18next")>()),
    Trans: ({ i18nKey, components }: { i18nKey: string; components: Record<string, VNode> }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));

let reportInView: (isIntersecting: boolean) => void;

beforeEach(() => {
    options.set("noteTitleStyle", "large");
    vi.spyOn(server, "get").mockResolvedValue({
        dateCreated: "2025-01-02 10:00:00.000+0000", dateModified: "2026-03-04 10:00:00.000+0000"
    });
    vi.stubGlobal("IntersectionObserver", class {
        observe = () => {};
        disconnect = () => {};
        constructor(callback: (entries: object[]) => void) {
            reportInView = (isIntersecting) => callback([ {
                isIntersecting, boundingClientRect: { width: 300, height: 40 }
            } ]);
        }
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

/** Mounts `content` for the note, in a split that has a title row. */
async function mount(note: FNote, content: VNode) {
    const split = document.createElement("div");
    split.className = "note-split";
    const titleRow = document.createElement("div");
    titleRow.className = "title-row";
    const widget = document.createElement("div");
    split.append(titleRow, widget);
    document.body.append(split);

    const parent = Object.assign(new Component(), { $widget: $(widget) });
    const noteContext = new NoteContext("inline");
    noteContext.noteId = note.noteId;
    noteContext.viewScope = { viewMode: "default" };
    const show = (child: VNode | null) => (
        <ParentComponent.Provider value={parent}>
            <NoteContextContext.Provider value={noteContext}>{child}</NoteContextContext.Provider>
        </ParentComponent.Provider>
    );
    let container = document.body;
    await act(async () => { container = renderInto(show(content)); });
    const unmount = () => act(() => render(show(null), container));
    return { container, titleRow, unmount };
}

describe("InlineTitle", () => {
    it("fades the title row while the title of a text note is in view", async () => {
        const { container, titleRow, unmount } =
            await mount(buildNote({ title: "Text" }), <InlineTitle />);
        const row = container.querySelector(".inline-title-row");
        expect(container.querySelector(".inline-title")?.classList.contains("hidden")).toBe(false);
        expect(titleRow.classList.contains("hide-title")).toBe(true);
        expect(row?.classList.contains("hidden")).toBe(false);

        act(() => reportInView(false));
        expect(titleRow.classList.contains("hide-title")).toBe(false);
        expect(row?.classList.contains("hidden")).toBe(true);

        act(() => reportInView(true));
        expect(titleRow.classList.contains("hide-title")).toBe(true);
        expect(titleRow.style.display).toBe("");
        unmount();
        expect(titleRow.classList.contains("hide-title")).toBe(false);
    });

    it("leaves the title row to a code note, and removes it from an options page", async () => {
        const code = await mount(
            buildNote({ title: "Code", type: "code", mime: "text/css" }), <InlineTitle />);
        expect(code.container.querySelector(".inline-title")?.classList.contains("hidden"))
            .toBe(true);
        expect(code.titleRow.classList.contains("hide-title")).toBe(false);
        expect(code.titleRow.style.display).toBe("");

        const page = await mount(
            buildNote({ id: "_optionsInline", title: "Options" }), <InlineTitle />);
        expect(page.container.querySelector(".inline-title")?.classList.contains("hidden"))
            .toBe(true);
        expect(page.titleRow.style.display).toBe("none");
        page.unmount();
        expect(page.titleRow.style.display).toBe("");
    });
});

describe("NoteTitleDetails", () => {
    it("dates a note, but not a system note", async () => {
        const dates = async (note: FNote) => {
            const { container } = await mount(note, <NoteTitleDetails />);
            return [ ...container.querySelectorAll<HTMLElement>(".title-details [data-i18n-key]") ]
                .map((el) => [ el.dataset.i18nKey, el.textContent?.match(/\d{4}/)?.[0] ]);
        };
        expect(await dates(buildNote({ title: "Dated" }))).toEqual([
            [ "note_title.created_on", "2025" ], [ "note_title.last_modified", "2026" ]
        ]);
        expect(await dates(buildNote({ id: "_systemNote", title: "System" }))).toEqual([]);
    });
});
