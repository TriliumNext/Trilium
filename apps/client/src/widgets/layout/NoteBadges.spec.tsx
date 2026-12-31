import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import type { SaveState } from "../../components/note_context";
import FBranch from "../../entities/fbranch";
import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import branches from "../../services/branches";
import * as clipboard from "../../services/clipboard_ext";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import { ViewScope } from "../../services/link";
import LoadResults from "../../services/load_results";
import server from "../../services/server";
import sync from "../../services/sync";

// The badge reads the note being shown and the view it is shown in, neither of which a rendered
// widget brings with it.
const shownNote = vi.hoisted(() => ({
    current: null as FNote | null,
    viewScope: undefined as ViewScope | undefined,
    noteContext: undefined as NoteContext | undefined,
    parentComponent: { triggerEvent: vi.fn(), triggerCommand: vi.fn() }
}));
vi.mock("../react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/note_context")>()),
    useNoteContext: () => ({
        note: shownNote.current,
        viewScope: shownNote.viewScope,
        noteContext: shownNote.noteContext,
        ntxId: shownNote.noteContext?.ntxId,
        parentComponent: shownNote.parentComponent
    })
}));

// i18next is not initialized under test, where t() answers with an empty string; echoing the key
// back keeps the assertions about which wording the badge picks.
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import * as tooltips from "../react/hooks/tooltip";
import { ParentComponent } from "../react/react_utils";
import NoteBadges, {
    ClippedNoteBadge, ExecuteBadge, OfficePreviewBadge, ReadOnlyBadge, SaveStateBadge,
    TemplateBadge,
    useShareState
} from "./NoteBadges";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("ReadOnlyBadge", () => {
    it("says a note that cannot be saved is read-only, without offering to edit it", () => {
        const note = buildNote({ title: "Help page", type: "text" });
        note.isContentWritable = false;
        shownNote.current = note;
        shownNote.viewScope = { viewMode: "default" };

        const badge = renderInto(<ReadOnlyBadge />).querySelector(".read-only-badge");
        expect(badge).toBeTruthy();
        expect(badge?.textContent).toBe("breadcrumb_badges.read_only_locked");
    });

    it("lifts the read-only state of a note on a click, and brings it back on the next",
        async () => {
        const triggerEvent = vi.spyOn(appContext, "triggerEvent").mockResolvedValue(undefined);
        const isExplicit = async (labels: Record<string, string>) => {
            shownNote.current = buildNote({ title: "Read-only", type: "text", ...labels });
            const viewScope: ViewScope = { viewMode: "default" };
            const noteContext = {
                ntxId: "ntx", viewScope, isReadOnly: async () => true
            } as unknown as NoteContext;
            shownNote.noteContext = noteContext;
            const container = renderInto(<ReadOnlyBadge />);
            const badge = await vi.waitFor(() => {
                const found = container.querySelector<HTMLElement>(".read-only-badge");
                expect(found).not.toBeNull();
                return found;
            });
            const text = badge?.textContent;

            act(() => badge?.click());
            expect(viewScope.readOnlyTemporarilyDisabled).toBe(true);
            expect(triggerEvent)
                .toHaveBeenLastCalledWith("readOnlyTemporarilyDisabled", { noteContext });
            const editable = container.querySelector<HTMLElement>(".temporarily-editable-badge");
            expect(editable).not.toBeNull();

            act(() => editable?.click());
            expect(viewScope.readOnlyTemporarilyDisabled).toBe(false);
            expect(container.querySelector(".read-only-badge")).not.toBeNull();
            return text;
        };
        try {
            expect(await isExplicit({ "#readOnly": "" }))
                .toBe("breadcrumb_badges.read_only_explicit");
            expect(await isExplicit({})).toBe("breadcrumb_badges.read_only_auto");
        } finally {
            shownNote.noteContext = undefined;
            triggerEvent.mockRestore();
        }
    });
});

describe("OfficePreviewBadge", () => {
    it("marks a file note that the office preview renders", () => {
        const badge = renderBadge({ type: "file", mime: DOCX_MIME });

        expect(badge?.textContent).toBe("breadcrumb_badges.office_preview");
        expect(badge?.querySelector(".bx-show")).not.toBeNull();
    });

    it("stays away from files without an office preview, and from office MIME types on other note types", () => {
        expect(renderBadge({ type: "file", mime: "application/pdf" })).toBeNull();
        // A text note keeps its own editor, whatever MIME it carries.
        expect(renderBadge({ type: "text", mime: DOCX_MIME })).toBeNull();
    });

    it("stays away from views that show something other than the preview", () => {
        expect(renderBadge({ type: "file", mime: DOCX_MIME }, { viewMode: "attachments" })).toBeNull();
        // A context without a view mode is on the note itself, which is where the preview renders.
        expect(renderBadge({ type: "file", mime: DOCX_MIME }, undefined)).not.toBeNull();
    });

    function renderBadge(noteDef: { type: "file" | "text", mime: string }, viewScope: ViewScope | undefined = { viewMode: "default" }) {
        shownNote.current = buildNote({ title: "Document", ...noteDef });
        shownNote.viewScope = viewScope;
        return renderInto(<OfficePreviewBadge />).querySelector(".office-preview-badge");
    }
});

describe("ExecuteBadge", () => {
    it("titles the button with #executeTitle or the value of #executeButton, falling back to the wording for the note's language", () => {
        expect(renderBadge({ "#executeButton": "", "#executeTitle": "Deploy" })?.textContent).toBe("Deploy");
        expect(renderBadge({ "#executeButton": "Create launcher" })?.textContent).toBe("Create launcher");
        expect(renderBadge({ "#executeButton": "true", "#executeTitle": "Deploy" })?.textContent).toBe("Deploy");
        expect(renderBadge({ "#executeButton": "true" })?.textContent).toBe("breadcrumb_badges.execute_script");
        expect(renderBadge({ "#executeButton": "" })?.textContent).toBe("breadcrumb_badges.execute_script");
        expect(renderBadge({ "#executeDescription": "Rebuilds the index" })?.textContent).toBe("breadcrumb_badges.execute_script");
        expect(renderBadge({})).toBeNull();
    });

    it("runs the note it stands on", () => {
        shownNote.noteContext = { ntxId: "runNtx" } as unknown as NoteContext;
        renderBadge({ "#executeButton": "" })?.closest<HTMLElement>(".execute-badge")?.click();
        shownNote.noteContext = undefined;
        expect(shownNote.parentComponent.triggerCommand)
            .toHaveBeenCalledWith("runActiveNote", { ntxId: "runNtx" });
    });

    it("words the button and its tooltip for a SQL note, and for one with a description", () => {
        const tooltip = vi.spyOn(tooltips, "useStaticTooltip").mockReturnValue(undefined);
        onTestFinished(() => tooltip.mockRestore());
        const lastTooltip = () => tooltip.mock.lastCall?.[1]?.title;
        const show = (labels: Record<`#${string}`, string>, mime: string) => {
            shownNote.current = buildNote({
                title: "Query", type: "code", mime, "#executeButton": "", ...labels
            });
            const container = renderInto(<ExecuteBadge />);
            return container.querySelector(".execute-badge .text")?.textContent;
        };
        const sql = "text/x-sqlite;schema=trilium";
        expect(show({}, sql)).toBe("breadcrumb_badges.execute_sql");
        expect(lastTooltip()).toBe("breadcrumb_badges.execute_sql_description");
        show({ "#executeDescription": "Lists the notes" }, sql);
        expect(lastTooltip()).toBe("Lists the notes");
        expect(show({}, "text/plain")).toBeUndefined();
    });

    function renderBadge(labels: Record<`#${string}`, string>) {
        shownNote.current = buildNote({ title: "Script", type: "code", mime: "application/javascript;env=frontend", ...labels });
        return renderInto(<ExecuteBadge />).querySelector(".execute-badge .text");
    }
});

describe("TemplateBadge", () => {
    it("marks a template or a workspace template, and no other note", () => {
        for (const [ label, text ] of [
            [ "#template", "breadcrumb_badges.template" ],
            [ "#workspaceTemplate", "breadcrumb_badges.workspace_template" ]
        ] as const) {
            const badge = renderBadge({ [label]: "" });
            expect(badge?.textContent).toBe(text);
            expect(badge?.querySelector(".bx-copy-alt")).not.toBeNull();
        }

        expect(renderBadge({})).toBeNull();
        expect(renderBadge({ "#template": "false" })).toBeNull();
    });

    it("switches a template inside a workspace to the workspace only, adding the new label first", async () => {
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue();
        shownNote.current = buildInWorkspace({ "#template": "" });

        const [ global, workspace ] = await openScopes();
        expect(global.getAttribute("aria-checked")).toBe("true");
        expect(workspace.getAttribute("aria-checked")).toBe("false");

        act(() => workspace.click());
        await vi.waitFor(() => expect(setBoolean).toHaveBeenCalledTimes(2));
        expect(setBoolean.mock.calls.map(([ , name, value ]) => [ name, value ])).toEqual([
            [ "workspaceTemplate", true ], [ "template", false ]
        ]);
        setBoolean.mockRestore();
    });

    it("switches a workspace template to a global one, adding the new label first", async () => {
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance")
            .mockResolvedValue(undefined);
        shownNote.current = buildInWorkspace({ "#workspaceTemplate": "" });
        const [ global, workspace ] = await openScopes();
        // The scope in force has nothing to change.
        act(() => workspace.click());
        expect(setBoolean).not.toHaveBeenCalled();
        act(() => global.click());
        await vi.waitFor(() => expect(setBoolean).toHaveBeenCalledTimes(2));
        expect(setBoolean.mock.calls.map(([ , name, value ]) => [ name, value ])).toEqual([
            [ "template", true ], [ "workspaceTemplate", false ]
        ]);
        setBoolean.mockRestore();
        document.body.replaceChildren();
    });

    it("finds the workspace above any place of the note", async () => {
        const isInWorkspace = async (id: string) => {
            shownNote.current = froca.notes[id];
            const [ , workspace ] = await openScopes();
            document.body.replaceChildren();
            return !workspace.classList.contains("disabled");
        };
        const template = { title: "Meeting", "#template": "" };
        buildNote({ title: "Project", "#workspace": "", children: [
            { title: "Folder", children: [ { id: "deepTemplate", ...template } ] }
        ] });
        expect(await isInWorkspace("deepTemplate")).toBe(true);

        // Two folders of one plain parent, which is looked at once.
        buildNote({ id: "plainTop", title: "Plain", children: [
            { id: "plainA", title: "A", children: [ { id: "clonedTemplate", ...template } ] },
            { id: "plainB", title: "B" }
        ] });
        froca.notes["plainB"].addChild("clonedTemplate", "plainB_cloned", false);
        froca.notes["clonedTemplate"].addParent("plainB", "plainB_cloned", false);
        const getParents = vi.spyOn(froca.notes["plainTop"], "getParentNotes");
        expect(await isInWorkspace("clonedTemplate")).toBe(false);
        expect(getParents.mock.calls.length).toBeGreaterThan(0);
        expect(getParents.mock.calls.length % 2).toBe(1);
    });

    it("disables the workspace scope outside a workspace, still letting a workspace template go global", async () => {
        for (const label of [ "#template", "#workspaceTemplate" ] as const) {
            shownNote.current = buildNote({ title: "Meeting", [label]: "" });

            const [ global, workspace ] = await openScopes();
            expect(global.getAttribute("aria-checked")).toBe(String(label === "#template"));
            expect(global.classList.contains("disabled")).toBe(false);
            expect(workspace.classList.contains("disabled")).toBe(true);
            document.body.replaceChildren();
        }
    });

    it("opens the template's properties dialog", async () => {
        shownNote.current = buildNote({ title: "Meeting", "#template": "" });
        await openScopes();

        const properties = [ ...document.querySelectorAll<HTMLElement>(".tn-popup .dropdown-item") ]
            .find((row) => row.textContent?.includes("breadcrumb_badges.template_properties"));
        expect(properties).toBeDefined();
        act(() => properties?.click());
        expect(shownNote.parentComponent.triggerEvent)
            .toHaveBeenCalledWith("showTemplateProperties", { noteId: shownNote.current.noteId });
        document.body.replaceChildren();
    });

    function renderBadge(labels: Record<`#${string}`, string>) {
        shownNote.current = buildNote({ title: "Meeting", ...labels });
        return renderInto(<TemplateBadge />).querySelector(".template-badge");
    }

    function buildInWorkspace(labels: Record<`#${string}`, string>) {
        const templateId = `tmpl${Math.random().toString(36).slice(2, 10)}`;
        buildNote({ title: "Project", "#workspace": "", children: [ { id: templateId, title: "Meeting", ...labels } ] });
        return froca.notes[templateId];
    }

    async function openScopes() {
        const toggle = renderInto(<TemplateBadge />).querySelector<HTMLButtonElement>(".dropdown-template-badge button");
        expect(toggle).not.toBeNull();
        act(() => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
        });
        return await vi.waitFor(() => {
            const rows = [ ...document.querySelectorAll<HTMLElement>(".tn-popup .dropdown-item[aria-checked]") ];
            if (rows.length !== 2) throw new Error("expected the two scopes to be listed");
            return rows;
        });
    }
});

describe("ClippedNoteBadge", () => {
    const PAGE_URL = "https://www.example.com/articles/1";

    it("links straight to the page when the clipping carries nothing more about it", () => {
        const badge = renderBadge({ "#pageUrl": PAGE_URL });

        expect(badge.querySelector(".clipped-note-badge a")?.getAttribute("href")).toBe(PAGE_URL);
        expect(badge.querySelector(".dropdown-clipped-note-badge")).toBeNull();
    });

    it("links a help page to its place in the documentation, whatever page it names", () => {
        shownNote.viewScope = undefined;
        const show = (id: string) => {
            shownNote.current = buildNote({
                id, title: "Help", "#docUrl": "https://docs.example.com/x", "#pageUrl": PAGE_URL
            });
            return renderInto(<ClippedNoteBadge />);
        };
        const help = show("_help_badges");
        expect(help.querySelector(".doc-url-badge a")?.getAttribute("href"))
            .toBe("https://docs.example.com/x");
        expect(help.querySelector(".clipped-note-badge")).toBeNull();
        const note = show("notHelpBadges");
        expect(note.querySelector(".doc-url-badge")).toBeNull();
        expect(note.querySelector(".clipped-note-badge a")?.getAttribute("href")).toBe(PAGE_URL);
    });

    it("opens the details of the page it was clipped from, leaving out what the page did not give", async () => {
        const details = await openDetails({
            "#pageUrl": PAGE_URL,
            "#pageDescription": "First line\nSecond line",
            "#pageAuthor": "Ada Lovelace",
            "#publishedDate": "2024-05-01"
        });

        const source = details.querySelector<HTMLAnchorElement>(".clipped-note-source a");
        expect(source?.getAttribute("href")).toBe(PAGE_URL);
        expect(source?.target).toBe("_blank");
        expect(source?.textContent).toBe("www.example.com");
        expect(details.querySelector(".clipped-note-description")?.textContent).toBe("First line\nSecond line");
        expect(fields(details)).toEqual([
            [ "breadcrumb_badges.clipped_note_author", "Ada Lovelace" ],
            [ "breadcrumb_badges.clipped_note_published", "2024-05-01" ]
        ]);
    });

    it("links no address that would run script", async () => {
        const details = await openDetails({
            "#pageUrl": "javascript://www.example.com/%0Aalert(1)", "#pageAuthor": "Ada Lovelace"
        });
        expect(details.querySelector(".clipped-note-source a")?.getAttribute("href"))
            .toBe("about:blank");
    });

    it("stays open for a click inside, so its text can be selected", async () => {
        const details = await openDetails({ "#pageUrl": PAGE_URL, "#pageAuthor": "Ada Lovelace" });

        act(() => details.querySelector("dd")?.click());
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.querySelector(".tn-popup .clipped-note-details")).not.toBeNull();
    });

    it("lists the dates of a page that has no description", async () => {
        const details = await openDetails({ "#pageUrl": PAGE_URL, "#modifiedDate": "2024-06-12" });

        expect(details.querySelector(".clipped-note-description")).toBeNull();
        expect(fields(details)).toEqual([ [ "breadcrumb_badges.clipped_note_modified", "2024-06-12" ] ]);
    });

    function renderBadge(labels: Record<`#${string}`, string>) {
        shownNote.current = buildNote({ title: "Clipping", ...labels });
        shownNote.viewScope = undefined;
        return renderInto(<ClippedNoteBadge />);
    }

    async function openDetails(labels: Record<`#${string}`, string>) {
        const toggle = renderBadge(labels).querySelector<HTMLButtonElement>(".dropdown-clipped-note-badge button");
        expect(toggle).not.toBeNull();
        act(() => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
        });
        return await vi.waitFor(() => {
            const details = document.querySelector<HTMLElement>(".tn-popup .clipped-note-details");
            if (!details) throw new Error("expected the details panel to open");
            return details;
        });
    }

    function fields(details: HTMLElement) {
        return [ ...details.querySelectorAll(".clipped-note-fields > div") ].map((field) => [
            field.querySelector("dt")?.textContent,
            field.querySelector("dd")?.textContent
        ]);
    }
});

describe("SaveStateBadge", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("follows the state only once it lasts a moment, so a quick save does not flicker", () => {
        vi.useFakeTimers();
        let show = (_state: SaveState | undefined) => {};
        function Harness() {
            const [ state, setState ] = useState<SaveState | undefined>("saved");
            show = setState;
            return <SaveStateBadge state={state} />;
        }
        const container = renderInto(<Harness />);
        const text = () => container.querySelector(".save-status-badge")?.textContent;
        const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
        const set = (state: SaveState | undefined) => act(() => show(state));

        set("saving");
        wait(150);
        expect(text()).toBe("breadcrumb_badges.save_status_saved");
        set("saved");
        wait(150);
        expect(text()).toBe("breadcrumb_badges.save_status_saved");

        for (const state of [ "saving", "unsaved", "error" ] as const) {
            set(state);
            wait(200);
            expect(text()).toBe(`breadcrumb_badges.save_status_${state}`);
            expect(container.querySelector(`.save-status-badge.${state}`)).not.toBeNull();
        }
        set(undefined);
        wait(200);
        expect(text()).toBeUndefined();
    });
});

describe("sharing", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** A note shared through a branch under `_share`, and `otherParents` more parents. */
    function buildShared(id: string, otherParents: number) {
        buildNote({ id: "root", title: "root" });
        const share = buildNote({ id: "_share", title: "Share" });
        const note = buildNote({ id, title: "Shared", "#shareAlias": "my page" });
        const folders = Array.from(
            { length: otherParents }, () => buildNote({ title: "Folder" }));
        const parents = [ share, ...folders ];
        for (const parent of parents) {
            const branchId = `${parent.noteId}_${id}`;
            froca.branches[branchId] = new FBranch(froca, {
                branchId, noteId: id, parentNoteId: parent.noteId, notePosition: 0,
                fromSearchNote: false
            });
            parent.addChild(id, branchId, false);
            note.addParent(parent.noteId, branchId, false);
        }
        return note;
    }

    function reloadShareBranch(host: Component, noteId: string) {
        return act(async () => {
            const branchId = `_share_${noteId}`;
            const loadResults = new LoadResults([ {
                entityName: "branches", entityId: branchId,
                entity: { branchId, noteId, parentNoteId: "_share" }
            } as never ]);
            loadResults.addBranch(branchId, "cid");
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
    }

    async function openShareMenu(note: FNote) {
        shownNote.current = note;
        const container = renderInto(<NoteBadges />);
        const toggle = await vi.waitFor(() => {
            const found = container.querySelector<HTMLElement>(".dropdown-share-badge button");
            expect(found).not.toBeNull();
            return found;
        });
        act(() => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
        });
        return await vi.waitFor(() => {
            const row = (icon: string) =>
                document.querySelector<HTMLElement>(`.tn-popup .dropdown-item:has(.${icon})`);
            expect(row("bx-unlink")).not.toBeNull();
            return row;
        });
    }

    it("copies the public link of a shared note, and shows no badge on another", async () => {
        const copy = vi.spyOn(clipboard, "copyTextWithToast").mockResolvedValue(undefined);
        const row = await openShareMenu(buildShared("sharedCopy", 0));
        act(() => row("bx-copy")?.click());
        expect(copy).toHaveBeenCalledTimes(1);
        expect(copy.mock.calls[0][0]).toMatch(/\/share\/my%20page$/);

        // The share root is under itself, but is no shared note.
        for (const note of [ buildNote({ title: "Private" }), froca.notes["_share"] ]) {
            shownNote.current = note;
            let container = document.body;
            act(() => { container = renderInto(<NoteBadges />); });
            expect(container.querySelector(".dropdown-share-badge"), note.title).toBeNull();
        }
    });

    it("unshares by removing the share branch, asking first when it is the note's only place",
        async () => {
        const remove = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const syncNow = vi.spyOn(sync, "syncNow").mockResolvedValue(undefined);
        const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);

        const lastPlace = await openShareMenu(buildShared("sharedOnly", 0));
        await act(async () => lastPlace("bx-unlink")?.click());
        await vi.waitFor(() => expect(confirm).toHaveBeenCalledWith("shared_switch.shared-branch"));
        await act(async () => {});
        expect(remove).not.toHaveBeenCalled();
        expect(syncNow).not.toHaveBeenCalled();
        document.body.replaceChildren();

        const cloned = await openShareMenu(buildShared("sharedCloned", 1));
        await act(async () => cloned("bx-unlink")?.click());
        await vi.waitFor(() => expect(remove).toHaveBeenCalledWith(
            "branches/_share_sharedCloned?taskId=no-progress-reporting"));
        expect(confirm).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(syncNow).toHaveBeenCalledWith(true));
        document.body.replaceChildren();
    });

    it("drops the badge once the share branch is gone", async () => {
        const note = buildShared("sharedDropped", 1);
        shownNote.current = note;
        const host = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={host}><NoteBadges /></ParentComponent.Provider>);
        await vi.waitFor(() =>
            expect(container.querySelector(".dropdown-share-badge")).not.toBeNull());

        note.parents = note.parents.filter((noteId) => noteId !== "_share");
        delete note.parentToBranch["_share"];
        await reloadShareBranch(host, "another");
        expect(container.querySelector(".dropdown-share-badge")).not.toBeNull();
        await reloadShareBranch(host, "sharedDropped");
        expect(container.querySelector(".dropdown-share-badge")).toBeNull();
    });

    it("shares a note by cloning it under the share root, and follows the new branch", async () => {
        const clone = vi.spyOn(branches, "cloneNoteToParentNote").mockResolvedValue(undefined);
        const syncNow = vi.spyOn(sync, "syncNow").mockResolvedValue(undefined);
        const note = buildNote({ title: "Private" });
        function Harness() {
            const [ isShared, switchShareState ] = useShareState(note);
            return <button onClick={() => switchShareState(true)}>{String(isShared)}</button>;
        }
        const host = new Component();
        let container = document.body;
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={host}><Harness /></ParentComponent.Provider>);
        });
        const button = container.querySelector("button");
        expect(button?.textContent).toBe("false");
        await act(async () => button?.click());
        expect(clone).toHaveBeenCalledWith(note.noteId, "_share");
        expect(syncNow).toHaveBeenCalledWith(true);

        const share = buildNote({ id: "_share", title: "Share" });
        note.addParent(share.noteId, `_share_${note.noteId}`, false);
        await reloadShareBranch(host, note.noteId);
        expect(button?.textContent).toBe("true");
    });
});
