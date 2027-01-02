import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewScope } from "../../services/link";

const mocks = vi.hoisted(() => ({
    openContextWithNote: vi.fn(),
    isMobile: vi.fn(() => false),
    /** Follows a link pressed in the popup. */
    navigate: (_notePath: string, _viewScope: object) => {}
}));

vi.mock("../../components/app_context", () => ({
    default: {
        triggerCommand: vi.fn(),
        tabManager: {
            openContextWithNote: mocks.openContextWithNote,
            registerDetachedContext: vi.fn(),
            unregisterDetachedContext: vi.fn()
        }
    }
}));

vi.mock("../../components/note_context", () => ({
    default: class {
        ntxId: string;
        hoistedNoteId: string;
        notePath: string | undefined;
        noteId: string | undefined;
        viewScope: ViewScope | undefined;
        triggerEvent = vi.fn();

        constructor(ntxId: string, hoistedNoteId = "root") {
            this.ntxId = ntxId;
            this.hoistedNoteId = hoistedNoteId;
        }

        async setNote(notePath: string) {
            this.notePath = notePath;
            this.noteId = notePath.split("/").at(-1);
            this.viewScope = { viewMode: "default" };
        }
    }
}));

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

vi.mock("../../services/utils", async (importActual) => {
    const actual = await importActual<typeof import("../../services/utils")>();
    return { ...actual, default: { ...actual.default, isMobile: mocks.isMobile } };
});

interface ModalStubProps {
    children?: ComponentChildren;
    sidebar?: ComponentChildren;
    show?: boolean;
    customTitleBarButtons?: { onClick: () => void }[];
}

vi.mock("../react/Modal", () => ({
    default: ({ children, sidebar, show, customTitleBarButtons }: ModalStubProps) => (
        <div className="modal-stub" data-shown={String(!!show)}>
            {customTitleBarButtons?.map((button) => (
                <button key="maximize" className="maximize-stub" onClick={() => button.onClick()} />
            ))}
            {sidebar}
            {children}
        </div>
    )
}));

vi.mock("../react/hooks/legacy", () => ({
    useLegacyWidget: () => [ <div className="tree-stub" />, {} ]
}));
vi.mock("../react/hooks/content", () => ({
    useContainedLinkNavigation: (_ref: unknown, navigate: typeof mocks.navigate) => {
        mocks.navigate = navigate;
    }
}));
vi.mock("../layout/TitleRow", () => ({ default: () => null }));
vi.mock("../NoteDetail", () => ({ default: () => null }));
vi.mock("../PromotedAttributes", () => ({ default: () => null }));
vi.mock("../note_tree_view", () => ({ loadNoteTree: async () => ({ default: class {} }) }));

import appContext from "../../components/app_context";
import Component from "../../components/component";
import { ParentComponent } from "../react/react_utils";
import TreePopupEditor from "./TreePopupEditor";

let container: HTMLDivElement;
let parent: Component;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.isMobile.mockReturnValue(false);
    container = document.createElement("div");
    document.body.appendChild(container);
    parent = new Component();
});

afterEach(() => {
    act(() => render(null, container));
    container.remove();
});

function mount() {
    act(() => {
        render(
            <ParentComponent.Provider value={parent}>
                <TreePopupEditor />
            </ParentComponent.Provider>,
            container
        );
    });
}

async function openLaunchBarConfig() {
    await act(async () => {
        await parent.handleEvent("openInTreePopup", {
            noteIdOrPath: "root/_hidden/_lbRoot/_lbVisibleLaunchers/_lbZenMode",
            hoistedNoteId: "_lbRoot"
        } as never);
    });
}

describe("TreePopupEditor", () => {
    it("maximizes into a tab hoisted to the same subtree, on the note in view", async () => {
        mount();
        await openLaunchBarConfig();
        expect(container.querySelector(".tree-popup-sidebar > .tree-stub")).not.toBeNull();

        const maximize = container.querySelector<HTMLElement>(".maximize-stub");
        expect(maximize).not.toBeNull();
        await act(async () => maximize?.click());

        expect(mocks.openContextWithNote).toHaveBeenCalledWith(
            "root/_hidden/_lbRoot/_lbVisibleLaunchers/_lbZenMode",
            { hoistedNoteId: "_lbRoot", viewScope: { viewMode: "default" }, activate: true }
        );
        expect(container.querySelector<HTMLElement>(".modal-stub")?.dataset.shown).toBe("false");
    });

    it("offers no maximize on mobile", async () => {
        mocks.isMobile.mockReturnValue(true);
        mount();
        await openLaunchBarConfig();

        expect(container.querySelector<HTMLElement>(".modal-stub")?.dataset.shown).toBe("true");
        expect(container.querySelector(".maximize-stub")).toBeNull();
    });

    it("follows the links into its subtree itself, and hands on the others", async () => {
        mount();
        await openLaunchBarConfig();
        const viewScope = { viewMode: "default" };
        await act(async () => mocks.navigate("root/_hidden/_lbRoot/_lbAvailable", viewScope));
        expect(appContext.triggerCommand).not.toHaveBeenCalled();
        await act(async () => mocks.navigate("root/journal", viewScope));
        expect(appContext.triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "openInPopup", { noteIdOrPath: "root/journal", viewScope });

        // The link that was followed is what the popup shows now.
        await act(async () => container.querySelector<HTMLElement>(".maximize-stub")?.click());
        expect(mocks.openContextWithNote).toHaveBeenCalledExactlyOnceWith(
            "root/_hidden/_lbRoot/_lbAvailable", expect.anything());
    });

    it("rises above another open dialog, and only then", async () => {
        const other = document.body.appendChild(document.createElement("div"));
        const backdrop = document.body.appendChild(document.createElement("div"));
        backdrop.className = "modal-backdrop";
        try {
            mount();
            await openLaunchBarConfig();
            expect(bodyClasses()).toEqual([ "tree-popup-open" ]);
            expect(backdrop.classList.contains("tree-popup-backdrop")).toBe(false);

            other.className = "modal show";
            await openLaunchBarConfig();
            expect(bodyClasses()).toEqual([ "tree-popup-open", "tree-popup-stacked" ]);
            expect(backdrop.classList.contains("tree-popup-backdrop")).toBe(true);

            await act(async () => container.querySelector<HTMLElement>(".maximize-stub")?.click());
            expect(bodyClasses()).toEqual([]);
            expect(backdrop.classList.contains("tree-popup-backdrop")).toBe(false);
        } finally {
            other.remove();
            backdrop.remove();
        }
    });

    function bodyClasses() {
        return [ ...document.body.classList ]
            .filter((name) => name.startsWith("tree-popup")).sort();
    }
});
