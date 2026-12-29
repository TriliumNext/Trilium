import type { CKTextEditor, InlineEmbedSource } from "@triliumnext/ckeditor5";
import { attachmentIcon } from "@triliumnext/commons/src/lib/attachment_roles.js";
import type { VNode } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type TabManager from "../../../components/tab_manager";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import { fakeFrames } from "../../../test/dom_events";

const MediaPreviewStub = vi.hoisted(() => () => null);
const InlineSourceEmbedStub = vi.hoisted(() => () => null);

vi.mock("../../../services/froca", () => ({
    default: { getNote: vi.fn(), getAttachment: vi.fn() }
}));
vi.mock("../../../services/link", () => ({
    default: { createLink: vi.fn() }
}));
vi.mock("../../../services/content_renderer", () => ({
    default: {
        getRenderedContent: vi.fn(),
        getRenderingType: vi.fn(),
        isSelfUpdatingType: (type: string) => type === "canvasDrawing",
        disposeInteractiveContent: vi.fn(),
        mountInteractiveWidget: vi.fn()
    },
    CONTENT_RENDERERS: {
        file: {
            media: async () => ({ default: MediaPreviewStub }),
            sourceEmbed: async () => ({ InlineSourceEmbed: InlineSourceEmbedStub })
        }
    },
    getEmbedContentInfo: (entity: { mime?: string }) => ({
        defaultBoxSize: "resizable",
        hasCompactContent: !!entity.mime?.startsWith("audio/")
    })
}));
vi.mock("./ContentEmbed", () => ({
    default: () => null,
    CompactContentEmbed: () => null,
    ContentEmbedError: () => null,
    getNoteActions: vi.fn()
}));
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    t: (key: string, options?: object) => `${key} ${JSON.stringify(options)}`
}));
vi.mock("../../../services/attachment_actions", () => ({
    getOpenExternallyAction: vi.fn(),
    getDownloadAction: vi.fn()
}));
vi.mock("../../../services/source_embeds", () => ({ getInlineEmbedType: vi.fn() }));
vi.mock("./mount_turns", () => ({ mountInTurn: vi.fn(), mountWaitingEmbeds: vi.fn() }));
vi.mock("../../../menus/link_context_menu", () => ({
    default: {
        openContextMenu: vi.fn(),
        openEmbedContextMenu: vi.fn(),
        getOriginBelow: vi.fn((anchor: Element, target: Element) => ({ anchor, target }))
    }
}));

import appContext from "../../../components/app_context";
import linkContextMenu from "../../../menus/link_context_menu";
import { getDownloadAction, getOpenExternallyAction } from "../../../services/attachment_actions";
import content_renderer from "../../../services/content_renderer";
import froca from "../../../services/froca";
import link from "../../../services/link";
import { getInlineEmbedType, type InlineEmbedType } from "../../../services/source_embeds";
import {
    MountedEmbedContext, registerContentEmbedTools, registerEmbedCaretTarget
} from "./content_embed_tools";
import ContentEmbed, {
    ContentEmbedError,
    getNoteActions,
    type ContentEmbedAction,
    type ContentEmbedProps,
    CompactContentEmbed,
    type CompactContentEmbedProps
} from "./ContentEmbed";
import EmbedHistories from "./embed_history";
import { mountInTurn, mountWaitingEmbeds } from "./mount_turns";
import {
    enterEmbed,
    getAttachmentHref,
    loadEmbeddedAttachment,
    loadEmbeddedNote,
    loadInlineEmbed,
    loadUnknownEmbed,
    loadMediaEmbed,
    openContentEmbedMenu,
    refreshEmbeddedNote,
    setupImageOpening,
    setupTodoCheckboxTaps,
    showsAttachmentSave,
    watchContentEmbeds
} from "./utils";

const note = { noteId: "noteY", getIcon: () => "bx bx-note" } as unknown as FNote;
const attachment = {
    attachmentId: "att1",
    ownerId: "owner",
    role: "file",
    mime: "application/pdf",
    contentLength: 2048
} as unknown as FAttachment;
const ATTACHMENT_SCOPE = { viewMode: "attachments", attachmentId: "att1" };

let title: HTMLElement;
let content: HTMLElement;

beforeEach(() => {
    vi.clearAllMocks();
    title = document.createElement("span");
    content = document.createElement("div");
    vi.mocked(froca.getNote).mockResolvedValue(note);
    vi.mocked(froca.getAttachment).mockResolvedValue(attachment);
    vi.mocked(link.createLink).mockResolvedValue($(title));
    vi.mocked(content_renderer.getRenderedContent)
        .mockResolvedValue({ $renderedContent: $(content), type: "pdf" } as never);
});

function action(title: string): ContentEmbedAction {
    return { title, icon: `bx bx-${title}`, run: vi.fn() };
}

/** The embed box mounted last, and the element it was mounted in. */
function lastMount() {
    const call = vi.mocked(content_renderer.mountInteractiveWidget).mock.lastCall;
    if (!call) {
        throw new Error("Expected a mounted embed box.");
    }
    const vnode = call[0] as VNode<ContentEmbedProps & CompactContentEmbedProps>;
    return { type: vnode.type, props: vnode.props, container: call[1] };
}

afterEach(() => {
    document.body.replaceChildren();
});

/** Puts `element` in the page, where the embeds that load are. */
function inPage<T extends HTMLElement>(element: T) {
    document.body.append(element);
    return element;
}

function createWrapper() {
    const wrapper = inPage(document.createElement("div"));
    wrapper.className = "include-note-wrapper";
    return wrapper;
}

describe("loadEmbeddedNote", () => {
    it("mounts a box with the note, whose embeds show in boxes too", async () => {
        const wrapper = createWrapper();
        const seenNoteIds = new Set([ "host" ]);

        await loadEmbeddedNote("noteY", $(wrapper), "medium", { seenNoteIds });

        expect(link.createLink).toHaveBeenCalledWith("noteY", {
            showTooltip: false,
            showNoteIcon: true
        });
        expect(content_renderer.getRenderedContent).toHaveBeenCalledWith(note, {
            interactive: true,
            embedBoxes: true,
            seenNoteIds: new Set([ "host" ]),
            mediaEnvironment: "embedded",
            hasDisplayModes: true
        });
        // The renderer adds the note to the set it is given.
        expect(vi.mocked(content_renderer.getRenderedContent).mock.lastCall?.[1]?.seenNoteIds)
            .not.toBe(seenNoteIds);
        const mount = lastMount();
        expect(mount.type).toBe(ContentEmbed);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            boxSize: "medium",
            title,
            content,
            contentType: "pdf",
            notePath: "noteY",
            isExcerpt: false
        });
    });

    it("mounts a box that tells a note no longer exists", async () => {
        vi.mocked(froca.getNote).mockResolvedValue(null);
        const wrapper = createWrapper();

        await loadEmbeddedNote("noteY", $(wrapper), "small");

        expect(froca.getNote).toHaveBeenCalledWith("noteY", true);
        expect(link.createLink).not.toHaveBeenCalled();
        expect(content_renderer.getRenderedContent).not.toHaveBeenCalled();
        const mount = lastMount();
        expect(mount.type).toBe(ContentEmbedError);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            boxSize: "small",
            icon: "bx bx-error-alt",
            text: 'include_note.missing_note {"noteId":"noteY"}'
        });
    });

    it("mounts a Compact box with the note's path, without the note or a caption", async () => {
        const actions = [ action("edit"), action("open") ];
        vi.mocked(getNoteActions).mockReturnValue(actions);
        const figure = inPage(document.createElement("figure"));
        figure.className = "include-note";
        figure.dataset.boxSize = "compact";
        figure.innerHTML = "<figcaption>Caption</figcaption>";

        await loadEmbeddedNote("noteY", $(figure));

        expect(link.createLink).toHaveBeenCalledWith("noteY", {
            showTooltip: false,
            showNotePath: true
        });
        expect(content_renderer.getRenderedContent).not.toHaveBeenCalled();
        expect(getNoteActions).toHaveBeenCalledWith("noteY");
        const mount = lastMount();
        expect(mount.type).toBe(CompactContentEmbed);
        expect([ ...figure.childNodes ]).toEqual([ mount.container ]);
        expect(mount.props).toEqual({
            icon: "bx bx-note",
            title,
            notePath: "noteY",
            actions
        });
    });
});

describe("loadEmbeddedNote of blocks", () => {
    it("shows only the blocks, and opens the note at them", async () => {
        const wrapper = createWrapper();
        const figure = inPage(document.createElement("figure"));
        figure.className = "include-note";
        figure.dataset.boxSize = "compact";

        const onBlockChange = vi.fn();
        await loadEmbeddedNote("noteY", $(wrapper), "medium", { block: "b1:b2", onBlockChange });

        const viewScope = { block: "b1:b2" };
        expect(link.createLink)
            .toHaveBeenCalledWith("noteY", expect.objectContaining({ viewScope }));
        expect(content_renderer.getRenderedContent).toHaveBeenCalledWith(note,
            expect.objectContaining({ block: "b1:b2", onBlockChange }));
        expect(lastMount().props).toMatchObject({ viewScope, isExcerpt: true });

        await loadEmbeddedNote("noteY", $(figure), undefined, { block: "b1" });

        expect(lastMount().type).toBe(CompactContentEmbed);
        expect(lastMount().props.viewScope).toEqual({ block: "b1" });
        expect(lastMount().container.classList.contains("excerpt")).toBe(true);
    });

    it("marks the wrapper of an excerpt, and unmarks it for a whole note", async () => {
        const wrapper = createWrapper();

        await loadEmbeddedNote("noteY", $(wrapper), "medium", { block: "b1" });
        expect(wrapper.className).toBe("include-note-wrapper excerpt");

        await loadEmbeddedNote("noteY", $(wrapper), "medium");
        expect(wrapper.className).toBe("include-note-wrapper");
        expect(lastMount().props.isExcerpt).toBe(false);
    });
});

describe("loadEmbeddedAttachment", () => {
    it("mounts a box with the attachment, opened in its note", async () => {
        const wrapper = createWrapper();

        await loadEmbeddedAttachment("att1", $(wrapper), "full");

        expect(froca.getAttachment).toHaveBeenCalledWith("att1", true);
        expect(link.createLink).toHaveBeenCalledWith("owner", {
            showTooltip: false,
            showNoteIcon: true,
            viewScope: ATTACHMENT_SCOPE
        });
        expect(content_renderer.getRenderedContent).toHaveBeenCalledWith(attachment, {
            interactive: true,
            embedBoxes: true,
            seenNoteIds: new Set(),
            mediaEnvironment: "embedded",
            hasDisplayModes: true
        });
        const mount = lastMount();
        expect(mount.type).toBe(ContentEmbed);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            boxSize: "full",
            title,
            content,
            contentType: "pdf",
            notePath: "owner",
            viewScope: ATTACHMENT_SCOPE
        });
    });

    it("passes the attachment editor to the renderer, and the focus to the box", async () => {
        const attachmentEditor = { canEdit: vi.fn() } as never;
        const histories = new EmbedHistories(() => null);

        await loadEmbeddedAttachment("att1", $(createWrapper()), "medium", {
            attachmentEditor,
            histories,
            isFocused: true
        });

        expect(content_renderer.getRenderedContent).toHaveBeenCalledWith(attachment, {
            interactive: true,
            embedBoxes: true,
            seenNoteIds: new Set(),
            mediaEnvironment: "embedded",
            hasDisplayModes: true,
            attachmentEditor,
            histories
        });
        expect(lastMount().props).toMatchObject({ isFocusedOnMount: true });
    });

    it("renders a code file or note in the language and lines that its embed sets", async () => {
        const wrapper = createWrapper();
        const embed = inPage(document.createElement("figure"));
        embed.className = "include-note";
        embed.setAttribute("data-code-language", "text/x-sh");
        embed.setAttribute("data-code-wrap-lines", "false");
        embed.setAttribute("data-code-line-numbers", "false");
        embed.append(wrapper);
        const getLastOptions = () =>
            vi.mocked(content_renderer.getRenderedContent).mock.lastCall?.[1];

        await loadEmbeddedAttachment("att1", $(wrapper), "full");
        expect(getLastOptions()).toMatchObject({
            codeLanguage: "text/x-sh", isCodeWrapped: false, hasCodeLineNumbers: false
        });

        // A note keeps its language and line wrapping in its own labels.
        await loadEmbeddedNote("noteY", $(wrapper), "full");
        expect(getLastOptions()).toMatchObject({ hasCodeLineNumbers: false });
        expect(getLastOptions()).not.toHaveProperty("codeLanguage");
        expect(getLastOptions()).not.toHaveProperty("isCodeWrapped");
    });

    it("tells when every box of an attachment shows its saves by itself", async () => {
        const drawing = { ...attachment, title: "Canvas.excalidraw" } as FAttachment;
        vi.mocked(froca.getAttachment).mockResolvedValue(drawing);
        vi.mocked(content_renderer.getRenderingType).mockReturnValue("canvasDrawing");
        const container = inPage(document.createElement("div"));
        const addBox = () => {
            const embed = document.createElement("figure");
            embed.className = "include-note";
            embed.dataset.attachmentId = "att1";
            const wrapper = document.createElement("div");
            wrapper.className = "include-note-wrapper";
            embed.append(wrapper);
            container.append(embed);
            return wrapper;
        };
        const draw = async (wrapper: HTMLElement, type: string) => {
            vi.mocked(content_renderer.getRenderedContent)
                .mockResolvedValueOnce({ $renderedContent: $(content), type } as never);
            await loadEmbeddedAttachment("att1", $(wrapper), "medium");
        };
        expect(showsAttachmentSave(container, drawing)).toBe(false);

        const first = addBox();
        expect(showsAttachmentSave(container, drawing)).toBe(false);
        await draw(first, "canvasDrawing");
        expect(showsAttachmentSave(container, drawing)).toBe(true);

        // A new title, or another type of content, draws the box again.
        expect(showsAttachmentSave(container, { ...drawing, title: "Renamed" } as FAttachment))
            .toBe(false);
        vi.mocked(content_renderer.getRenderingType).mockReturnValueOnce("file");
        expect(showsAttachmentSave(container, drawing)).toBe(false);

        // So does every box, once one of them shows content that does not follow the saves.
        const second = addBox();
        await draw(second, "pdf");
        expect(showsAttachmentSave(container, drawing)).toBe(false);
        await draw(second, "canvasDrawing");
        await draw(first, "pdf");
        expect(showsAttachmentSave(container, drawing)).toBe(false);
    });

    it("mounts a box that tells an attachment no longer exists, at any box size", async () => {
        vi.mocked(froca.getAttachment).mockResolvedValue(null);
        const wrapper = createWrapper();

        await loadEmbeddedAttachment("att1", $(wrapper), "compact");

        expect(link.createLink).not.toHaveBeenCalled();
        expect(content_renderer.getRenderedContent).not.toHaveBeenCalled();
        const mount = lastMount();
        expect(mount.type).toBe(ContentEmbedError);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            boxSize: "compact",
            icon: "bx bx-error-alt",
            text: 'include_note.missing_attachment {"attachmentId":"att1"}'
        });
    });

    it("mounts a Compact box with the size of the attachment, and its file actions", async () => {
        const [ openExternally, download ] = [ action("open-externally"), action("download") ];
        vi.mocked(getOpenExternallyAction).mockReturnValue(openExternally);
        vi.mocked(getDownloadAction).mockReturnValue(download);
        const wrapper = createWrapper();

        await loadEmbeddedAttachment("att1", $(wrapper), "compact");

        expect(link.createLink).toHaveBeenCalledWith("owner", {
            showTooltip: false,
            viewScope: ATTACHMENT_SCOPE
        });
        expect(content_renderer.getRenderedContent).not.toHaveBeenCalled();
        expect(getOpenExternallyAction).toHaveBeenCalledWith(attachment);
        expect(getDownloadAction).toHaveBeenCalledWith(attachment);
        const mount = lastMount();
        expect(mount.type).toBe(CompactContentEmbed);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            icon: attachmentIcon("file", "application/pdf"),
            title,
            description: "2 KiB",
            notePath: "owner",
            viewScope: ATTACHMENT_SCOPE,
            actions: [ openExternally, download ]
        });
    });
});

describe("loadInlineEmbed", () => {
    const source = { language: "text-x-python" } as InlineEmbedSource;
    const component = () => null;
    let embed: HTMLElement;
    let wrapper: HTMLElement;

    beforeEach(() => {
        embed = inPage(document.createElement("figure"));
        embed.className = "include-note";
        wrapper = createWrapper();
        embed.append(wrapper);
        vi.mocked(content_renderer.mountInteractiveWidget).mockReset();
        vi.mocked(mountInTurn).mockReset();
    });

    function setType(type: Partial<InlineEmbedType>) {
        const load = async () => component;
        vi.mocked(getInlineEmbedType).mockReturnValue({
            contentType: "extendedCodeBlock", load, ...type
        });
    }

    /** What was mounted, in order: a vnode, and the element that it was mounted in. */
    function mounts() {
        return vi.mocked(content_renderer.mountInteractiveWidget).mock.calls
            .map(([ vnode, container ]) => ({ vnode, container }));
    }

    it("shows a placeholder in the box until the content mounts in its turn", async () => {
        const placeholder = document.createElement("pre");
        const renderPlaceholder = vi.fn(async () => placeholder);
        setType({ renderPlaceholder });

        await loadInlineEmbed(source, $(wrapper), "full", { isFocused: false });
        expect(renderPlaceholder).toHaveBeenCalledExactlyOnceWith(source, embed);
        expect(mounts()).toHaveLength(1);
        const { container: boxContainer, vnode: box } = mounts()[0];
        expect([ boxContainer, box.type ]).toEqual([ wrapper, ContentEmbed ]);
        expect(box.props).toMatchObject({ boxSize: "full", contentType: "extendedCodeBlock" });

        const [ shown, container, mount ] = vi.mocked(mountInTurn).mock.calls[0];
        expect(placeholder.parentElement).toBe(shown);
        expect(shown.parentElement).toBe(box.props.content);
        expect(shown.className).toBe("source-embed");
        expect(container.className).toBe("source-embed");
        expect(container.parentElement).toBeNull();

        const newEmbed = inPage(document.createElement("figure"));
        newEmbed.className = "include-note";
        newEmbed.append(wrapper);
        await mount();
        expect(mounts()).toHaveLength(2);
        const { container: contentContainer, vnode: provider } = mounts()[1];
        expect(contentContainer).toBe(container);
        expect(provider.type).toBe(MountedEmbedContext.Provider);
        expect(provider.props.value).toBe(newEmbed);
        expect(provider.props.children).toMatchObject({
            type: InlineSourceEmbedStub, props: { source, component }
        });
    });

    it("mounts the content before its box where it cannot wait for a turn", async () => {
        const renderPlaceholder = vi.fn(async () => document.createElement("pre"));
        const shown = createWrapper();
        shown.append(document.createElement("div"));
        embed.append(shown);
        const nestedEmbed = document.createElement("figure");
        nestedEmbed.className = "include-note";
        const nested = nestedEmbed.appendChild(document.createElement("div"));
        nested.className = "include-note-wrapper";
        const loads: [ HTMLElement, Parameters<typeof loadInlineEmbed>[3], boolean? ][] = [
            [ wrapper, { isFocused: true } ],
            [ shown, { isFocused: false } ],
            [ nested, { isFocused: false, isNested: true } ],
            [ wrapper, { isFocused: false }, false ]
        ];
        for (const [ target, options, hasPlaceholder = true ] of loads) {
            vi.mocked(content_renderer.mountInteractiveWidget).mockReset();
            setType(hasPlaceholder ? { renderPlaceholder } : {});
            await loadInlineEmbed(source, $(target), "full", options);

            expect(mounts().map(({ vnode }) => vnode.type))
                .toEqual([ InlineSourceEmbedStub, ContentEmbed ]);
            const [ content, box ] = mounts();
            expect(box.container).toBe(target);
            expect(box.vnode.props.content.contains(content.container)).toBe(true);
            expect(box.vnode.props.isFocusedOnMount).toBe(options.isFocused || undefined);
        }
        expect(renderPlaceholder).not.toHaveBeenCalled();
        expect(mountInTurn).not.toHaveBeenCalled();
    });
});

describe("enterEmbed", () => {
    it("puts the caret in the content, once it has mounted if it still waits", async () => {
        const embed = inPage(document.createElement("figure"));
        const content = embed.appendChild(document.createElement("div"));
        const enter = vi.fn(() => true);
        vi.mocked(mountWaitingEmbeds).mockReset().mockReturnValue(null);

        const unregister = registerEmbedCaretTarget(content, { enter });
        expect(enterEmbed(embed, "start")).toBe(true);
        expect(enter).toHaveBeenCalledExactlyOnceWith("start");
        // The blocks of an included note can wait while its own editor takes the caret.
        expect(mountWaitingEmbeds).not.toHaveBeenCalled();
        unregister();
        enter.mockClear();
        expect(enterEmbed(embed, "start")).toBe(false);

        let finishMounting = () => {};
        vi.mocked(mountWaitingEmbeds).mockReturnValue(new Promise((resolve) => {
            finishMounting = resolve;
        }));
        expect(enterEmbed(embed, "end")).toBe(true);
        expect(mountWaitingEmbeds).toHaveBeenLastCalledWith([ embed ]);
        const unregisterMounted = registerEmbedCaretTarget(content, { enter });
        await Promise.resolve();
        expect(enter).not.toHaveBeenCalled();
        finishMounting();
        await vi.waitFor(() => expect(enter).toHaveBeenCalledExactlyOnceWith("end"));
        unregisterMounted();
    });
});

describe("loadUnknownEmbed", () => {
    it("mounts an error box in the editor's wrapper, even before it is in the page", async () => {
        const wrapper = document.createElement("div");
        wrapper.className = "include-note-wrapper";

        await loadUnknownEmbed(wrapper, "small");

        const mount = lastMount();
        expect(mount.type).toBe(ContentEmbedError);
        expect(mount.container).toBe(wrapper);
        expect(mount.props).toEqual({
            boxSize: "small",
            icon: "bx bx-error",
            text: "include_note.unknown_kind undefined"
        });
    });

    it("mounts it in a wrapper of its own in a read-only box", async () => {
        const box = inPage(document.createElement("section"));
        box.className = "include-note";

        await loadUnknownEmbed(box, undefined);

        const { type, container } = lastMount();
        expect(type).toBe(ContentEmbedError);
        expect(container.parentElement).toBe(box);
        expect(container.className).toBe("include-note-wrapper");
    });
});

describe("loadMediaEmbed", () => {
    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

    it("mounts the cover of the video under its title, even before it is in the page", async () => {
        const wrapper = document.createElement("div");
        wrapper.className = "include-note-wrapper";

        await loadMediaEmbed({
            url,
            embedType: "youtube",
            title: "A <video>",
            image: "api/attachments/abc123/image/youtube-dQw4w9WgXcQ.jpg"
        }, wrapper);

        const { type, props, container } = lastMount();
        expect(type).toBe(ContentEmbed);
        expect(container).toBe(wrapper);
        expect(props).toEqual({
            title: expect.any(HTMLElement),
            content: expect.any(HTMLElement),
            contentType: "mediaEmbed"
        });
        expect(props.title?.outerHTML).toBe(`<span><span class="bx bxl-youtube"></span>`
            + `<a href="${url}" target="_blank" rel="noopener noreferrer">A &lt;video&gt;</a>`
            + `</span>`);
        expect(props.content.className).toBe("rendered-content");
        const facade = props.content.querySelector(".link-embed-video > .link-embed-video-facade");
        expect(facade?.getAttribute("data-video-id")).toBe("dQw4w9WgXcQ");
        expect(facade?.querySelector("img")?.getAttribute("src"))
            .toBe("api/attachments/abc123/image/youtube-dQw4w9WgXcQ.jpg");
    });

    it("titles a video by its host without a title, and opens its menu in the editor", async () => {
        await loadMediaEmbed({ url, embedType: "youtube" }, createWrapper(), { hasMenu: true });

        const { props } = lastMount();
        expect(props.title?.textContent).toBe("www.youtube.com");
        const origin = { pageX: 1, pageY: 2, target: null };
        props.openMenu?.(origin);
        expect(linkContextMenu.openEmbedContextMenu).toHaveBeenCalledExactlyOnceWith(origin);
    });

    it("mounts the media player for a video or an audio file, named by its file name", async () => {
        const mounts = vi.mocked(content_renderer.mountInteractiveWidget);
        const fileUrl = "https://example.com/media/clip.mp4";
        await loadMediaEmbed({
            url: fileUrl, embedType: "video", image: "api/attachments/abc/image/clip.jpg"
        }, createWrapper());

        const [ player, media ] = mounts.mock.calls[0] ?? [];
        const playerProps = (player as VNode<{ source: object; environment: string }>).props;
        expect((player as VNode).type).toBe(MediaPreviewStub);
        expect(playerProps).toEqual({
            source: expect.objectContaining({
                id: fileUrl, kind: "video", streamUrl: fileUrl, isExternal: true,
                title: "clip.mp4", poster: "api/attachments/abc/image/clip.jpg"
            }),
            environment: "embedded"
        });
        const { props } = lastMount();
        expect(media?.className).toBe("rendered-media");
        expect(media?.parentElement).toBe(props.content);
        expect(props.title?.innerHTML).toBe(`<span class="bx bx-movie"></span>`
            + `<a href="${fileUrl}" target="_blank" rel="noopener noreferrer">clip.mp4</a>`);

        await loadMediaEmbed({ url: "https://example.com/a.mp3", embedType: "audio" },
            createWrapper());
        expect(lastMount().props.title?.querySelector(".bx-music")).not.toBeNull();
    });

    it("sizes the box by the box size it is given, over the one in the page", async () => {
        const mounts = vi.mocked(content_renderer.mountInteractiveWidget);
        const hasPlayer = () => mounts.mock.calls
            .some(([ vnode ]) => (vnode as VNode).type === MediaPreviewStub);
        const video = { url: "https://example.com/media/clip.mp4", embedType: "video" } as const;
        const figure = inPage(document.createElement("figure"));
        figure.className = "include-note";
        figure.dataset.boxSize = "compact";
        const wrapper = document.createElement("div");
        wrapper.className = "include-note-wrapper";
        figure.append(wrapper);

        await loadMediaEmbed(video, wrapper, { boxSize: "resizable" });
        expect(hasPlayer()).toBe(true);

        mounts.mockClear();
        figure.dataset.boxSize = "resizable";
        await loadMediaEmbed(video, wrapper, { boxSize: "compact" });
        expect(hasPlayer()).toBe(false);

        const detached = document.createElement("div");
        detached.className = "include-note-wrapper";
        await loadMediaEmbed({ url: "https://example.com/a.mp3", embedType: "audio" }, detached,
            { boxSize: "compact" });
        expect([ hasPlayer(), lastMount().props.boxSize ]).toEqual([ true, "compact" ]);
    });

    it("drops a load that a later one into the same box overtook", async () => {
        const wrapper = createWrapper();
        const first = loadMediaEmbed({ url: "https://example.com/a.mp3", embedType: "audio" },
            wrapper);
        await loadMediaEmbed({ url, embedType: "youtube" }, wrapper);
        await first;

        const boxes = vi.mocked(content_renderer.mountInteractiveWidget).mock.calls
            .filter(([ vnode ]) => (vnode as VNode).type === ContentEmbed);
        expect(boxes).toHaveLength(1);
        expect(content_renderer.disposeInteractiveContent).toHaveBeenCalledOnce();
    });
});

describe("the element an embed box is mounted in", () => {
    it("is a wrapper created in a read-only embed ahead of its caption", async () => {
        const figure = inPage(document.createElement("figure"));
        figure.className = "include-note";
        figure.dataset.boxSize = "expandable";
        figure.innerHTML = "&nbsp;<figcaption>Caption</figcaption>";
        const caption = figure.querySelector("figcaption");

        await loadEmbeddedNote("noteY", $(figure));

        const { container, props } = lastMount();
        expect(caption).not.toBeNull();
        expect([ ...figure.childNodes ]).toEqual([ container, caption ]);
        expect(container.className).toBe("include-note-wrapper");
        expect(props.boxSize).toBe("expandable");

        // Loading again, as a refresh does, reuses the wrapper.
        await loadEmbeddedNote("noteY", $(figure), "small");
        expect(lastMount().container).toBe(container);
        expect(lastMount().props.boxSize).toBe("small");
    });

    it("is a wrapper created in a legacy <section> embed", async () => {
        const section = inPage(document.createElement("section"));
        section.className = "include-note";
        section.dataset.boxSize = "medium";

        await loadEmbeddedNote("noteY", $(section));

        expect([ ...section.childNodes ]).toEqual([ lastMount().container ]);
        expect(lastMount().props.boxSize).toBe("medium");
    });

    it("is the wrapper an editor embed holds, leaving the editor's own elements", async () => {
        const figure = inPage(document.createElement("figure"));
        figure.className = "include-note ck-widget";
        figure.dataset.boxSize = "full";
        const wrapper = createWrapper();
        const caption = document.createElement("figcaption");
        const typeAround = document.createElement("div");
        figure.append(wrapper, caption, typeAround);

        await loadEmbeddedAttachment("att1", $(figure));

        expect(lastMount().container).toBe(wrapper);
        expect(lastMount().props.boxSize).toBe("full");
        expect([ ...figure.children ]).toEqual([ wrapper, caption, typeAround ]);
    });
});

describe("an embed that leaves the page while it loads", () => {
    it("gets no box, and the content rendered for it is disposed", async () => {
        const loads: [ (wrapper: HTMLElement) => Promise<void>, boolean ][] = [
            [ (wrapper) => loadEmbeddedNote("noteY", $(wrapper), "medium"), true ],
            [ (wrapper) => loadEmbeddedNote("noteY", $(wrapper), "compact"), false ],
            [ (wrapper) => loadEmbeddedAttachment("att1", $(wrapper), "full"), true ],
            [ (wrapper) => loadEmbeddedAttachment("att1", $(wrapper), "compact"), false ]
        ];

        for (const [ load, rendersContent ] of loads) {
            vi.mocked(content_renderer.mountInteractiveWidget).mockClear();
            vi.mocked(content_renderer.disposeInteractiveContent).mockClear();
            const wrapper = createWrapper();
            vi.mocked(link.createLink).mockImplementation(async () => {
                wrapper.remove();
                return $(title);
            });

            await load(wrapper);

            expect(content_renderer.mountInteractiveWidget).not.toHaveBeenCalled();
            expect(vi.mocked(content_renderer.disposeInteractiveContent).mock.calls
                .map(([ $element ]) => $element[0])).toEqual(rendersContent ? [ content ] : []);
        }
    });

    it("gets its box out of the page while nested in content still rendering", async () => {
        const loads: ((wrapper: HTMLElement) => Promise<void>)[] = [
            (wrapper) => loadEmbeddedNote("noteY", $(wrapper), "medium", { isNested: true }),
            (wrapper) => loadEmbeddedNote("noteY", $(wrapper), "compact", { isNested: true }),
            (wrapper) => loadEmbeddedAttachment("att1", $(wrapper), "full", { isNested: true }),
            (wrapper) => loadEmbeddedAttachment("att1", $(wrapper), "compact", { isNested: true })
        ];

        for (const load of loads) {
            vi.mocked(content_renderer.mountInteractiveWidget).mockClear();
            const wrapper = document.createElement("div");
            wrapper.className = "include-note-wrapper";

            await load(wrapper);

            expect(lastMount().container).toBe(wrapper);
            expect(content_renderer.disposeInteractiveContent).not.toHaveBeenCalled();
        }
    });
});

describe("refreshEmbeddedNote", () => {
    it("reloads every embed of the note, of either element", async () => {
        const container = inPage(document.createElement("div"));
        container.innerHTML = `<figure class="include-note" data-note-id="noteY"></figure>`
            + `<section class="include-note" data-note-id="noteY" data-block="b1"></section>`
            + `<figure class="include-note" data-note-id="other"></figure>`;
        const [ figure, section ] = [ ...container.children ];
        const histories = new EmbedHistories(() => null);

        refreshEmbeddedNote(container, "noteY", { histories });

        await vi.waitFor(() => {
            expect(content_renderer.mountInteractiveWidget).toHaveBeenCalledTimes(2);
        });
        const mountedIn = vi.mocked(content_renderer.mountInteractiveWidget).mock.calls
            .map(([ , wrapper ]) => wrapper.parentElement);
        expect(mountedIn).toEqual([ figure, section ]);
        expect(vi.mocked(content_renderer.getRenderedContent).mock.calls
            .map(([ , options ]) => [ options?.block, options?.histories ]))
            .toEqual([ [ undefined, histories ], [ "b1", histories ] ]);
    });

    it("reloads a box nested in another read-only, knowing the notes around it", async () => {
        const container = inPage(document.createElement("div"));
        container.innerHTML = `<figure class="include-note" data-note-id="outer" data-block="b2">`
            + `<div class="include-note-wrapper">`
            + `<figure class="include-note" data-attachment-id="att">`
            + `<div class="include-note-wrapper"><figure class="include-note" data-note-id="noteY">`
            + `</figure></div></figure></div></figure>`;
        const histories = new EmbedHistories(() => null);
        const noteEditor = { canEdit: vi.fn() } as never;

        refreshEmbeddedNote(container, "noteY", {
            noteEditor, histories, seenNoteIds: new Set([ "host" ])
        });

        await vi.waitFor(() => {
            expect(content_renderer.mountInteractiveWidget).toHaveBeenCalledTimes(1);
        });
        expect(lastMount().container.parentElement?.dataset.noteId).toBe("noteY");
        const options = vi.mocked(content_renderer.getRenderedContent).mock.lastCall?.[1];
        expect(options?.seenNoteIds).toEqual(new Set([ "host", "att", "outer", "outer:b2" ]));
        expect(options?.noteEditor).toBeUndefined();
        expect(options?.histories).toBeUndefined();
    });
});

describe("watchContentEmbeds", () => {
    let container: HTMLElement;
    const update = vi.fn();
    const editor = { ui: { update } } as unknown as CKTextEditor;

    beforeEach(() => {
        container = document.createElement("div");
        container.innerHTML = `<p>text</p><figure class="include-note"></figure>`
            + `<blockquote><figure class="include-note"></figure></blockquote>`;
        document.body.appendChild(container);
    });

    afterEach(() => {
        container.remove();
        vi.restoreAllMocks();
    });

    function disposed() {
        return vi.mocked(content_renderer.disposeInteractiveContent).mock.calls
            .map(([ $element ]) => $element[0]);
    }

    function flush() {
        return new Promise((resolve) => setTimeout(resolve, 0));
    }

    it("unmounts what is removed from the container, but not what is moved within it", async () => {
        const stop = watchContentEmbeds(container);
        const [ paragraph, embed, quote ] = [ ...container.children ];

        embed.remove();
        quote.remove();
        container.append(quote);
        paragraph.firstChild?.remove();
        await flush();

        expect(disposed()).toEqual([ embed ]);
        stop();
    });

    it("lets the selection extend into the code blocks until it stops", () => {
        container.innerHTML = `<p>text</p><figure class="include-note">
            <div class="type-extendedCodeBlock"></div></figure>`;
        const text = container.querySelector("p")?.firstChild ?? null;
        const extend = () => {
            document.getSelection()?.collapse(text, 4);
            container.dispatchEvent(new KeyboardEvent("keydown", {
                key: "ArrowRight", shiftKey: true, bubbles: true
            }));
            return document.getSelection()?.focusNode;
        };
        const stop = watchContentEmbeds(container);

        expect(extend()).toBe(container);
        stop();
        expect(extend()).toBe(text);
    });

    it("unmounts what is left on stop, and stops watching", async () => {
        const stop = watchContentEmbeds(container);
        const embed = container.querySelector("figure");
        embed?.remove();

        stop();
        expect(disposed()).toEqual([ embed, container ]);

        container.querySelector("blockquote")?.remove();
        await flush();
        expect(disposed()).toHaveLength(2);
    });

    it("updates the editor once in a frame in which embeds add or remove toolbar buttons", () => {
        const provider = { getTools: () => [], execute: vi.fn(), subscribe: () => () => {} };
        const [ first, second, outside ] = [ container, container, document.body ].map((parent) => {
            const element = document.createElement("div");
            parent.append(element);
            return element;
        });
        const frames = fakeFrames();
        update.mockClear();
        const stop = watchContentEmbeds(container, editor);

        const unregisterFirst = registerContentEmbedTools(first, provider);
        const unregisterSecond = registerContentEmbedTools(second, provider);
        expect(update).not.toHaveBeenCalled();
        frames.step();
        expect(update).toHaveBeenCalledTimes(1);
        registerContentEmbedTools(outside, provider)();
        expect(frames.isPending).toBe(false);
        unregisterFirst();
        frames.step();
        expect(update).toHaveBeenCalledTimes(2);

        unregisterSecond();
        stop();
        registerContentEmbedTools(first, provider)();
        frames.step();
        expect(update).toHaveBeenCalledTimes(2);
        outside.remove();
    });
});

describe("openContentEmbedMenu", () => {
    it("opens the menu of the note or attachment an embed shows, below the anchor", async () => {
        const anchor = document.createElement("button");
        const noteEmbed = inPage(document.createElement("figure"));
        noteEmbed.dataset.noteId = "noteY";
        const blockEmbed = inPage(document.createElement("figure"));
        blockEmbed.dataset.noteId = "noteY";
        blockEmbed.dataset.block = "b1";
        const embed = inPage(document.createElement("figure"));
        embed.dataset.attachmentId = "att1";

        await openContentEmbedMenu(noteEmbed, anchor);
        await openContentEmbedMenu(blockEmbed, anchor);
        await openContentEmbedMenu(embed, anchor);

        expect(vi.mocked(linkContextMenu.openContextMenu).mock.calls).toEqual([
            [ "noteY", { anchor, target: noteEmbed }, {} ],
            [ "noteY", { anchor, target: blockEmbed }, { block: "b1" } ],
            [ "owner", { anchor, target: embed }, ATTACHMENT_SCOPE ]
        ]);
    });

    it("opens the commands of the embed itself for a source or media", async () => {
        const anchor = document.createElement("button");
        const source = inPage(document.createElement("figure"));
        source.dataset.language = "mermaid";
        const video = inPage(document.createElement("figure"));
        video.className = "include-note media-embed audio-embed";

        await openContentEmbedMenu(source, anchor);
        await openContentEmbedMenu(video, anchor);

        expect(vi.mocked(linkContextMenu.openEmbedContextMenu).mock.calls).toEqual([
            [ { anchor, target: source } ],
            [ { anchor, target: video } ]
        ]);
        expect(linkContextMenu.openContextMenu).not.toHaveBeenCalled();
    });

    it("opens nothing for an embed of a deleted attachment, or of nothing", async () => {
        vi.mocked(froca.getAttachment).mockResolvedValue(null);
        const embed = inPage(document.createElement("figure"));
        embed.dataset.attachmentId = "att1";

        await openContentEmbedMenu(embed, document.createElement("button"));
        await openContentEmbedMenu(inPage(document.createElement("figure")), document.createElement("button"));

        expect(linkContextMenu.openContextMenu).not.toHaveBeenCalled();
    });
});

describe("getAttachmentHref", () => {
    it("links to the attachment in its note, or to nothing once it is deleted", async () => {
        vi.mocked(froca.getAttachment)
            .mockResolvedValueOnce({ ownerId: "owner" } as unknown as FAttachment)
            .mockResolvedValueOnce(null);

        expect(await getAttachmentHref("att1"))
            .toBe("#root/owner?viewMode=attachments&attachmentId=att1");
        expect(await getAttachmentHref("att1")).toBeNull();
    });
});

describe("setupTodoCheckboxTaps", () => {
    let container: HTMLDivElement;
    let cleanup: () => void;

    beforeEach(() => {
        // Two items, their 16px checkboxes in the gutter of the list, 24px apart.
        container = document.createElement("div");
        container.innerHTML = `
            <ul class="todo-list">
                <li><span class="todo-list__label"><span contenteditable="false"><input type="checkbox"></span></span>First</li>
                <li><span class="todo-list__label"><span contenteditable="false"><input type="checkbox"></span></span>Second</li>
            </ul>`;
        document.body.appendChild(container);
        for (const [ index, checkbox ] of checkboxes().entries()) {
            const top = 100 + index * 24;
            vi.spyOn(checkbox, "getBoundingClientRect").mockReturnValue(
                { left: 15, right: 31, top, bottom: top + 16, width: 16, height: 16 } as DOMRect);
        }
        cleanup = setupTodoCheckboxTaps(container);
    });

    afterEach(() => {
        cleanup();
        container.remove();
        document.getElementById("root-widget")?.remove();
    });

    function checkboxes() {
        return [ ...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ];
    }

    function touch(target: Element, type: string, clientX: number, clientY: number) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        const point = [ { clientX, clientY } ];
        Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : point });
        Object.defineProperty(event, "changedTouches", { value: point });
        target.dispatchEvent(event);
        return event;
    }

    function tap(target: Element, clientX: number, clientY: number) {
        const start = touch(target, "touchstart", clientX, clientY);
        const end = touch(target, "touchend", clientX, clientY);
        return { start, end };
    }

    it("toggles the nearest checkbox, cancelling the touch so the editor does not take the focus", () => {
        const list = container.querySelector("ul");
        expect(list).not.toBeNull();
        if (!list) return;
        const onChange = vi.fn();
        container.addEventListener("change", onChange);
        const [ first, second ] = checkboxes();

        const direct = tap(first, 23, 108);
        expect(first.checked).toBe(true);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(direct.start.defaultPrevented).toBe(true);
        expect(direct.end.defaultPrevented).toBe(true);

        // 6px left of the first box, outside every label.
        const nearMiss = tap(list, 9, 108);
        expect(first.checked).toBe(false);
        expect(second.checked).toBe(false);
        expect(nearMiss.start.defaultPrevented).toBe(true);

        // Between the rows, closer to the second box.
        tap(list, 23, 122);
        expect(first.checked).toBe(false);
        expect(second.checked).toBe(true);
    });

    it("blurs a focused editor whose keyboard is closed, so the toggle does not bring it back", () => {
        const editable = document.createElement("div");
        editable.tabIndex = 0;
        container.appendChild(editable);
        const root = document.createElement("div");
        root.id = "root-widget";
        document.body.appendChild(root);
        const [ first ] = checkboxes();

        root.classList.add("virtual-keyboard-opened");
        editable.focus();
        tap(first, 23, 108);
        expect(first.checked).toBe(true);
        expect(document.activeElement).toBe(editable);

        root.classList.remove("virtual-keyboard-opened");
        tap(first, 23, 108);
        expect(first.checked).toBe(false);
        expect(document.activeElement).not.toBe(editable);
    });

    it("leaves taps away from a checkbox, drags and long presses alone", () => {
        const [ first ] = checkboxes();
        const text = container.querySelector("li");
        expect(text).not.toBeNull();
        if (!text) return;

        const away = tap(text, 120, 108);
        expect(first.checked).toBe(false);
        expect(away.start.defaultPrevented).toBe(false);
        expect(away.end.defaultPrevented).toBe(false);

        touch(first, "touchstart", 23, 108);
        touch(first, "touchmove", 23, 140);
        touch(first, "touchend", 23, 140);
        expect(first.checked).toBe(false);

        // A long press.
        touch(first, "touchstart", 23, 108);
        first.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
        touch(first, "touchend", 23, 108);
        expect(first.checked).toBe(false);
    });

    it("takes a finger that shakes as a tap, but not two fingers", () => {
        const [ first ] = checkboxes();
        touch(first, "touchstart", 23, 108);
        touch(first, "touchmove", 29, 112);
        touch(first, "touchend", 29, 112);
        expect(first.checked).toBe(true);

        const pinch = new Event("touchstart", { bubbles: true, cancelable: true });
        Object.defineProperty(pinch, "touches", {
            value: [ { clientX: 23, clientY: 108 }, { clientX: 90, clientY: 300 } ]
        });
        first.dispatchEvent(pinch);
        const end = touch(first, "touchend", 23, 108);
        expect(first.checked).toBe(true);
        expect(pinch.defaultPrevented).toBe(false);
        expect(end.defaultPrevented).toBe(false);
    });
});

describe("setupImageOpening", () => {
    describe("with an image of the knowledge base", () => {
        const setNote = vi.fn();
        const openTabWithNoteWithHoisting = vi.fn();
        const { tabManager } = appContext;

        beforeEach(() => {
            setNote.mockClear();
            openTabWithNoteWithHoisting.mockClear();
            appContext.tabManager = {
                getActiveContext: () => ({ setNote }), openTabWithNoteWithHoisting
            } as unknown as TabManager;
        });

        afterEach(() => {
            appContext.tabManager = tabManager;
        });

        function showImage(src: string, singleClickOpens = true) {
            const container = inPage(document.createElement("div"));
            setupImageOpening(container, singleClickOpens);
            const image = document.createElement("img");
            image.src = src;
            container.append(image);
            const click = (init: object) => $(image).trigger($.Event("click", init));
            return { image, click };
        }

        /**
         * Presses and releases a button other than the main one, as a browser reports it. Returns
         * whether each event was cancelled.
         */
        function auxClick(target: Element, init: MouseEventInit) {
            return [ "mousedown", "mouseup", "auxclick" ].map((type) => {
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
                target.dispatchEvent(event);
                return event.defaultPrevented;
            });
        }

        it("opens its note in place, and in a tab for a middle or Ctrl click", async () => {
            const { image, click } = showImage("/api/images/img1/photo.png");
            click({ which: 3 });
            click({ which: 1 });
            await vi.waitFor(() => expect(setNote).toHaveBeenCalled());
            expect(setNote.mock.calls).toEqual([ [ "img1", { viewScope: {} } ] ]);
            expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();

            // Shift brings the new tab to the front.
            auxClick(image, { button: 1 });
            auxClick(image, { button: 1, shiftKey: true });
            click({ which: 1, ctrlKey: true });
            click({ which: 1, ctrlKey: true, shiftKey: true });
            await vi.waitFor(() => expect(openTabWithNoteWithHoisting).toHaveBeenCalledTimes(4));
            expect(openTabWithNoteWithHoisting.mock.calls).toEqual(
                [ false, true, false, true ].map((activate) =>
                    [ "img1", { activate, viewScope: {}, placement: "afterCurrent" } ]));
            expect(setNote).toHaveBeenCalledOnce();
        });

        it("keeps a middle click from pasting over the image, and leaves the right button alone", async () => {
            const { image } = showImage("/api/images/img1/photo.png", false);
            expect(auxClick(image, { button: 1 })).toEqual([ true, true, true ]);
            await vi.waitFor(() => expect(openTabWithNoteWithHoisting).toHaveBeenCalledOnce());

            expect(auxClick(image, { button: 2 })).toEqual([ false, false, false ]);
            await Promise.resolve();
            expect(openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
        });

        it("opens one tab once set up again, as a read-only note does when it renders", async () => {
            const { image, click } = showImage("/api/images/img1/photo.png");
            const container = image.parentElement;
            if (container instanceof HTMLDivElement) setupImageOpening(container, true);

            click({ which: 1, ctrlKey: true });
            auxClick(image, { button: 1 });
            await vi.waitFor(() => expect(openTabWithNoteWithHoisting).toHaveBeenCalled());
            await new Promise((resolve) => setTimeout(resolve));
            expect(openTabWithNoteWithHoisting).toHaveBeenCalledTimes(2);
        });

        it("leaves a middle click on a linked image to its link", async () => {
            const { image } = showImage("/api/images/img1/photo.png");
            const link = document.createElement("a");
            link.href = "#root/target";
            image.replaceWith(link);
            link.append(image);
            const onLink = vi.fn();
            link.parentElement?.addEventListener("auxclick", onLink);

            // The link's own handler cancels the last one.
            expect(auxClick(image, { button: 1 })).toEqual([ true, true, false ]);
            await Promise.resolve();
            expect(onLink).toHaveBeenCalledOnce();
            expect(openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        });

        it("waits for a double click where a single one selects the image", async () => {
            const { image, click } = showImage("/api/images/img1/photo.png", false);
            click({ which: 1 });
            await Promise.resolve();
            expect(setNote).not.toHaveBeenCalled();
            $(image).trigger("dblclick");
            await vi.waitFor(() => expect(setNote).toHaveBeenCalledOnce());
        });

        it("opens an attachment at its owner, or as a file once deleted", async () => {
            const open = vi.spyOn(window, "open").mockReturnValue(null);
            const { image, click } = showImage("/api/attachments/att1/image/photo.png");
            vi.mocked(froca.getAttachment).mockResolvedValue(attachment);
            click({ which: 1 });
            await vi.waitFor(() => expect(setNote).toHaveBeenCalledExactlyOnceWith(
                "owner", { viewScope: ATTACHMENT_SCOPE }));
            expect(open).not.toHaveBeenCalled();

            vi.mocked(froca.getAttachment).mockResolvedValue(null);
            click({ which: 1 });
            await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
            expect(open.mock.calls[0][0]).toBe(image.src);
            expect(setNote).toHaveBeenCalledOnce();
            open.mockRestore();
        });
    });

    it("opens the file of an image, unless its address would run script", async () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        const container = inPage(document.createElement("div"));
        setupImageOpening(container, true);

        for (const src of [ "javascript:alert(1)", "https://example.com/a.png" ]) {
            const image = document.createElement("img");
            image.src = src;
            container.append(image);
            // A click opens it in place, and a middle click in a new tab.
            $(image).trigger($.Event("click", { which: 1 }));
            image.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
            $(image).trigger("dblclick");
        }

        await vi.waitFor(() => expect(open.mock.calls.length).toBeGreaterThanOrEqual(3));
        expect(open.mock.calls).toEqual(
            Array(3).fill([ "https://example.com/a.png", "_blank", "noopener,noreferrer" ]));
        open.mockRestore();
    });
});
