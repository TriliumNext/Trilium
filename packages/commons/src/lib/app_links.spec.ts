import { describe, expect, it } from "vitest";

import { APP_LINK_SCHEME, buildNoteAppLink, DEV_APP_LINK_SCHEME, getNotePathFromAppLink } from "./app_links.js";

describe("app links", () => {
    it("reads a note ID or a note path, and nothing else", () => {
        for (const [ link, notePath ] of [
            [ "trilium://notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ "trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol", "root/J0ynNYniExjS/DS0GJ5fsmbol" ],
            [ "trilium://notes/qVJGvo9mlIT5/DS0GJ5fsmbol", "qVJGvo9mlIT5/DS0GJ5fsmbol" ],
            [ "trilium://notes/_hidden/_help_abc", "_hidden/_help_abc" ],
            [ "trilium://notes/DS0GJ5fsmbol/", "DS0GJ5fsmbol" ],
            [ "TRILIUM://Notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ "trilium://notes/DS0GJ5fsmbol?heading=intro#part", "DS0GJ5fsmbol" ]
        ]) {
            expect(getNotePathFromAppLink(link), link).toBe(notePath);
        }

        for (const link of [
            "trilium://notes",
            "trilium://notes/",
            "trilium://DS0GJ5fsmbol",
            "trilium://search/DS0GJ5fsmbol",
            "trilium://notes:8080/DS0GJ5fsmbol",
            "trilium:notes/DS0GJ5fsmbol",
            "trilium://notes/abc",
            "trilium://notes/root/has space",
            "trilium://notes/root/%41bcd",
            "trilium://notes/root/a.b.c.d",
            "trilium://notes/root/../etcd",
            "trilium://user@notes/DS0GJ5fsmbol",
            `trilium://notes/${"a".repeat(129)}`,
            "trilium-dev://notes/DS0GJ5fsmbol",
            "https://notes/DS0GJ5fsmbol",
            "#root/DS0GJ5fsmbol",
            "not a link",
            ""
        ]) {
            expect(getNotePathFromAppLink(link), link).toBeNull();
        }
    });

    it("reads only the schemes it is given", () => {
        const schemes = [ APP_LINK_SCHEME, DEV_APP_LINK_SCHEME ];
        expect(getNotePathFromAppLink("trilium-dev://notes/abcd", schemes)).toBe("abcd");
        expect(getNotePathFromAppLink("trilium://notes/abcd", schemes)).toBe("abcd");
        expect(getNotePathFromAppLink("trilium://notes/abcd", [ DEV_APP_LINK_SCHEME ])).toBeNull();
    });

    it("builds a link that reads back as the same note path", () => {
        expect(buildNoteAppLink("root/abcd/efgh")).toBe("trilium://notes/root/abcd/efgh");
        expect(buildNoteAppLink("abcd", DEV_APP_LINK_SCHEME)).toBe("trilium-dev://notes/abcd");
        expect(getNotePathFromAppLink(buildNoteAppLink("root/abcd/efgh"))).toBe("root/abcd/efgh");
    });
});
