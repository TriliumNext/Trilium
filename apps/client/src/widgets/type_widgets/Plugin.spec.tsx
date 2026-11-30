import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPluginNoteType, splitEditorProps } = vi.hoisted(() => ({
    getPluginNoteType: vi.fn(),
    splitEditorProps: [] as Record<string, unknown>[]
}));

vi.mock("../../services/plugins", () => ({ getPluginNoteType }));
vi.mock("../../services/i18n", () => ({ t: (key: string, params: object) => `${key} ${JSON.stringify(params)}` }));
vi.mock("./helpers/SvgSplitEditor", () => ({
    default: (props: Record<string, unknown>) => {
        splitEditorProps.push(props);
        return <div className="fake-split-editor" />;
    }
}));

import type FNote from "../../entities/fnote";
import { pluginUi } from "../../services/plugin_ui";
import Plugin, { Unsupported } from "./Plugin";
import type { TypeWidgetProps } from "./type_widget";

const container = document.createElement("div");
document.body.appendChild(container);

const props = (note: Partial<FNote>) => ({ note, ntxId: "pane", noteContext: undefined }) as unknown as TypeWidgetProps;

describe("Plugin type widget", () => {
    afterEach(async () => {
        await act(async () => render(null, container));
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("renders the component of the note's MIME type, which reads the note it displays", async () => {
        getPluginNoteType.mockImplementation(async (mime: string) => function NoteType() {
            return <p>{`${mime} shows ${pluginUi.useNote().noteId}`}</p>;
        });

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
        await vi.waitFor(() => expect(container.textContent).toBe("application/x-one shows n1"));

        await act(async () => render(<Plugin {...props({ noteId: "n2", mime: "application/x-two" })} />, container));
        await vi.waitFor(() => expect(container.textContent).toBe("application/x-two shows n2"));
    });

    it("shows the error of a component that fails, and of one that reads the note outside a note type", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        getPluginNoteType.mockResolvedValue(() => {
            throw new Error("boom");
        });

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-broken" })} />, container));
        await vi.waitFor(() => expect(container.textContent)
            .toBe(`plugins.note-type-error {"mime":"application/x-broken","message":"boom"}`));

        function Outside() {
            pluginUi.useNote();
            return null;
        }
        expect(() => render(<Outside />, document.createElement("div"))).toThrow("only inside the note type component");
    });

    it("gives the split editor the note and what the plugin component passes", async () => {
        const renderSvg = (content: string) => `drawn: ${content}`;
        const highlight = { token: () => null };
        const samples = [ { name: "Reel", content: "X:1" }, { name: "Jig", content: "X:2" } ];
        getPluginNoteType.mockResolvedValue(() => (
            <pluginUi.SvgSplitEditor
                renderSvg={renderSvg} placeholder="Type ABC"
                samples={samples} highlight={highlight}
            />
        ));
        const note = { noteId: "n1", mime: "text/vnd.abc" };

        await act(async () => render(<Plugin {...props(note)} />, container));
        await vi.waitFor(() => expect(container.querySelector(".fake-split-editor")).not.toBeNull());

        expect(splitEditorProps.at(-1)).toMatchObject({
            note, ntxId: "pane", noteType: "plugin", attachmentTitle: "plugin-export.svg", placeholder: "Type ABC", samples
        });
        // The picture goes through the plugin's function, then is made to follow the theme.
        const drawn = await (splitEditorProps.at(-1)?.renderSvg as (content: string) => Promise<string>)("<svg></svg>");
        expect(drawn).toMatch(/^drawn: <svg><style>svg:root .*<\/style><\/svg>$/);

        const setStreamLanguage = vi.fn();
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)({ setStreamLanguage });
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)(null);
        expect(setStreamLanguage.mock.calls).toEqual([ [ highlight ] ]);
    });

    it("says why a note cannot be displayed", async () => {
        await act(async () => render(<Unsupported {...props({ type: "plugin", mime: "application/x-missing" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.missing-plugin {"mime":"application/x-missing"}`);

        await act(async () => render(<Unsupported {...props({ type: "future" as FNote["type"], mime: "" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.unknown-type {"type":"future"}`);
    });
});
