import type { ComponentProps } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type SplitEditor from "../helpers/SplitEditor";
import type { IconPackPreview } from "./IconPackPreview";

type SplitEditorProps = ComponentProps<typeof SplitEditor>;

const mocks = vi.hoisted(() => ({ editor: undefined as unknown }));

vi.mock("../helpers/SplitEditor", () => ({
    default: (props: SplitEditorProps) => {
        mocks.editor = props;
        return <><div className="editor">{props.editorContent}</div>{props.previewContent}</>;
    }
}));
vi.mock("./IconPackPreview", () => ({
    IconPackPreview: ({ content }: ComponentProps<typeof IconPackPreview>) => (
        <div className="preview">{content}</div>
    )
}));

const { default: IconPack } = await import("./IconPack");

describe("IconPack", () => {
    const { device } = window.glob;
    afterEach(() => { window.glob.device = device; });

    it("edits the source of a code note, and draws what is in the editor", async () => {
        const { container, editor } = await mount("code");
        expect(editor().forceReadOnly).toBe(false);
        expect(editor().editorContent).toBeUndefined();

        await act(async () => editor().onContentChanged?.("edited"));
        expect(container.querySelector(".preview")?.textContent).toBe("edited");
    });

    it("shows the source of a file note as text to read, cut when it is long", async () => {
        const { container, editor } = await mount("file");
        const source = () => container.querySelector(".icon-pack-file-source");
        expect(editor().forceReadOnly).toBe(true);
        expect(source()?.querySelector("pre")?.textContent).toBe("{\"icons\":{}}");
        expect(source()?.querySelector(".alert")).toBeNull();

        const long = await mount("file", "x".repeat(20000));
        const text = long.container.querySelector(".icon-pack-file-source pre")?.textContent ?? "";
        expect(text.length).toBeGreaterThan(0);
        expect(text.length).toBeLessThan(20000);
        expect(long.container.querySelector(".icon-pack-file-source .alert")).not.toBeNull();
    });

    it("lays the preview beside the source on desktop, and over it on mobile", async () => {
        window.glob.device = "desktop";
        expect((await mount("code")).editor().forceOrientation).toBe("horizontal");
        window.glob.device = "mobile";
        expect((await mount("code")).editor().forceOrientation).toBe("vertical");
    });
});

async function mount(type: "code" | "file", content = "{\"icons\":{}}") {
    const note = buildNote({ title: "Icons", type, mime: "application/json", content });
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <IconPack
                note={note} ntxId="pane" noteContext={undefined} viewScope={undefined}
                parentComponent={undefined}
            />
        );
    });
    // The blob of the note loads after its effects ran.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    return { container, editor: () => mocks.editor as SplitEditorProps };
}
