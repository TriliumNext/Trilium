import type { CursorPosition } from "@triliumnext/codemirror";
import type { NoteType } from "@triliumnext/commons";
import { Tooltip } from "bootstrap";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type FAttachment from "../../entities/fattachment";
import FNote from "../../entities/fnote";

// The bar follows whichever note is being read; the tests hand it one directly, along with the tab it
// is read in — neither of which a rendered widget brings with it.
const shownNote = vi.hoisted(() => ({ current: null as FNote | null }));
const contextData = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../react/hooks/tree", async (importOriginal) => {
    const noteContext = { ntxId: "ntx1", getContextData: (key: string) => contextData.get(key) };
    return {
        ...(await importOriginal<typeof import("../react/hooks/tree")>()),
        useActiveNoteContext: () => ({
            note: shownNote.current,
            noteContext,
            hoistedNoteId: "root"
        })
    };
});

// i18next is not initialized under test, so `t()` returns the key and the stub renders the
// components of `Trans` in order.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("react-i18next", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react-i18next")>()),
    Trans: ({ i18nKey, components }: { i18nKey: string; components: Record<string, VNode> }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));

// The attributes panel builds its editor on CKEditor, which is a legacy widget wanting a real parent
// component to be a child of. What the panel is here is a panel that is up or is not.
const editorProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
const editorParent = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../attribute_widgets/AttributeEditor", async () => {
    const { h } = await import("preact");
    const { useContext } = await import("preact/hooks");
    const { ParentComponent } = await import("../react/react_utils");

    return {
        default: (props: Record<string, unknown>) => {
            editorProps.current = props;
            editorParent.current = useContext(ParentComponent);
            return h("div", { class: "attribute-editor-stub" });
        }
    };
});

// The Vim command line slot imports `vim_mode` without awaiting it, and that import graph can
// still be loading once the environment is torn down.
vi.mock("../type_widgets/text/vim_mode", () => ({ setCommandLineSlot: vi.fn() }));

import appContext from "../../components/app_context";
import Component from "../../components/component";
import attributes from "../../services/attributes";
import froca from "../../services/froca";
import LoadResults from "../../services/load_results";
import options from "../../services/options";
import server from "../../services/server";
import * as utils from "../../services/utils";
import { buildNote } from "../../test/easy-froca";
import type { AttributeEditorImperativeHandlers } from "../attribute_widgets/AttributeEditor";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import StatusBar, { useAttributeCount, useUserAttachmentCount } from "./StatusBar";

describe("StatusBar panels", () => {
    let container: HTMLElement;
    let eventHandlers: Map<string, (data: unknown) => void>;

    beforeEach(() => {
        // The badges count what they stand for as the bar is built — attachments, similar notes — and
        // a note with none of either is one fewer thing standing between the panels and the assertion.
        server.get = (async () => []) as unknown as typeof server.get;
        appContext.tabManager = { getActiveContext: () => null } as typeof appContext.tabManager;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        contextData.clear();
        vi.restoreAllMocks();
    });

    it("opens the similar notes panel on the keyboard action, and puts it away on a second press", async () => {
        renderBar();
        expect(container.querySelector(".similar-notes-pane")).toBeNull();

        fire("toggleRibbonTabSimilarNotes");
        // The panel carries the list, which is the whole point of the action reaching the bar at all.
        await waitForElement(".similar-notes-pane .similar-notes-widget");
        expect(document.body.classList.contains("status-bar-panel-open")).toBe(true);

        fire("toggleRibbonTabSimilarNotes");
        expect(container.querySelector(".similar-notes-pane")).toBeNull();
        expect(document.body.classList.contains("status-bar-panel-open")).toBe(false);
    });

    it("removes the body class when unmounted with a panel open", () => {
        renderBar();
        fire("toggleRibbonTabSimilarNotes");
        expect(document.body.classList.contains("status-bar-panel-open")).toBe(true);

        act(() => render(null, container));
        expect(document.body.classList.contains("status-bar-panel-open")).toBe(false);
    });

    it("shows one panel at a time, the newer taking the place of the one already open", async () => {
        renderBar();

        fire("toggleRibbonTabOwnedAttributes");
        await waitForElement(".attribute-list");
        expect(isShown(".attribute-list")).toBe(true);
        expect(container.querySelector(".similar-notes-pane")).toBeNull();

        fire("toggleRibbonTabSimilarNotes");
        await waitForElement(".similar-notes-pane");
        expect(isShown(".attribute-list")).toBe(false);
    });

    it("hands the shortcut that opens the attributes panel to the editor it mounts", async () => {
        renderBar();
        fire("addNewRelation");

        await waitForElement(".attribute-list");
        expect(isShown(".attribute-list")).toBe(true);
        expect(editorProps.current?.initialCommand).toBe("addNewRelation");
    });

    it("offers the attributes panel a way to the sidebar's own, and steps aside once taken", async () => {
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        renderBar();
        fire("toggleRibbonTabOwnedAttributes");

        const sidebarLink = await waitForElement(".attribute-list .bottom-panel-title-bar .status-bar-sidebar-link");

        act(() => sidebarLink?.click());
        expect(triggerEvent).toHaveBeenCalledWith("selectRightPaneTab", { tabId: "attributes", peek: true });
        // Two attribute editors over the one note is what the way across is for the reader to avoid.
        expect(isShown(".attribute-list")).toBe(false);
    });

    it("hands the commands of the attribute popup to the editor when the bar sits under the app context", async () => {
        shownNote.current = buildNote({ id: "note1", title: "A note" });
        act(() => render(
            <ParentComponent.Provider value={appContext}>
                <StatusBar />
            </ParentComponent.Provider>,
            container
        ));
        act(() => void appContext.triggerEvent("toggleRibbonTabOwnedAttributes", {}));
        await waitForElement(".attribute-editor-stub");

        const api = editorProps.current?.api as { current: AttributeEditorImperativeHandlers | null } | undefined;
        expect(api).toBeDefined();
        const save = vi.fn(async () => {});
        const renderOwnedAttributes = vi.fn(async () => {});
        if (api) {
            api.current = { save, renderOwnedAttributes, refresh: vi.fn(), focus: vi.fn() };
        }

        // The popup is a legacy widget, a child of the editor's parent component.
        const popup = new Component();
        (editorParent.current as Component).child(popup);
        await popup.triggerCommand("updateAttributeList", { attributes: [] });
        await popup.triggerCommand("saveAttributes");

        expect(renderOwnedAttributes).toHaveBeenCalledWith([]);
        expect(save).toHaveBeenCalledOnce();

        // Without the bar, the app context has no editor to hand commands to.
        const editorHost = editorParent.current as Component;
        expect(appContext.children).toContain(editorHost);
        act(() => render(null, container));
        expect(appContext.children).not.toContain(editorHost);
    });

    it("offers no attributes panel for a note that cannot be edited, not even on the shortcut", () => {
        renderBar(false);
        expect(container.querySelector(".attributes-button")).toBeNull();
        expect(eventHandlers.has("addNewLabel")).toBe(false);

        fire("addNewLabel");
        expect(container.querySelector(".attribute-editor-stub")).toBeNull();
    });

    it("closes the similar notes panel from its own title bar", async () => {
        renderBar();
        fire("toggleRibbonTabSimilarNotes");

        // Looked up and vouched for before the press: a panel that never opened has no close button
        // either, and the assertion below would then hold for the wrong reason.
        const closeButton = await waitForElement(".similar-notes-pane .bottom-panel-title-bar .bx-x");

        act(() => closeButton.click());
        expect(container.querySelector(".similar-notes-pane")).toBeNull();
    });

    it("shows the cursor position of a code note first in the row, and follows the cursor", async () => {
        let report: ((position: CursorPosition) => void) | undefined;
        const unsubscribe = vi.fn();
        contextData.set("codeEditor", {
            addCursorPositionListener(listener: (position: CursorPosition) => void) {
                report = listener;
                listener({ line: 12, column: 32, selectionLength: 0 });
                return unsubscribe;
            }
        });
        // Each part is an element of its own, so the gap of the row falls between the parts.
        const getParts = () => {
            const parts = container.querySelectorAll(".cursor-position > * > [data-i18n-key]");
            return [ ...parts ].map((part) => [
                part.getAttribute("data-i18n-key"),
                part.querySelector(".value")?.textContent
            ]);
        };
        const getTooltip = (index: number) => {
            const part = container.querySelectorAll(".cursor-position > *")[index];
            return part ? Tooltip.getInstance(part) : null;
        };
        const getTooltipText = (index: number) => {
            const tooltip = getTooltip(index);
            tooltip?.show();
            const text = document.querySelector(".tooltip-inner")?.textContent;
            tooltip?.hide();
            return text;
        };

        renderBar(true, "code");
        const position = await waitForElement(".actions-row > .cursor-position");
        expect(position?.previousElementSibling).toBeNull();
        expect(getParts()).toEqual([
            [ "status_bar.cursor_line", "12" ],
            [ "status_bar.cursor_column", "32" ]
        ]);

        // `useStaticTooltip()` attaches the tooltip in an effect, which runs after the part renders.
        const lineTooltip = await vi.waitFor(() => {
            const tooltip = getTooltip(0);
            expect(tooltip).not.toBeNull();
            return tooltip;
        });
        act(() => report?.({ line: 3, column: 1, selectionLength: 120 }));
        expect(getParts()).toEqual([
            [ "status_bar.cursor_line", "3" ],
            [ "status_bar.cursor_column", "1" ],
            [ "status_bar.cursor_selection", "120" ]
        ]);
        expect(getTooltip(0)).toBe(lineTooltip);
        expect([ 0, 1, 2 ].map(getTooltipText)).toEqual([
            "status_bar.cursor_line_title",
            "status_bar.cursor_column_title",
            "status_bar.cursor_selection_title"
        ]);
        act(() => report?.({ line: 3, column: 1, selectionLength: 0 }));
        expect(getParts().map(([ key ]) => key)).not.toContain("status_bar.cursor_selection");

        act(() => render(null, container));
        expect(unsubscribe).toHaveBeenCalled();
        renderBar(true, "text");
        expect(container.querySelector(".actions-row")).not.toBeNull();
        expect(container.querySelector(".cursor-position")).toBeNull();
    });

    it("shows Vim mode before the buttons, and its command line in place of the breadcrumb", () => {
        const listeners = new Set<() => void>();
        const vim = {
            status: {
                mode: "normal", isOneCommand: false, pendingKeys: "", recording: null,
                message: null, commandLine: null
            } as Record<string, unknown>,
            watchStatus(callback: () => void) {
                listeners.add(callback);
                return () => listeners.delete(callback);
            }
        };
        const setStatus = (status: Record<string, unknown>) => act(() => {
            vim.status = { ...vim.status, ...status };
            for (const listener of listeners) {
                listener();
            }
        });
        contextData.set("vimMode", vim);

        renderBar();
        const statusLine = container.querySelector(".actions-row > .vim-status-line");
        expect(statusLine?.textContent?.trim()).toBe("vim_mode.normal");
        expect(statusLine?.previousElementSibling).toBeNull();
        expect(container.querySelector(".breadcrumb + .vim-command-line-slot")).not.toBeNull();
        expect(document.body.classList.contains("vim-status-shown")).toBe(true);
        expect(container.querySelector(".vim-hint-strip, .vim-hints-shown")).toBeNull();

        setStatus({ hints: { kind: "mode", typedKeys: [], hints: [] } });
        expect(container.querySelector(".status-bar.vim-hints-shown")).not.toBeNull();
        expect(container.querySelector(".vim-command-line-slot + .vim-hint-strip")).not.toBeNull();
        setStatus({ hints: null });

        setStatus({
            commandLine: { element: document.createElement("div"), focus() {} },
            message: { text: "a, b", isLong: true }
        });
        expect(container.querySelector(".status-bar.vim-command-line-open")).not.toBeNull();
        expect(container.querySelector(".status-bar > .vim-message-panel")?.textContent)
            .toBe("a, b");

        setStatus({ mode: null, commandLine: null, message: null });
        expect(container.querySelector(".vim-status-line, .vim-command-line-slot")).toBeNull();
        expect(container.querySelector(".vim-command-line-open, .vim-message-panel")).toBeNull();
        expect(document.body.classList.contains("vim-status-shown")).toBe(false);
    });

    it("shows the Vim mode badge before the mode while the Vim mode option is on", () => {
        const vim = {
            status: { mode: "normal" } as Record<string, unknown>,
            watchStatus: () => () => {}
        };
        contextData.set("vimMode", vim);
        renderBar();
        expect(container.querySelector(".vim-mode-badge")).toBeNull();
        act(() => render(null, container));

        options.load({ textNoteVimModeEnabled: "true" });
        try {
            renderBar();
            const badge = container.querySelector(".actions-row > .vim-mode-badge");
            expect(badge?.previousElementSibling).toBeNull();
            expect(badge?.nextElementSibling?.classList.contains("vim-status-line")).toBe(true);
            act(() => render(null, container));

            // Vim mode off for the note: the badge stays, to turn it back on, in Zen mode too.
            vim.status = { mode: null };
            renderBar();
            expect(container.querySelector(".vim-mode-badge")).not.toBeNull();
            expect(container.querySelector(".vim-status-line")).toBeNull();
            expect(document.body.classList.contains("vim-status-shown")).toBe(true);
            act(() => render(null, container));

            contextData.clear();
            renderBar();
            expect(container.querySelector(".vim-mode-badge")).toBeNull();
            expect(document.body.classList.contains("vim-status-shown")).toBe(false);
        } finally {
            options.load({});
        }
    });

    function renderBar(isContentWritable = true, type: NoteType = "text") {
        shownNote.current = buildNote({ id: "note1", title: "A note", type });
        shownNote.current.isContentWritable = isContentWritable;
        eventHandlers = new Map();
        const parent = {
            componentId: "status-bar-cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => eventHandlers.set(name, callback),
            removeHandler: () => {},
            child: () => parent,
            removeChild: () => {}
        } as unknown as Component;

        act(() => render(
            <ParentComponent.Provider value={parent}>
                <StatusBar />
            </ParentComponent.Provider>,
            container
        ));
    }

    it("counts the attributes of a note, leaving out the links its content makes", () => {
        const target = buildNote({ title: "Target" });
        const note = buildNote({ title: "Counted", "#color": "red", "~template": target.noteId, "~internalLink": target.noteId });
        function Count() {
            return <span className="count">{useAttributeCount(note)}</span>;
        }
        const parent = { registerHandler: () => {}, removeHandler: () => {} } as unknown as Component;
        act(() => render(<ParentComponent.Provider value={parent}><Count /></ParentComponent.Provider>, container));
        expect(container.querySelector(".count")?.textContent).toBe("2");
    });

    it("counts only the attachments placed on the note, and hides the button without one", async () => {
        const withRoles = (...roles: string[]) => roles.map((role) => (
            { attachmentId: role, role, mime: "image/png", title: `${role}.png` } as FAttachment
        ));
        const getAttachments = vi.spyOn(FNote.prototype, "getAttachments");

        getAttachments.mockResolvedValue(
            withRoles("image", "favicon", "file", "tocCache", "viewConfig"));
        const note = buildNote({ title: "Counted" });
        function Count() {
            return <span className="count">{useUserAttachmentCount(note)}</span>;
        }
        const parent = { registerHandler: () => {}, removeHandler: () => {} } as unknown as Component;
        act(() => render(
            <ParentComponent.Provider value={parent}><Count /></ParentComponent.Provider>,
            container
        ));
        await vi.waitFor(() => expect(container.querySelector(".count")?.textContent).not.toBe("0"));
        expect(container.querySelector(".count")?.textContent).toBe("2");
        act(() => render(null, container));

        getAttachments.mockResolvedValue(withRoles("favicon", "coverImage", "tocCache"));
        renderBar();
        await act(async () => {
            await getAttachments.mock.results.at(-1)?.value;
        });
        expect(container.querySelector(".attachment-count-button")).toBeNull();
    });

    describe("the items of its row", () => {
        beforeAll(async () => {
            await preloadDropdownPopups();
        });

        let noteCount = 0;

        async function renderFor(def: Parameters<typeof buildNote>[0], parent = new Component()) {
            const id = `shown${++noteCount}`;
            buildNote({ id: "root", title: "Root", children: [ { id, ...def } ] });
            shownNote.current = froca.notes[id];
            await act(async () => render(
                <ParentComponent.Provider value={parent}><StatusBar /></ParentComponent.Provider>,
                container
            ));
            return { note: shownNote.current, parent };
        }

        const button = (selector: string) => {
            const element = container.querySelector<HTMLElement>(`.actions-row ${selector}`);
            if (!element) throw new Error(`No button "${selector}"`);
            return element;
        };

        it("writes the language chosen for a text note, and opens the help on languages",
            async () => {
            const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
            const openHelp = vi.spyOn(utils, "openInAppHelpFromUrl").mockResolvedValue(undefined);
            options.load({ languages: JSON.stringify([ "fr", "ar" ]), locale: "en" });
            const { note } = await renderFor({ title: "Text", type: "text", "#language": "fr" });
            const toggle = button("button:has(.bx-globe)");
            const openMenu = () => {
                act(() => {
                    toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
                    toggle.click();
                });
                return vi.waitFor(() => {
                    const rows = [ ...document
                        .querySelectorAll<HTMLElement>(".tn-popup .dropdown-item") ];
                    expect(rows).toHaveLength(5);
                    return rows;
                });
            };

            const rows = await openMenu();
            // The default, the languages turned on, then the help and the settings.
            expect(rows.slice(0, 3).map((row) => !!row.querySelector(".bx-check")))
                .toEqual([ false, true, false ]);
            expect(rows[2].getAttribute("dir")).toBe("rtl");
            await act(async () => rows[2].click());
            expect(setLabel).toHaveBeenCalledExactlyOnceWith(note.noteId, "language", "ar");

            const helpRow = (await openMenu())[3];
            await act(async () => helpRow.click());
            expect(openHelp).toHaveBeenCalledExactlyOnceWith("veGu4faJErEM");

            await renderFor({ title: "Code", type: "code" });
            expect(container.querySelector(".actions-row .bx-globe")).toBeNull();

            // The name of a language written from right to left keeps its direction.
            for (const [ language, direction ] of [ [ "ar", "rtl" ], [ "fr", "ltr" ] ]) {
                await renderFor({ title: "Text", type: "text", "#language": language });
                expect(button("button:has(.bx-globe) span[dir]").getAttribute("dir"))
                    .toBe(direction);
            }
        });

        it("shows the word count after the language, while it is on", async () => {
            const counter = {
                watch(listener: (statistics: object) => void) {
                    listener({ words: 2, characters: 7, charactersWithoutSpaces: 6 });
                    return () => {};
                }
            };
            contextData.set("textCounters", { text: counter, selection: counter });
            options.load({ textNoteWordCountEnabled: "true", textNoteWordCountUnit: "words" });
            await renderFor({ title: "Text", type: "text" });
            const count = await waitForElement(".actions-row > .word-count");
            expect(count.previousElementSibling?.querySelector(".bx-globe")).not.toBeNull();
            expect(count.nextElementSibling?.querySelector(".bx-directions")).not.toBeNull();

            options.load({ textNoteWordCountEnabled: "false", textNoteWordCountUnit: "words" });
            act(() => render(null, container));
            await renderFor({ title: "Text", type: "text" });
            button("button:has(.bx-globe)");
            expect(container.querySelector(".word-count")).toBeNull();
        });

        it("opens the attachments of the note from their count", async () => {
            vi.spyOn(FNote.prototype, "getAttachments").mockResolvedValue([
                { attachmentId: "a", role: "file", mime: "application/pdf", title: "a.pdf" }
            ] as FAttachment[]);
            const parent = new Component();
            const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
            await renderFor({ title: "With files" }, parent);
            const count = await waitForElement(".attachment-count-button");
            act(() => count.click());
            expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showAttachments");
        });

        it("opens and closes the attributes from their count, which follows the note", async () => {
            const { note, parent } = await renderFor({ title: "Labeled", "#color": "red" });
            act(() => button(".attributes-button").click());
            expect(button(".attributes-button").classList.contains("active")).toBe(true);
            await waitForElement(".attribute-list");
            expect(isShown(".attribute-list")).toBe(true);
            act(() => button(".attributes-button").click());
            expect(isShown(".attribute-list")).toBe(false);

            function Count({ of }: { of: FNote }) {
                return <span className="count">{useAttributeCount(of)}</span>;
            }
            const show = (of: FNote) => act(() => render(
                <ParentComponent.Provider value={parent}>
                    <Count of={of} />
                </ParentComponent.Provider>,
                container
            ));
            show(note);
            expect(container.textContent).toBe("1");
            const own = note.getAttributes();
            vi.spyOn(note, "getAttributes").mockImplementation(
                (type) => (type ? [] : [ ...own, ...own ]));
            const reload = async (noteId: string) => {
                const loadResults = new LoadResults([ {
                    entityName: "attributes", entityId: "x",
                    entity: { attributeId: "x", noteId, type: "label", name: "color" }
                } as never ]);
                loadResults.addAttribute("x", "cid");
                await act(async () => {
                    await parent.handleEvent("entitiesReloaded", { loadResults });
                });
            };
            await reload(buildNote({ title: "Another" }).noteId);
            expect(container.textContent).toBe("1");
            await reload(note.noteId);
            expect(container.textContent).toBe("2");
            show(buildNote({ title: "Bare" }));
            expect(container.textContent).toBe("0");
        });

        it("opens the info and the paths of the note on their keyboard actions", async () => {
            const events = {
                toggleRibbonTabNoteInfo: ".dropdown-note-info",
                toggleRibbonTabNotePaths: ".dropdown-note-paths"
            } as const;
            for (const [ event, popup ] of Object.entries(events)) {
                act(() => render(null, container));
                const { parent } = await renderFor({ title: "Placed" });
                expect(document.querySelector(popup), event).toBeNull();
                await act(async () => {
                    await parent.handleEvent(event as keyof typeof events, {});
                });
                await vi.waitFor(() => expect(document.querySelector(popup), event).not.toBeNull());
            }
        });
    });

    /** Hands the bar one of the keyboard actions it listens for, as the app's event bus would. */
    function fire(eventName: string) {
        act(() => eventHandlers.get(eventName)?.({}));
    }

    /** Waits for the element of `selector`, which can be in a module the bar loads on demand. */
    function waitForElement(selector: string) {
        return vi.waitFor(() => {
            const element = container.querySelector<HTMLElement>(selector);
            expect(element).toBeInstanceOf(HTMLElement);
            return element as HTMLElement;
        });
    }

    /** A panel that is always rendered says whether it is up through a class rather than by absence. */
    function isShown(selector: string) {
        const panel = container.querySelector(selector);
        expect(panel).not.toBeNull();
        return !panel?.className.includes("hidden-ext");
    }
});
