import { componentNoteType } from "@triliumnext/plugin-sdk/ui";

function MusicSheet() {
    return <p>Music sheet goes here</p>;
}

export const noteTypes = {
    "text/vnd.abc": componentNoteType(MusicSheet)
};
