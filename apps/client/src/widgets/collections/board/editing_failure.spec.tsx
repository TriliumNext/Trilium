import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

import Component from "../../../components/component";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import BoardView from ".";

vi.mock("./editing", () => { throw new Error("offline"); });
vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key,
    translationsInitializedPromise: Promise.resolve(),
    getCurrentLanguage: () => "en"
}));

it("draws the board read-only when its editing code cannot be loaded", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const note = buildNote({
        title: "Board", "#collection": "", "#viewType": "board",
        children: [ { title: "First", "#status": "To Do" } ]
    });
    const container = renderInto(
        <ParentComponent.Provider value={new Component()}>
            <BoardView
                note={note} notePath={`root/${note.noteId}`} noteIds={note.getChildNoteIds()}
                highlightedTokens={null} media="screen" onReady={() => {}}
                viewConfig={{ columns: [ { value: "To Do" } ] }} saveConfig={() => {}}
            />
        </ParentComponent.Provider>);
    // An editable board waits for the code before it draws its cards.
    expect(container.querySelector(".board-note")).toBeNull();

    await vi.waitFor(async () => {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(container.querySelector(".board-note")?.textContent).toContain("First");
    });
    expect(container.querySelector(".board-add-column")).toBeNull();
    expect(container.querySelector(".board-new-item")).toBeNull();
    expect(logged).toHaveBeenCalledWith(expect.any(String), expect.any(Error));
    logged.mockRestore();
});
