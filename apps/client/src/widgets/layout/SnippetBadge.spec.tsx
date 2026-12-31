import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, options?: { type?: string }) => options?.type ?? key
}));

import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import type FNote from "../../entities/fnote";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import { SnippetBadge } from "./SnippetBadge";

function mount(note: FNote) {
    const parent = new Component();
    const noteContext = new NoteContext("snippet");
    noteContext.noteId = note.noteId;
    let container = document.body;
    act(() => {
        container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={noteContext}>
                    <SnippetBadge />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        );
    });
    return { parent, badge: () => container.querySelector(".snippet-badge") };
}

describe("SnippetBadge", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("names the kind of snippet, a language by its own name", () => {
        const cases: [ Partial<Parameters<typeof buildNote>[0]>, string | undefined ][] = [
            [ { type: "text", "#textSnippet": "" }, "snippet_badge.type_text" ],
            [ { type: "code", mime: "text/css", "#snippet": "" }, "CSS" ],
            [ { type: "code", mime: "text/plain", "#snippet": "" }, "snippet_badge.type_code" ],
            [ { type: "code", mime: "text/x-unheard-of", "#snippet": "" },
                "snippet_badge.type_code" ],
            [ { type: "code", mime: "text/css" }, undefined ]
        ];
        for (const [ def, name ] of cases) {
            const { badge } = mount(buildNote({ title: "Snippet", ...def }));
            expect(badge()?.textContent, JSON.stringify(def)).toBe(name);
        }
    });

    it("appears once the shown note is labeled a snippet", async () => {
        const note = buildNote({ title: "Style", type: "code", mime: "text/css" });
        const { parent, badge } = mount(note);
        vi.spyOn(note, "hasLabel").mockImplementation((name) => name === "snippet");
        const reload = (noteId: string) => act(async () => {
            const loadResults = new LoadResults([ {
                entityName: "attributes", entityId: "attr",
                entity: { attributeId: "attr", noteId, type: "label", name: "snippet" }
            } as never ]);
            loadResults.addAttribute("attr", "cid");
            await parent.handleEvent("entitiesReloaded", { loadResults });
        });
        await reload(buildNote({ title: "Another" }).noteId);
        expect(badge()).toBeNull();
        await reload(note.noteId);
        expect(badge()?.textContent).toBe("CSS");
    });
});
