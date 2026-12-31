import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type FAttribute from "../../../entities/fattribute";
import server from "../../../services/server";
import ws from "../../../services/ws";
import { renderInto } from "../../../test/render";
import type { ActionDefinition } from "../abstract_bulk_action";
import ConvertNoteBulkAction from "./convert_note";
import SaveRevisionBulkAction from "./save_revision";

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n")>()),
    t: (key: string) => key
}));

const attribute = { attributeId: "action1", noteId: "_bulkAction" } as unknown as FAttribute;

let put: MockInstance<typeof server.put>;

beforeEach(() => {
    vi.restoreAllMocks();
    ws.waitForMaxKnownEntityChangeId = vi.fn(async () => {});
    put = vi.spyOn(server, "put").mockResolvedValue(undefined);
});

describe("ConvertNoteBulkAction", () => {
    it("saves the chosen conversion at once, and warns of what it can lose", async () => {
        const action = new ConvertNoteBulkAction(attribute, {} as ActionDefinition);
        const select = renderInto(action.doRender()).querySelector("select");
        if (!select) throw new Error("The action has no list of conversions.");
        const choose = (value: string) => act(async () => {
            select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(action.getConfirmationMessage()).toBeNull();

        await choose("markdownToHtml");
        expect(savedAction()).toEqual({ name: "convertNote", conversion: "markdownToHtml" });
        expect(action.getConfirmationMessage()).toBe("convert_note.warning");
        await choose("htmlToMarkdown");
        expect(action.getConfirmationMessage()).toBe("convert_note.warning_risky");
        await choose("");
        expect(action.getConfirmationMessage()).toBeNull();
    });
});

describe("SaveRevisionBulkAction", () => {
    it("names the revision as typed, before the name is saved", async () => {
        vi.useFakeTimers();
        try {
            const action = new SaveRevisionBulkAction(attribute,
                { revisionName: "Old" } as ActionDefinition);
            const container = renderInto(action.doRender());
            const input = container.querySelector("input");
            expect(input?.value).toBe("Old");
            if (input) input.value = "Before the cleanup";
            await act(async () => { input?.dispatchEvent(new Event("input", { bubbles: true })); });
            expect(action.actionDef.revisionName).toBe("Before the cleanup");
            expect(put).not.toHaveBeenCalled();

            await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
            expect(savedAction())
                .toEqual({ name: "saveRevision", revisionName: "Before the cleanup" });
        } finally {
            vi.useRealTimers();
        }
    });
});

/** The action in the last request that saved it. */
function savedAction() {
    const [ url, body ] = put.mock.lastCall ?? [];
    expect(url).toBe("notes/_bulkAction/attribute");
    const { attributeId, value } = body as { attributeId: string, value: string };
    expect(attributeId).toBe("action1");
    return JSON.parse(value);
}
