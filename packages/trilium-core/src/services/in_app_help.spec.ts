import { EMPTY_BLOB_ID, type HelpBundle, type HiddenSubtreeItem } from "@triliumnext/commons";
import i18next from "i18next";
import { describe, expect, it } from "vitest";

import becca from "../becca/becca.js";
import { load } from "../becca/becca_loader.js";
import { ValidationError } from "../errors.js";
import blobService from "./blob.js";
import { getContext } from "./context.js";
import {
    getHelpHiddenSubtreeData, getHelpNoteContent, HELP_ASSET_TOKEN, InAppHelpProvider, initInAppHelp
} from "./in_app_help.js";
import { getVirtualNoteAssets, getVirtualNoteContent, getVirtualNoteProvider } from "./virtual_notes.js";

/** Minimal concrete provider standing in for the platform-specific implementations. */
class TestHelpProvider extends InAppHelpProvider {
    constructor(private data: HiddenSubtreeItem[], private content: HelpBundle = {}, private assetBase = "assets/help") {
        super();
    }

    getHelpHiddenSubtreeData(): HiddenSubtreeItem[] {
        return this.data;
    }

    getHelpContent(): HelpBundle {
        return this.content;
    }

    getHelpAssetBase(): string {
        return this.assetBase;
    }

    readAssets: string[] = [];

    async getHelpAsset(assetPath: string): Promise<Uint8Array | null> {
        this.readAssets.push(assetPath);
        return new Uint8Array([ assetPath.length ]);
    }
}

function reloadBecca() {
    getContext().init(() => load());
}

describe("in_app_help", () => {
    it("delegates getHelpHiddenSubtreeData to the registered provider", () => {
        // The server suite registers a real provider during initializeCore;
        // override it with a deterministic stub for this isolated fork.
        const data: HiddenSubtreeItem[] = [{ id: "_helpFoo", title: "Foo", type: "text" }];
        initInAppHelp(new TestHelpProvider(data));
        expect(getHelpHiddenSubtreeData()).toBe(data);
    });

    it("injects the help subtree as virtual notes under _hidden", () => {
        const data: HiddenSubtreeItem[] = [
            {
                id: "_helpStub",
                title: "Stub page",
                type: "doc",
                icon: "bx-file",
                attributes: [{ type: "label", name: "docName", value: "stub" }]
            }
        ];
        initInAppHelp(new TestHelpProvider(data));
        reloadBecca();

        const helpRoot = becca.getNoteOrThrow("_help");
        expect(helpRoot.isVirtual).toBe(true);
        expect(helpRoot.type).toBe("book");
        expect(helpRoot.getParentNotes().map((note) => note.noteId)).toEqual(["_hidden"]);

        const stub = becca.getNoteOrThrow("_helpStub");
        expect(stub.isVirtual).toBe(true);
        expect(stub.getParentNotes().map((note) => note.noteId)).toEqual(["_help"]);
        expect(stub.getLabelValue("docName")).toBe("stub");
        expect(stub.getLabelValue("iconClass")).toBe("bx bx-file");
    });

    it("serves page content from the provider, through becca and the blob route", () => {
        const data: HiddenSubtreeItem[] = [
            { id: "_helpPage", title: "Page", type: "text" },
            { id: "_helpBlank", title: "Blank", type: "text" }
        ];
        initInAppHelp(new TestHelpProvider(data, { _helpPage: "<p>Rendered</p>" }));
        reloadBecca();

        expect(becca.getNoteOrThrow("_helpPage").getContent()).toBe("<p>Rendered</p>");
        // A page the provider has no entry for reads as empty rather than failing.
        expect(becca.getNoteOrThrow("_helpBlank").getContent()).toBe("");

        // Virtual notes have no blobs row, so the route derives the POJO from the provider. The
        // blobId is content-derived, as for persisted notes, so the client change-detects it the
        // same way — and empty content yields the shared empty-blob id rather than looking like a
        // blob the sync server withheld.
        const page = blobService.getBlobPojo("notes", "_helpPage");
        expect(page.content).toBe("<p>Rendered</p>");
        expect(page.contentLength).toBe("<p>Rendered</p>".length);
        expect(page.isStubbed).toBe(false);

        const blank = blobService.getBlobPojo("notes", "_helpBlank");
        expect(blank.blobId).toBe(EMPTY_BLOB_ID);
        expect(blank.isStubbed).toBe(false);
        expect(page.blobId).not.toBe(blank.blobId);
    });

    it("uses the English page for a missing translation but preserves an intentional blank", () => {
        class PartialGuide extends TestHelpProvider {

            getHelpContent(locale?: string): HelpBundle {
                return locale === "ru" ? { _help_blank: "" } : {
                    _help_missing: `<img src="${HELP_ASSET_TOKEN}/test.png">`,
                    _help_blank: "English text"
                };
            }

        }
        initInAppHelp(new PartialGuide([]));
        expect(getHelpNoteContent("_help_missing", "ru"))
            .toBe('<img src="assets/help/test.png">');
        expect(getHelpNoteContent("_help_blank", "ru")).toBe("");
    });

    it("keeps English placements and localized titles after guide changes", async () => {
        const clone: HiddenSubtreeItem = { id: "_helpClone", title: "Clone", type: "text" };
        const english: HiddenSubtreeItem[] = [
            { id: "_helpFirst", title: "First", type: "book", children: [
                { id: "_helpNew", title: "New page", type: "text" },
                clone
            ] },
            { id: "_helpSecond", title: "Second", type: "book", children: [
                { id: "_helpMoved", title: "Moved", type: "text", icon: "bx-file" },
                clone
            ] }
        ];
        const russian: HiddenSubtreeItem[] = [
            { id: "_helpSecond", title: "Второй", type: "book" },
            { id: "_helpFirst", title: "Первый", type: "book", children: [
                { id: "_helpMoved", title: "Перемещена", type: "text" },
                { id: "_helpRemoved", title: "Удалена", type: "text" },
                { ...clone, title: "Клон" }
            ] }
        ];

        class PartialGuide extends TestHelpProvider {

            override getHelpHiddenSubtreeData(locale?: string): HiddenSubtreeItem[] {
                return locale === "ru" ? russian : english;
            }

            override getHelpContent(locale?: string): HelpBundle {
                return locale === "ru" ? { _helpMoved: "<p>Русский текст</p>" } : {
                    _helpMoved: "<p>English text</p>",
                    _helpNew: "<p>New English text</p>"
                };
            }

        }

        const previous = i18next.language;
        try {
            initInAppHelp(new PartialGuide(english));
            await i18next.changeLanguage("ru");
            reloadBecca();

            expect(getHelpHiddenSubtreeData().map(({ title }) => title))
                .toEqual([ "Первый", "Второй" ]);
            expect(becca.getNoteOrThrow("_helpFirst").getChildNotes().map(note => note.noteId))
                .toEqual([ "_helpNew", "_helpClone" ]);
            expect(becca.getNoteOrThrow("_helpSecond").getChildNotes().map(note => note.noteId))
                .toEqual([ "_helpMoved", "_helpClone" ]);
            expect(becca.getNote("_helpRemoved")).toBeNull();
            expect(becca.getNoteOrThrow("_helpClone").title).toBe("Клон");
            const moved = becca.getNoteOrThrow("_helpMoved");
            expect(moved.title).toBe("Перемещена");
            expect(moved.getLabelValue("iconClass")).toBe("bx bx-file");
            expect(moved.getContent()).toBe("<p>Русский текст</p>");
            const fresh = becca.getNoteOrThrow("_helpNew");
            expect(fresh.title).toBe("New page");
            expect(fresh.getContent()).toBe("<p>New English text</p>");

            await i18next.changeLanguage("en");
            reloadBecca();
            expect(getHelpHiddenSubtreeData()).toBe(english);
            expect(becca.getNoteOrThrow("_helpMoved").title).toBe("Moved");
            expect(becca.getNoteOrThrow("_helpMoved").getContent()).toBe("<p>English text</p>");

            await i18next.changeLanguage("ru");
            reloadBecca();
            expect(becca.getNoteOrThrow("_helpMoved").title).toBe("Перемещена");
            expect(russian[0].children).toBeUndefined();
        } finally {
            await i18next.changeLanguage(previous);
            reloadBecca();
        }
    });

    it("keeps English titles when localized metadata is empty or invalid", async () => {
        const english: HiddenSubtreeItem[] = [ { id: "_helpPage", title: "Page", type: "text" } ];
        const variants: unknown[] = [
            [],
            { error: "Not an array" },
            [ null, { id: "_helpPage", title: " ", children: "Not an array" } ]
        ];
        const previous = i18next.language;
        try {
            await i18next.changeLanguage("ru");
            for (const data of variants) {
                class InvalidLocale extends TestHelpProvider {

                    override getHelpHiddenSubtreeData(locale?: string): HiddenSubtreeItem[] {
                        return locale === "ru" ? data as HiddenSubtreeItem[] : english;
                    }

                }

                initInAppHelp(new InvalidLocale(english));
                expect(getHelpHiddenSubtreeData()).toBe(english);
                reloadBecca();
                expect(becca.getNoteOrThrow("_helpPage").title).toBe("Page");
            }
        } finally {
            await i18next.changeLanguage(previous);
            reloadBecca();
        }
    });

    it("substitutes the platform's asset location into the pages", () => {
        const page = `<img src="${HELP_ASSET_TOKEN}/User%20Guide/pic.png">`;
        initInAppHelp(new TestHelpProvider(
            [{ id: "_helpPage", title: "Page", type: "text" }],
            { _helpPage: page },
            "assets/v1.2.3/help"
        ));
        reloadBecca();

        // One bundle ships to every platform; where its images live is decided on read.
        expect(becca.getNoteOrThrow("_helpPage").getContent())
            .toBe(`<img src="assets/v1.2.3/help/User%20Guide/pic.png">`);
    });

    it("declares each picture and file a page references, at the URL its content carries", async () => {
        const page = `<img src="${HELP_ASSET_TOKEN}/User%20Guide/My%20pic.png">`
            + `<a href="${HELP_ASSET_TOKEN}/User%20Guide/api.dat">API</a>`
            + `<img src="${HELP_ASSET_TOKEN}/User%20Guide/My%20pic.png">`
            + `<a href="https://example.com/x.png">elsewhere</a>`;
        const provider = new TestHelpProvider(
            [{ id: "_helpPage", title: "Page", type: "text" }],
            { _helpPage: page },
            "assets/v1.2.3/help"
        );
        initInAppHelp(provider);
        reloadBecca();

        const assets = getVirtualNoteAssets("_helpPage");
        expect(assets.map(({ id, url, title, mime }) => ({ id, url, title, mime }))).toEqual([
            { id: "_helpPage_a1", url: "assets/v1.2.3/help/User%20Guide/My%20pic.png", title: "My pic.png", mime: "image/png" },
            { id: "_helpPage_a2", url: "assets/v1.2.3/help/User%20Guide/api.dat", title: "api.dat", mime: "application/octet-stream" }
        ]);
        const content = String(becca.getNoteOrThrow("_helpPage").getContent());
        expect(assets.every((asset) => content.includes(`"${asset.url}"`))).toBe(true);

        await assets[0].getContent();
        expect(provider.readAssets).toEqual([ "User Guide/My pic.png" ]);

        // A page the bundle does not hold has no content and references nothing.
        expect(getVirtualNoteContent("_helpMissing")).toBe("");
        expect(getVirtualNoteAssets("_helpMissing")).toEqual([]);
    });

    it("makes every help page read-only, with no label the user could remove", () => {
        initInAppHelp(new TestHelpProvider([{ id: "_helpPage", title: "Page", type: "text" }]));
        reloadBecca();

        const page = becca.getNoteOrThrow("_helpPage");
        expect(becca.getNoteOrThrow("_help").isContentWritable()).toBe(false);
        expect(page.isContentWritable()).toBe(false);
        expect(page.hasLabel("readOnly")).toBe(false);
        expect(() => getContext().init(() => page.setContent("<p>edited</p>"))).toThrow(ValidationError);
    });

    it("unregisters the help provider when none is supplied", () => {
        initInAppHelp(undefined as unknown as InAppHelpProvider);
        expect(getHelpHiddenSubtreeData()).toEqual([]);
        expect(getVirtualNoteProvider("_help")).toBeNull();

        reloadBecca();
        expect(becca.getNote("_help")).toBeNull();
    });
});
