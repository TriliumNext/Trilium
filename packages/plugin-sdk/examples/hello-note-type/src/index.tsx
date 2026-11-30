import type { PluginModule } from "@triliumnext/plugin-sdk";

function HelloWorld() {
    return <p>Hello world</p>;
}

export const noteTypes: PluginModule["noteTypes"] = {
    "application/x-hello-world": HelloWorld
};
