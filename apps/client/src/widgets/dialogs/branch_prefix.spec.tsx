import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type TabManager from "../../components/tab_manager";
import type FBranch from "../../entities/fbranch";
import server from "../../services/server";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import BranchPrefixDialog from "./branch_prefix";

describe("BranchPrefixDialog", () => {
    const originalTabManager = appContext.tabManager;
    let host: Component;
    let container: HTMLElement;
    let put: ReturnType<typeof vi.spyOn>;
    let activeNotePath: string | null;
    let first: FBranch;
    let second: FBranch;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.stubGlobal("logError", vi.fn());
        put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        activeNotePath = null;
        appContext.tabManager = { getActiveContextNotePath: () => activeNotePath } as unknown as TabManager;
        const parent = buildNote({ id: "parent", title: "Parent", children: [
            { id: "a", title: "A" }, { id: "b", title: "B" }
        ] });
        [ first, second ] = parent.getChildBranches();
        first.prefix = "Old";
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><BranchPrefixDialog /></ParentComponent.Provider>);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        appContext.tabManager = originalTabManager;
    });

    async function open(selectedOrActiveBranchIds?: string[]) {
        await act(async () => {
            await host.handleEventInChildren("editBranchPrefix", { selectedOrActiveBranchIds } as never);
        });
    }

    const form = () => container.querySelector("form");
    const input = () => container.querySelector<HTMLInputElement>(".branch-prefix-input");
    const preview = () => [ ...container.querySelectorAll(".preview-list li") ].map((item) => item.textContent?.trim());

    async function typeAndSubmit(prefix: string) {
        const field = input();
        if (!field) throw new Error("expected the dialog to be open");
        await act(async () => {
            field.value = prefix;
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const previewed = preview();
        await act(async () => {
            form()?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        return previewed;
    }

    it("edits the prefix of one branch, starting from its current one", async () => {
        await open([ first.branchId ]);
        expect(input()?.value).toBe("Old");
        expect(preview()).toEqual([ "Old - A" ]);

        expect(await typeAndSubmit("New")).toEqual([ "New - A" ]);
        expect(put).toHaveBeenCalledExactlyOnceWith(`branches/${first.branchId}/set-prefix`, { prefix: "New" });
        expect(form()).toBeNull();
    });

    it("sets one prefix on several branches at once, leaving search results out", async () => {
        await open([ "virt-parent-c", second.branchId, first.branchId ]);
        expect(input()?.value).toBe("");
        expect(preview()).toEqual([ "B", "A" ]);

        await typeAndSubmit("Both");
        expect(put).toHaveBeenCalledExactlyOnceWith(
            "branches/set-prefix-batch", { branchIds: [ second.branchId, first.branchId ], prefix: "Both" });
    });

    it("edits the active note when no branch is given", async () => {
        activeNotePath = "root/parent/a";
        await open();
        expect(preview()).toEqual([ "Old - A" ]);
        await typeAndSubmit("");
        expect(put).toHaveBeenCalledExactlyOnceWith(`branches/${first.branchId}/set-prefix`, { prefix: "" });
    });

    it("stays closed when there is no prefix to edit", async () => {
        const search = buildNote({ id: "search", title: "Search", type: "search", children: [ { id: "c", title: "C" } ] });
        buildNote({ id: "stranger", title: "Stranger" });
        for (const notePath of [ null, "root", "parent/stranger", `root/${search.noteId}/c` ]) {
            activeNotePath = notePath;
            await open();
            expect(form(), String(notePath)).toBeNull();
        }
        await open([ "virt-parent-c" ]);
        expect(form()).toBeNull();
    });

    it("leaves out the branches that no longer exist", async () => {
        await open([ "deleted" ]);
        expect(form()).toBeNull();

        await open([ "deleted", first.branchId ]);
        expect(preview()).toEqual([ "Old - A" ]);
        await typeAndSubmit("New");
        expect(put).toHaveBeenCalledExactlyOnceWith(`branches/${first.branchId}/set-prefix`, { prefix: "New" });
    });
});
