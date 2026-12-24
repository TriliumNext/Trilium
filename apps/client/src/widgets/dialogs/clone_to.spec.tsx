import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type TabManager from "../../components/tab_manager";
import branches from "../../services/branches";
import type { Suggestion } from "../../services/note_autocomplete";
import toast from "../../services/toast";
import * as ws from "../../services/ws";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import CloneToDialog from "./clone_to";

vi.mock("../react/NoteAutocomplete", () => ({
    default: ({ onChange }: { onChange(suggestion: Suggestion): void }) => (
        <button type="button" className="pick" onClick={() => onChange({ notePath: "root/target" })} />
    )
}));

describe("CloneToDialog", () => {
    let host: Component;
    let container: HTMLElement;
    let clone: ReturnType<typeof vi.spyOn>;
    let logError: ReturnType<typeof vi.spyOn>;
    let showMessage: ReturnType<typeof vi.spyOn>;
    let targetBranchId: string;

    beforeEach(() => {
        vi.restoreAllMocks();
        logError = vi.spyOn(ws, "logError").mockReturnValue(undefined);
        const root = buildNote({ id: "root", title: "root", children: [
            { id: "target", title: "Target" }, { id: "a", title: "A" }, { id: "b", title: "B" }
        ] });
        targetBranchId = root.getChildBranches()[0].branchId;
        clone = vi.spyOn(branches, "cloneNoteToBranch").mockResolvedValue(undefined);
        showMessage = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><CloneToDialog /></ParentComponent.Provider>);
    });

    async function open(noteIds: string[]) {
        await act(async () => {
            void host.handleEventInChildren("cloneNoteIdsTo", { noteIds });
        });
    }

    function find<T extends Element>(selector: string) {
        const element = container.querySelector<T>(selector);
        if (!element) throw new Error(`no element ${selector}`);
        return element;
    }

    const pickTarget = () => act(() => find<HTMLButtonElement>(".pick").click());

    async function typePrefix(prefix: string) {
        await act(async () => {
            const input = find<HTMLInputElement>("input");
            input.value = prefix;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }

    async function submit() {
        await act(async () => {
            find("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
    }

    it("clones each note once to the picked note, with the prefix", async () => {
        await open([ "a", "b", "a" ]);
        await pickTarget();
        await typePrefix("Draft");
        await submit();
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledTimes(2));
        expect(clone.mock.calls).toEqual([ [ "a", targetBranchId, "Draft" ], [ "b", targetBranchId, "Draft" ] ]);
        expect(container.querySelector("form")).toBeNull();
    });

    it("clones the active note when none is given", async () => {
        const originalTabManager = appContext.tabManager;
        appContext.tabManager = { getActiveContextNoteId: () => "b" } as unknown as TabManager;
        try {
            await open([]);
        } finally {
            appContext.tabManager = originalTabManager;
        }
        await pickTarget();
        await submit();
        await vi.waitFor(() => expect(clone.mock.calls).toEqual([ [ "b", targetBranchId, "" ] ]));
    });

    it("starts without the target and the prefix of the last time", async () => {
        await open([ "a" ]);
        await pickTarget();
        await typePrefix("Draft");
        await submit();
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledOnce());
        clone.mockClear();

        await open([ "b" ]);
        expect(find<HTMLInputElement>("input").value).toBe("");
        await submit();
        expect(logError).toHaveBeenCalledOnce();
        expect(container.querySelector("form")).not.toBeNull();
        expect(clone).not.toHaveBeenCalled();

        await pickTarget();
        await submit();
        await vi.waitFor(() => expect(clone.mock.calls).toEqual([ [ "b", targetBranchId, "" ] ]));
    });
});
