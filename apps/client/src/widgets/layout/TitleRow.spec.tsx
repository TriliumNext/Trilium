import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type FAttachment from "../../entities/fattachment";
import froca from "../../services/froca";
import LoadResults from "../../services/load_results";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import TitleRow from "./TitleRow";

const shown = vi.hoisted(() => ({ attachmentId: undefined as string | undefined }));
vi.mock("../react/hooks/note_context", async (importOriginal) => ({
    ...await importOriginal<typeof import("../react/hooks/note_context")>(),
    useNoteContext: () => ({ viewScope: { attachmentId: shown.attachmentId } })
}));
vi.mock("../note_icon", () => ({ default: () => <i className="note-icon" /> }));
vi.mock("../note_title", () => ({ default: () => <input className="note-title" /> }));
vi.mock("./NoteBadges", () => ({ default: () => <i className="note-badges" /> }));
vi.mock("./VimStatus", () => ({ VimTitleStatus: () => null }));
vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: object) => `${key} ${JSON.stringify(options)}`
}));

describe("TitleRow", () => {
    afterEach(() => {
        shown.attachmentId = undefined;
        vi.restoreAllMocks();
    });

    async function mount(compact = false) {
        const parent = new Component();
        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <TitleRow compact={compact} start={<button className="back" />} />
                </ParentComponent.Provider>
            );
        });
        return { container, parent };
    }

    it("offers the note's title for editing, after what the caller puts first", async () => {
        const { container } = await mount(true);
        const row = container.querySelector(".title-row");
        expect([ ...row?.children ?? [] ].map((child) => child.className))
            .toEqual([ "back", "note-icon", "note-title", "note-badges" ]);
        expect(row?.classList.contains("tn-title-row-compact")).toBe(true);
    });

    it("names the attachment shown instead, and follows its new title", async () => {
        shown.attachmentId = "shownAttachment";
        let title = "Photo";
        const getAttachment = vi.spyOn(froca, "getAttachment")
            .mockImplementation(async () => ({ title }) as FAttachment);
        const { container, parent } = await mount();
        const text = () => container.querySelector(".attachment-title")?.textContent;
        expect(text()).toContain("Photo");
        expect(container.querySelector(".back")).not.toBeNull();
        expect(container.querySelector(".note-title")).toBeNull();
        expect(container.querySelector(".tn-title-row-compact")).toBeNull();

        title = "Renamed";
        const change = async (attachmentId: string) => {
            const loadResults = new LoadResults([]);
            loadResults.addAttachmentRow({ attachmentId } as never);
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
        };
        await change("anotherAttachment");
        expect(getAttachment).toHaveBeenCalledTimes(1);
        await change("shownAttachment");
        expect(getAttachment).toHaveBeenLastCalledWith("shownAttachment");
        expect(text()).toContain("Renamed");
    });
});
