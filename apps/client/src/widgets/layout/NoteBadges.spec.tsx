import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import froca from "../../services/froca";
import { ViewScope } from "../../services/link";

// The badge reads the note being shown and the view it is shown in, neither of which a rendered
// widget brings with it.
const shownNote = vi.hoisted(() => ({
    current: null as FNote | null,
    viewScope: undefined as ViewScope | undefined,
    parentComponent: { triggerEvent: vi.fn() },
    contextData: {} as Record<string, unknown>
}));
vi.mock("../react/hooks/note_context", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/note_context")>()),
    useNoteContext: () => ({
        note: shownNote.current,
        viewScope: shownNote.viewScope,
        parentComponent: shownNote.parentComponent,
        noteContext: { getContextData: (key: string) => shownNote.contextData[key] }
    })
}));

// i18next is not initialized under test, where t() answers with an empty string; echoing the key
// back keeps the assertions about which wording the badge picks.
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import {
    ClippedNoteBadge, CollaboratorsBadge, ExecuteBadge, OfficePreviewBadge, ReadOnlyBadge, ShareBadge, TemplateBadge
} from "./NoteBadges";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("CollaboratorsBadge", () => {
    it("shows the avatar of each other user who is editing the note, once", async () => {
        shownNote.contextData = {};
        expect(renderInto(<CollaboratorsBadge />).querySelector(".collaborators-badge")).toBeNull();

        shownNote.contextData = {
            collaborators: [
                { peerId: "1", userId: "alice", username: "Alice", avatarHue: 10 },
                { peerId: "2", userId: "bob", username: "Bob Stone", avatarHue: 200 },
                { peerId: "3", userId: "alice", username: "Alice", avatarHue: 10 }
            ]
        };
        const badge = renderInto(<CollaboratorsBadge />).querySelector(".collaborators-badge");
        expect(badge?.getAttribute("aria-label")).toBe("breadcrumb_badges.collaborators");
        await vi.waitFor(() => expect(badge?.querySelector(".user-avatar")).not.toBeNull());
        const avatars = Array.from(badge?.querySelectorAll<HTMLElement>(".user-avatar") ?? []);
        expect(avatars.map((avatar) => avatar.textContent)).toEqual([ "AL", "BS" ]);
        expect(avatars.map((avatar) => avatar.parentElement?.title)).toEqual([ "Alice", "Bob Stone" ]);
        expect(avatars[1]?.style.getPropertyValue("--user-avatar-hue")).toBe("200");
    });
});

describe("ShareBadge", () => {
    it("offers to stop sharing only to the owner of the note and admins", async () => {
        const note = buildNote({ title: "Public page", type: "text" });
        note.ownerId = "alice";
        vi.spyOn(note, "hasAncestor").mockReturnValue(true);
        shownNote.current = note;
        shownNote.viewScope = { viewMode: "default" };

        const offeredIcons = async () => {
            const container = renderInto(<ShareBadge />);
            await vi.waitFor(() => expect(container.querySelector(".share-badge")).not.toBeNull());
            const badge = container.querySelector<HTMLElement>(".share-badge");
            (badge?.closest<HTMLElement>("button") ?? badge?.querySelector<HTMLElement>("button") ?? badge)?.click();
            await vi.waitFor(() => expect(document.querySelector(".bx-copy")).not.toBeNull());
            const isUnshareOffered = !!document.querySelector(".bx-unlink");
            act(() => render(null, container));
            return { isUnshareOffered };
        };

        try {
            for (const [ userId, isAdmin, isUnshareOffered ] of [
                [ "alice", false, true ], [ "olivia", true, true ], [ "bob", false, false ]
            ] as const) {
                window.glob.currentUser = { userId, username: userId, isAdmin, avatarHue: 0 };
                expect(await offeredIcons(), userId).toEqual({ isUnshareOffered });
            }
        } finally {
            delete window.glob.currentUser;
        }
    });
});

describe("ReadOnlyBadge", () => {
    it("says a note that cannot be saved is read-only, without offering to edit it", () => {
        const note = buildNote({ title: "Help page", type: "text" });
        note.isContentWritable = false;
        shownNote.current = note;
        shownNote.viewScope = { viewMode: "default" };

        const badge = renderInto(<ReadOnlyBadge />).querySelector(".read-only-badge");
        expect(badge).toBeTruthy();
        expect(badge?.textContent).toBe("breadcrumb_badges.read_only_locked");

        // An options page has no content to edit.
        const page = buildNote({ title: "Options page", type: "contentWidget" });
        page.isContentWritable = false;
        shownNote.current = page;
        expect(renderInto(<ReadOnlyBadge />).querySelector(".read-only-badge")).toBeNull();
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
