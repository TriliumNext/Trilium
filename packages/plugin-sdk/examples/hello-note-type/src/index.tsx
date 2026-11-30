import { componentNoteType } from "@triliumnext/plugin-sdk/ui";

function HelloWorld() {
    return <p>Hello world</p>;
}

export const noteTypes = {
    "application/x-hello-world": componentNoteType(HelloWorld)
};
