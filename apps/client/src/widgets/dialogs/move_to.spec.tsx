import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import branches from "../../services/branches";
import type { Suggestion } from "../../services/note_autocomplete";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import MoveToDialog from "./move_to";

vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ onChange }: { onChange(suggestion: Suggestion): void }) => (
        <button type="button" className="pick" onClick={() => onChange({ notePath: "root/target" })} />
    )
}));

describe("MoveToDialog", () => {
    const logError = vi.fn();
    let host: Component;
    let container: HTMLElement;
    let move: ReturnType<typeof vi.spyOn>;
    let showMessage: ReturnType<typeof vi.spyOn>;
    let targetBranchId: string;
    let movedBranchIds: string[];

    beforeEach(() => {
        vi.restoreAllMocks();
        logError.mockClear();
        vi.stubGlobal("logError", logError);
        const root = buildNote({ id: "root", title: "root", children: [
            { id: "target", title: "Target" }, { id: "a", title: "A" }, { id: "b", title: "B" }
        ] });
        [ targetBranchId, ...movedBranchIds ] = root.getChildBranches().map((branch) => branch.branchId);
        move = vi.spyOn(branches, "moveToParentNote").mockResolvedValue(true);
        showMessage = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><MoveToDialog /></ParentComponent.Provider>);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function open(branchIds: string[]) {
        await act(async () => {
            void host.handleEventInChildren("moveBranchIdsTo", { branchIds });
        });
    }

    function find<T extends Element>(selector: string) {
        const element = container.querySelector<T>(selector);
        if (!element) throw new Error(`no element ${selector}`);
        return element;
    }

    const pickTarget = () => act(() => find<HTMLButtonElement>(".pick").click());

    async function submit() {
        await act(async () => {
            find("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
    }

    it("moves the notes to the picked note", async () => {
        await open(movedBranchIds);
        await pickTarget();
        await submit();
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledOnce());
        expect(move).toHaveBeenCalledExactlyOnceWith(movedBranchIds, targetBranchId, undefined, "root/target");
        expect(container.querySelector("form")).toBeNull();
    });

    it("starts without the target of the last time", async () => {
        const [ first, second ] = movedBranchIds;
        await open([ first ]);
        await pickTarget();
        await submit();
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledOnce());
        move.mockClear();

        await open([ second ]);
        await submit();
        expect(logError).toHaveBeenCalledOnce();
        expect(container.querySelector("form")).not.toBeNull();
        expect(move).not.toHaveBeenCalled();
    });
});
