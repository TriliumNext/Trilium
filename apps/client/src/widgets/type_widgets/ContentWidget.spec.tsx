import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)
}));

import type FNote from "../../entities/fnote";
import { renderInto } from "../../test/render";
import ContentWidget, { CONTENT_WIDGETS } from "./ContentWidget";
import type { TypeWidgetProps } from "./type_widget";

const pages = { ...CONTENT_WIDGETS };
afterEach(() => void Object.assign(CONTENT_WIDGETS, pages));

function show(noteId: string) {
    const props = { note: { noteId } as FNote, ntxId: "pane" } as unknown as TypeWidgetProps;
    return renderInto(<ContentWidget {...props} />)
        .querySelector<HTMLElement>(".note-detail-content-widget-content");
}

describe("ContentWidget", () => {
    it("shows the page of the note, styled as options only for an options note", () => {
        const Page = ({ note, ntxId }: TypeWidgetProps) =>
            <div className="page">{note.noteId} in {ntxId}</div>;
        Object.assign(CONTENT_WIDGETS, { _optionsOther: Page, _backendLog: Page });

        const options = show("_optionsOther");
        expect(options?.querySelector(".page")?.textContent).toBe("_optionsOther in pane");
        expect(options?.classList.contains("options")).toBe(true);

        const log = show("_backendLog");
        expect(log?.querySelector(".page")?.textContent).toBe("_backendLog in pane");
        expect(log?.classList.contains("options")).toBe(false);
    });

    it("names a note that has no page", () => {
        expect(show("_optionsRetired")?.textContent)
            .toBe("content_widget.unknown_widget {\"id\":\"_optionsRetired\"}");
    });
});
