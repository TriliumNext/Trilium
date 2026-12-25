import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ options: {} as Record<string, string> }));
vi.mock("../../react/hooks/options.js", () => ({
    useTriliumOption: (name: string) => [ mocks.options[name] ?? "", vi.fn() ]
}));
vi.mock("./ai_model_picker.js", () => ({
    buildAiModelPicker: () => [ { label: `model:${mocks.options.aiAssistantModel}` } ]
}));

import Component from "../../../components/component";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import search from "../../../services/search";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import { useAiMenuFooter, useAiQuickActions } from "./ai_quick_actions";

beforeEach(() => {
    vi.useFakeTimers();
    mocks.options = { aiAssistantModel: "small" };
    vi.spyOn(froca, "getNotes").mockResolvedValue([]);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the AI menu of an open editor", () => {
    it("adds the user's own actions, and follows an edit of one once it settles", async () => {
        const find = vi.spyOn(search, "searchForNotes").mockResolvedValue([ buildAction("Old") ]);
        const { container, parent } = await mount();
        const prompt = () => container.querySelector(".prompt")?.textContent;
        const send = async (noteId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addNote(noteId, "other");
            await settle(() => void parent.handleEvent("entitiesReloaded", { loadResults }));
        };
        expect(prompt()).toBe("Old");

        find.mockResolvedValue([ buildAction("New") ]);
        await send("elsewhere");
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(prompt()).toBe("Old");
        expect(froca.getNotes).not.toHaveBeenCalled();

        await send("action");
        expect(prompt()).toBe("Old");
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(prompt()).toBe("New");
        // The note is loaded again first, or its former content would be read.
        expect(froca.getNotes).toHaveBeenCalledExactlyOnceWith([ "action" ], true);
    });

    it("builds its rows again when the languages or the model change", async () => {
        const find = vi.spyOn(search, "searchForNotes").mockResolvedValue([]);
        const { container, redraw } = await mount();
        const footer = () => container.querySelector(".footer")?.textContent;
        expect(footer()).toBe("model:small");
        await redraw();
        expect(find).toHaveBeenCalledTimes(1);

        mocks.options = { aiAssistantModel: "large", languages: "[\"fr\"]" };
        await redraw();
        expect(find).toHaveBeenCalledTimes(2);
        expect(footer()).toBe("model:large");
    });
});

function Menu(_props: { revision: number }) {
    const custom = useAiQuickActions().find((group) => group.id === "custom");
    const footer = useAiMenuFooter();
    return (
        <>
            <div className="prompt">{custom?.actions[0].prompt}</div>
            <div className="footer">{footer.map((row) => row.label)}</div>
        </>
    );
}

function buildAction(content: string) {
    return buildNote({ id: "action", title: "Action", type: "code", mime: "text/plain", content });
}

async function mount() {
    const parent = new Component();
    let revision = 0;
    // Equal props would skip the draw.
    const tree = () => (
        <ParentComponent.Provider value={parent}>
            <Menu revision={revision++} />
        </ParentComponent.Provider>
    );
    let container = document.createElement("div");
    await settle(() => {
        container = renderInto(tree());
    });
    const redraw = () => settle(() => render(tree(), container));
    return { container, parent, redraw };
}

/** Runs `action`, then lets the notes it searches for be read, without passing any time. */
async function settle(action: () => void) {
    act(action);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
