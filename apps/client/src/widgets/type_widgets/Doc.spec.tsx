import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/doc_renderer", () => ({ default: vi.fn() }));

import appContext from "../../components/app_context";
import Component from "../../components/component";
import renderDoc from "../../services/doc_renderer";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import Doc from "./Doc";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Doc", () => {
    it("announces the page it shows, and hands it to the search of its own split", async () => {
        const trigger = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        let showPage: (page: JQuery<HTMLElement>) => void = () => {};
        const page = new Promise<JQuery<HTMLElement>>((resolve) => { showPage = resolve; });
        vi.mocked(renderDoc).mockReturnValue(page);
        const parent = new Component();
        const note = buildNote({ title: "Intro", type: "doc", "#docName": "share" });

        let container = document.createElement("div");
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <Doc
                        note={note} viewScope={undefined} ntxId="pane"
                        parentComponent={parent} noteContext={undefined}
                    />
                </ParentComponent.Provider>
            );
        });
        const contentEl = container.querySelector(".note-detail-doc-content");
        expect(renderDoc).toHaveBeenCalledExactlyOnceWith(note);

        const other = vi.fn();
        const own = vi.fn();
        void parent.handleEvent("executeWithContentElement", { resolve: other, ntxId: "other" });
        const answered = parent.handleEvent("executeWithContentElement", {
            resolve: own, ntxId: "pane"
        });
        await Promise.resolve();
        expect(own).not.toHaveBeenCalled();
        expect(trigger).not.toHaveBeenCalled();

        showPage($("<div>").html("<h2>Sharing</h2><p>Text</p>"));
        await answered;
        expect(contentEl?.innerHTML).toBe("<div><h2>Sharing</h2><p>Text</p></div>");
        expect(own.mock.calls[0][0][0]).toBe(contentEl);
        expect(other).not.toHaveBeenCalled();
        expect(trigger).toHaveBeenCalledExactlyOnceWith("contentElRefreshed", {
            ntxId: "pane", contentEl
        });
    });
});
