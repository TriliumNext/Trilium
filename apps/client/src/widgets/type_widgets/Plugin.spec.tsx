import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
    getPluginNoteType, getPluginManifestOfMime, requireResources, splitEditorProps, spacedUpdates, readOnly, language
} = vi.hoisted(() => ({
    getPluginNoteType: vi.fn(),
    getPluginManifestOfMime: vi.fn(),
    requireResources: vi.fn(),
    splitEditorProps: [] as Record<string, unknown>[],
    spacedUpdates: [] as { options: Record<string, any>, scheduleUpdate: ReturnType<typeof vi.fn> }[],
    readOnly: { value: false },
    language: { id: "en" }
}));

vi.mock("../../services/plugins", () => ({ getPluginNoteType, getPluginManifestOfMime }));
vi.mock("../../services/dialog", () => ({ requireResources }));
vi.mock("../../services/i18n", () => ({
    t: (key: string, params: object) => `${key} ${JSON.stringify(params)}`,
    getCurrentLanguage: () => language.id
}));
vi.mock("../react/hooks/editor", () => ({
    useEditorSpacedUpdate: (options: Record<string, any>) => {
        const spacedUpdate = { options, scheduleUpdate: vi.fn() };
        spacedUpdates.push(spacedUpdate);
        return spacedUpdate;
    }
}));
vi.mock("../react/hooks/note_context", () => ({ useEffectiveReadOnly: () => readOnly.value }));
vi.mock("../react/ImageViewer", () => ({
    default: ({ src, alt, shortcutHints }: { src: string, alt: string, shortcutHints: unknown[] }) =>
        <img src={src} alt={alt} data-hints={shortcutHints.length} />
}));
vi.mock("./helpers/SvgSplitEditor", () => ({
    default: (props: Record<string, unknown>) => {
        splitEditorProps.push(props);
        return <div className="fake-split-editor">{props.previewControls as ComponentChildren}</div>;
    }
}));

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import LoadResults from "../../services/load_results";
import { pluginUi } from "../../services/plugin_ui";
import server from "../../services/server";
import { ParentComponent } from "../react/react_utils";
import { ZOOM_PAN_HINTS } from "../react/zoom_pan_keyboard";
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

    it("keeps the component of a MIME type mounted from one note to the next, and clears its error", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        let mounts = 0;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const { noteId } = pluginUi.useNote();
            pluginUi.useEffect(() => {
                mounts++;
            }, []);
            if (noteId === "broken") throw new Error("boom");
            return <p>{`shows ${noteId}`}</p>;
        });
        const show = (noteId: string) => act(async () => render(<Plugin {...props({ noteId, mime: "application/x-one" })} />, container));

        await show("n1");
        await vi.waitFor(() => expect(container.textContent).toBe("shows n1"));
        await show("n2");
        expect(container.textContent).toBe("shows n2");
        expect(mounts).toBe(1);

        await show("broken");
        expect(container.textContent).toContain("boom");
        await show("n3");
        expect(container.textContent).toBe("shows n3");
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
        const onPlay = vi.fn();
        const samples = [ { name: "Reel", content: "X:1" }, { name: "Jig", content: "X:2" } ];
        getPluginNoteType.mockResolvedValue(() => (
            <pluginUi.SvgSplitEditor
                renderSvg={renderSvg} placeholder="Type ABC" followsColorScheme
                samples={samples} highlight={highlight}
                previewActions={[ { icon: "bx-play", title: "Play", onClick: onPlay }, { icon: "bx-stop", title: "Stop", onClick() {}, disabled: true } ]}
            />
        ));
        const note = { noteId: "n1", mime: "text/vnd.abc" };

        await act(async () => render(<Plugin {...props(note)} />, container));
        await vi.waitFor(() => expect(container.querySelector(".fake-split-editor")).not.toBeNull());

        expect(splitEditorProps.at(-1)).toMatchObject({
            note, ntxId: "pane", noteType: "plugin", attachmentTitle: "plugin-export.svg", placeholder: "Type ABC", samples
        });
        expect(splitEditorProps.at(-1)).toMatchObject({ renderSvg, followsColorScheme: true });

        const setStreamLanguage = vi.fn();
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)({ setStreamLanguage });
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)(null);
        expect(setStreamLanguage.mock.calls).toEqual([ [ highlight ] ]);

        const buttons = [ ...container.querySelectorAll<HTMLButtonElement>(".fake-split-editor button") ];
        expect(buttons.map((button) => button.disabled)).toEqual([ false, true ]);
        expect(buttons[0].classList.contains("bx-play")).toBe(true);
        buttons[0].click();
        expect(onPlay).toHaveBeenCalledTimes(1);
    });

    it("tells a note type whether a resource of its manifest is on the device, and downloads it", async () => {
        getPluginManifestOfMime.mockReturnValue({
            id: "my_plugin", resources: [ { id: "big_editor", size: 2048, sha256: `0123456789ab${"c".repeat(52)}` } ]
        });
        const getResources = vi.spyOn(server, "getWithSilentErrors");
        let resource: ReturnType<typeof pluginUi.useResource> | undefined;
        const show = async (id: string) => {
            getPluginNoteType.mockResolvedValue(function NoteType() {
                resource = pluginUi.useResource(id);
                return <p>{resource.status}</p>;
            });
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-shape" })} />, container));
        };

        getResources.mockResolvedValue({ resources: [ { installed: false } ] });
        await show("big_editor");
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));
        expect(getPluginManifestOfMime).toHaveBeenCalledWith("application/x-shape");
        expect(getResources).toHaveBeenCalledWith("resources?ids=plugin.my-plugin.big-editor");
        expect(resource).toMatchObject({ size: 2048, url: undefined });

        // A download that the user cancels leaves the resource missing.
        requireResources.mockResolvedValue(false);
        await act(async () => expect(await resource?.download()).toBe(false));
        expect(requireResources).toHaveBeenCalledWith([ "plugin.my-plugin.big-editor" ]);
        expect(container.textContent).toBe("missing");

        requireResources.mockResolvedValue(true);
        getResources.mockResolvedValue({ resources: [ { installed: true } ] });
        await act(async () => expect(await resource?.download()).toBe(true));
        expect(container.textContent).toBe("installed");
        expect(resource?.url).toBe(new URL("api/plugins/my_plugin/resources/big_editor/0123456789ab/", document.baseURI).href);

        // An app without a resource manager, as the standalone one, answers with an error.
        getResources.mockRejectedValue(new Error("404"));
        await show("big_editor");
        await vi.waitFor(() => expect(container.textContent).toBe("unsupported"));

        vi.spyOn(console, "error").mockImplementation(() => {});
        await show("undeclared");
        await vi.waitFor(() => expect(container.textContent).toContain("declares no resource 'undeclared'"));
    });

    it("loads the content into an editor that the note type draws, and saves it with its picture", async () => {
        const shown: string[] = [];
        let handle: ReturnType<typeof pluginUi.useNoteContent> | undefined;
        let toSave: { content: string, preview?: string } | undefined;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            handle = pluginUi.useNoteContent({
                onContentChange: (content) => shown.push(content),
                getContent: async () => toSave
            });
            return null;
        });
        const note = { noteId: "n1", mime: "application/vnd.jgraph.mxfile" };
        await act(async () => render(<Plugin {...props(note)} />, container));
        await vi.waitFor(() => expect(handle).toBeDefined());

        const { options, scheduleUpdate } = spacedUpdates.at(-1) ?? expect.unreachable();
        expect(options).toMatchObject({ note, noteType: "plugin" });
        options.onContentChange("<mxfile/>");
        expect(shown).toEqual([ "<mxfile/>" ]);

        expect(await options.getData()).toBeUndefined();
        toSave = { content: "<mxfile>1</mxfile>" };
        expect(await options.getData()).toEqual({ content: "<mxfile>1</mxfile>", attachments: undefined });
        toSave = { content: "<mxfile>2</mxfile>", preview: "<svg/>" };
        expect(await options.getData()).toEqual({
            content: "<mxfile>2</mxfile>",
            attachments: [ { role: "image", title: "plugin-export.svg", mime: "image/svg+xml", content: "<svg/>", position: 0 } ]
        });

        expect(handle?.readOnly).toBe(false);
        handle?.scheduleSave();
        expect(scheduleUpdate).toHaveBeenCalledTimes(1);

        // A read-only note is not saved.
        readOnly.value = true;
        try {
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props(note)} />, container));
            await vi.waitFor(() => expect(handle?.readOnly).toBe(true));
            handle?.scheduleSave();
            expect(spacedUpdates.at(-1)?.scheduleUpdate).not.toHaveBeenCalled();
        } finally {
            readOnly.value = false;
        }
    });

    it("gives a note type the picture that its note saved, and shows it in the image viewer", async () => {
        let attachments: { title: string, blobId: string }[] = [];
        const note = {
            noteId: "n1", title: "Flow", mime: "application/vnd.jgraph.mxfile",
            getAttachments: vi.fn(async () => attachments)
        } as unknown as Partial<FNote>;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const preview = pluginUi.useNotePreview();
            return preview.url ? <pluginUi.ImageViewer src={preview.url} alt="the diagram" /> : <p>{preview.status}</p>;
        });
        const host = new Component();
        await act(async () => render((
            <ParentComponent.Provider value={host}>
                <Plugin {...props(note)} />
            </ParentComponent.Provider>
        ), container));
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        // Saved on another device, which the sync reports.
        attachments = [ { title: "other.png", blobId: "b0" }, { title: "plugin-export.svg", blobId: "b1" } ];
        const loadResults = new LoadResults([]);
        loadResults.addAttachmentRow({ attachmentId: "a1", ownerId: "n1", title: "plugin-export.svg" } as never);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
        const image = await vi.waitFor(() => container.querySelector("img") ?? expect.unreachable());
        expect(image.getAttribute("src")).toBe("api/images/n1/Flow?blobId=b1");
        expect(image.getAttribute("alt")).toBe("the diagram");
        // Only the zoom and pan keys: a plugin note has no folder of images to move through.
        expect(image.dataset.hints).toBe(String(ZOOM_PAN_HINTS.length));
    });

    it("keeps the picture of the note on display when the one of an earlier note arrives late", async () => {
        let resolveSlow: (attachments: { title: string, blobId: string }[]) => void = () => {};
        const slow = new Promise<{ title: string, blobId: string }[]>((resolve) => {
            resolveSlow = resolve;
        });
        const first = { noteId: "n1", title: "First", mime: "application/x-one", getAttachments: () => slow };
        const second = { noteId: "n2", title: "Second", mime: "application/x-one", getAttachments: async () => [] };
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const preview = pluginUi.useNotePreview();
            return <p>{preview.url ?? preview.status}</p>;
        });
        const show = (note: object) => act(async () => render(<Plugin {...props(note as Partial<FNote>)} />, container));

        await show(first);
        await vi.waitFor(() => expect(container.textContent).toBe("checking"));
        await show(second);
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        await act(async () => resolveSlow([ { title: "plugin-export.svg", blobId: "b1" } ]));
        expect(container.textContent).toBe("missing");
    });

    it("tells a note type the language of Trilium as a standard language tag", async () => {
        getPluginNoteType.mockResolvedValue(() => <p>{pluginUi.useLanguage()}</p>);
        const shown: string[] = [];
        for (const id of [ "de", "cn", "tw", "pt_br", "en-GB", "en_rtl" ]) {
            language.id = id;
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
            await vi.waitFor(() => expect(container.textContent).not.toBe(""));
            shown.push(container.textContent ?? "");
        }
        language.id = "en";
        expect(shown).toEqual([ "de", "zh-CN", "zh-TW", "pt-BR", "en-GB", "en" ]);
    });

    it("says why a note cannot be displayed", async () => {
        await act(async () => render(<Unsupported {...props({ type: "plugin", mime: "application/x-missing" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.missing-plugin {"mime":"application/x-missing"}`);

        await act(async () => render(<Unsupported {...props({ type: "future" as FNote["type"], mime: "" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.unknown-type {"type":"future"}`);
    });
});
