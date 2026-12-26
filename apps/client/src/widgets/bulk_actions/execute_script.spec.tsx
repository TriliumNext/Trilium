import type VanillaCodeMirror from "@triliumnext/codemirror";
import type { RefObject } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type FAttribute from "../../entities/fattribute";
import server from "../../services/server";
import ws from "../../services/ws";
import { renderInto } from "../../test/render";
import type { ActionDefinition } from "./abstract_bulk_action";
import ExecuteScriptBulkAction from "./execute_script";

interface EditorProps {
    content: string;
    editorRef: RefObject<VanillaCodeMirror>;
    onContentChanged(): void;
}

const editor = vi.hoisted(() => ({ props: null as unknown }));

vi.mock("../type_widgets/code/Code", () => ({
    CodeEditor: (props: EditorProps) => {
        editor.props = props;
        return <div className="script-editor" />;
    }
}));

describe("ExecuteScriptBulkAction", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("saves the script as typed, without giving it back to the editor", async () => {
        ws.waitForMaxKnownEntityChangeId = vi.fn(async () => {});
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const attribute = {
            attributeId: "action1", noteId: "_bulkAction"
        } as unknown as FAttribute;
        const action = new ExecuteScriptBulkAction(attribute,
            { script: "note.title = 'Old'" } as ActionDefinition);
        const container = renderInto(action.doRender());
        await vi.waitFor(() =>
            expect(container.querySelector(".script-editor")).not.toBeNull());
        const props = () => editor.props as EditorProps;
        expect(props().content).toBe("note.title = 'Old'");

        vi.useFakeTimers();
        props().editorRef.current = {
            getText: () => "note.title = 'New'"
        } as unknown as VanillaCodeMirror;
        await act(async () => props().onContentChanged());
        await act(async () => { await vi.runAllTimersAsync(); });
        const saved = put.mock.lastCall?.[1] as { value: string } | undefined;
        expect(JSON.parse(saved?.value ?? "{}"))
            .toEqual({ name: "executeScript", script: "note.title = 'New'" });
        expect(props().content).toBe("note.title = 'Old'");
    });
});
