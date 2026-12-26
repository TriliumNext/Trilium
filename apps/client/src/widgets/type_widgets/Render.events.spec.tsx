import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const autocomplete = vi.hoisted(() => ({
    pick: undefined as ((noteId: string) => void) | undefined
}));
vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ noteIdChanged }: { noteIdChanged: (noteId: string) => void }) => {
        autocomplete.pick = noteIdChanged;
        return <input />;
    }
}));

import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import LoadResults from "../../services/load_results";
import noteCreate from "../../services/note_create";
import renderService from "../../services/render";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import Render from "./Render";
import type { TypeWidgetProps } from "./type_widget";

beforeEach(() => {
    vi.spyOn(renderService, "render").mockResolvedValue(true);
    vi.spyOn(attributes, "setRelation").mockResolvedValue(undefined);
    vi.spyOn(toast, "showMessage").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Render content", () => {
    it("draws again on the events of its own split", async () => {
        const note = buildNote({ title: "Page", type: "render", "~renderNote": "code" });
        const { parent } = await mount(note);
        const draws = async (send: () => unknown) => {
            vi.mocked(renderService.render).mockClear();
            await act(async () => void send());
            return vi.mocked(renderService.render).mock.calls.length;
        };

        for (const name of [ "renderActiveNote", "refreshData" ] as const) {
            const last = vi.mocked(renderService.render).mock.lastCall?.[3];
            expect(last?.signal?.aborted, name).toBe(false);
            expect(await draws(() => parent.handleEvent(name, { ntxId: "pane" })), name).toBe(1);
            expect(last?.signal?.aborted, name).toBe(true);
        }
        for (const name of [ "renderActiveNote", "refreshData" ] as const) {
            expect(await draws(() => parent.handleEvent(name, { ntxId: "other" })), name).toBe(0);
        }

        const reload = (noteId: string, name: string) => parent.handleEvent("entitiesReloaded", {
            loadResults: relationChange(noteId, name)
        });
        expect(await draws(() => reload(note.noteId, "renderNote"))).toBe(1);
        expect(await draws(() => reload(note.noteId, "template"))).toBe(0);
        expect(await draws(() => reload("elsewhere", "renderNote"))).toBe(0);
    });

    it("shows why the script failed until the next draw", async () => {
        const note = buildNote({ title: "Page", type: "render", "~renderNote": "code" });
        const { container, parent } = await mount(note);
        expect(container.querySelector(".render-error-card")).toBeNull();

        const onError = vi.mocked(renderService.render).mock.calls[0][2];
        act(() => onError?.(new Error("boom")));
        expect(container.querySelector(".render-error-message")?.textContent).toBe("boom");

        await act(async () => void parent.handleEvent("refreshData", { ntxId: "pane" }));
        expect(container.querySelector(".render-error-card")).toBeNull();
    });

    it("hands its content to the search of its own split", async () => {
        const note = buildNote({ title: "Page", type: "render", "~renderNote": "code" });
        const { container, parent } = await mount(note);
        const resolve = vi.fn();

        void parent.handleEvent("executeWithContentElement", { resolve, ntxId: "other" });
        expect(resolve).not.toHaveBeenCalled();
        void parent.handleEvent("executeWithContentElement", { resolve, ntxId: "pane" });
        expect(resolve.mock.calls[0][0][0])
            .toBe(container.querySelector(".note-detail-render-content"));
    });
});

describe("Render without content", () => {
    it("enables a disabled script on request, unless the note is read-only", async () => {
        const enable = vi.spyOn(attributes, "toggleDangerousAttribute")
            .mockResolvedValue(undefined);
        const definition = {
            title: "Page", type: "render" as const, "~disabled:renderNote": "code"
        };
        const note = buildNote(definition);
        const { container } = await mount(note);
        expect(renderService.render).not.toHaveBeenCalled();
        act(() => container.querySelector<HTMLElement>("button.btn-primary")?.click());
        expect(enable).toHaveBeenCalledWith(note, "relation", "renderNote", true);

        const readOnly = await mount(buildNote({ ...definition, "#readOnly": "" }));
        expect(readOnly.container.querySelector(".no-items")).not.toBeNull();
        expect(readOnly.container.querySelector("button, .setup-form")).toBeNull();
    });

    it("renders the note that is picked, unless the note is read-only", async () => {
        const note = buildNote({ title: "Page", type: "render" });
        const { container } = await mount(note);
        expect(container.querySelector(".setup-form")).not.toBeNull();

        autocomplete.pick?.("");
        expect(attributes.setRelation).not.toHaveBeenCalled();
        autocomplete.pick?.("picked");
        expect(attributes.setRelation).toHaveBeenCalledWith(note.noteId, "renderNote", "picked");

        const readOnly = await mount(buildNote({ title: "P", type: "render", "#readOnly": "" }));
        expect(readOnly.container.querySelector(".no-items")).not.toBeNull();
        expect(readOnly.container.querySelector(".setup-form")).toBeNull();
    });

    it("creates a sample under the note and renders it", async () => {
        const note = buildNote({ title: "Page", type: "render" });
        const sample = buildNote({ title: "Sample", type: "code" });
        const create = vi.spyOn(noteCreate, "createNote")
            .mockResolvedValue({ note: sample, branch: undefined });
        const { container } = await mount(note);
        const createSample = () => act(async () => {
            container.querySelector<HTMLElement>(".tn-split-button > button")?.click();
            await new Promise((resolve) => setTimeout(resolve));
        });

        await createSample();
        expect(create).toHaveBeenCalledWith(note.noteId, expect.objectContaining({
            type: "code", mime: "text/jsx", activate: false
        }));
        expect(attributes.setRelation)
            .toHaveBeenCalledWith(note.noteId, "renderNote", sample.noteId);
        await vi.waitFor(() => expect(toast.showMessage).toHaveBeenCalledOnce());

        // Nothing is linked or announced when the sample was not created.
        create.mockResolvedValue({ note: null, branch: undefined });
        await createSample();
        expect(create).toHaveBeenCalledTimes(2);
        expect(attributes.setRelation).toHaveBeenCalledOnce();
        expect(toast.showMessage).toHaveBeenCalledOnce();
    });
});

async function mount(note: FNote) {
    const parent = new Component();
    const noteContext = {
        ntxId: "pane", isCommandTarget: (ntxId: string) => ntxId === "pane"
    } as unknown as NoteContext;
    const props = { note, ntxId: "pane", noteContext } as unknown as TypeWidgetProps;
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <Render {...props} />
            </ParentComponent.Provider>
        );
    });
    return { container, parent };
}

function relationChange(noteId: string, name: string) {
    const loadResults = new LoadResults([ {
        entityName: "attributes",
        entityId: "attr",
        entity: { attributeId: "attr", noteId, type: "relation", name, value: "code" }
    } as unknown as ConstructorParameters<typeof LoadResults>[0][number] ]);
    loadResults.addAttribute("attr", "other");
    return loadResults;
}
