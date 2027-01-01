import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import server from "../../../services/server";
import utils from "../../../services/utils";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import BackendLog from "./BackendLog";
import type { CodeEditorProps } from "./Code";

const mocks = vi.hoisted(() => ({
    props: undefined as CodeEditorProps | undefined,
    scrollToEnd: vi.fn()
}));
vi.mock("./Code", () => ({
    CodeEditor: (props: CodeEditorProps) => {
        mocks.props = props;
        if (props.editorRef && typeof props.editorRef !== "function") {
            props.editorRef.current = {
                scrollToEnd: mocks.scrollToEnd, getText: () => "100% é\n"
            } as unknown as typeof props.editorRef.current;
        }
        return null;
    }
}));

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("BackendLog", () => {
    it("shows the end of the log, and loads it again on a refresh of its tab", async () => {
        const get = vi.spyOn(server, "get").mockResolvedValue("first");
        const component = await mount();
        await vi.waitFor(() => expect(mocks.props?.content).toBe("first"));
        expect(get).toHaveBeenCalledExactlyOnceWith("backend-log");
        expect(mocks.props?.readOnly).toBe(true);
        expect(mocks.props?.lineWrapping).toBe(true);
        // Once for the empty editor, and once for each content.
        await vi.waitFor(() => expect(mocks.scrollToEnd).toHaveBeenCalledTimes(2));

        get.mockResolvedValue("second");
        await act(async () => { component.handleEvent("refreshData", { ntxId: "other" }); });
        expect(get).toHaveBeenCalledOnce();
        await act(async () => { component.handleEvent("refreshData", { ntxId: "ntx" }); });
        expect(mocks.props?.content).toBe("second");
        await vi.waitFor(() => expect(mocks.scrollToEnd).toHaveBeenCalledTimes(3));
    });

    it("downloads the text of the editor under the date", async () => {
        vi.spyOn(server, "get").mockResolvedValue("log");
        const download = vi.spyOn(utils, "triggerDownload").mockImplementation(() => {});
        const component = await mount();
        component.handleEvent("customDownload", { ntxId: "other" });
        expect(download).not.toHaveBeenCalled();
        component.handleEvent("customDownload", { ntxId: "ntx" });
        expect(download).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/^trilium-backend-log-\d{4}-\d{2}-\d{2}\.log$/),
            "data:text/plain;charset=utf-8,100%25%20%C3%A9%0A");
    });
});

async function mount() {
    const note = buildNote({ id: "_backendLog", title: "Log", "#wrapLines": "true" });
    const component = new Component();
    await act(async () => {
        renderInto(
            <ParentComponent.Provider value={component}>
                <BackendLog
                    note={note} ntxId="ntx" noteContext={undefined} viewScope={undefined}
                    parentComponent={component}
                />
            </ParentComponent.Provider>
        );
    });
    return component;
}
