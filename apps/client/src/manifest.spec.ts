import { expect, it } from "vitest";

import manifest from "./assets/manifest.webmanifest?raw";

it.each([ "/", "/trilium/" ])("keeps the installed app under %s", (basePath) => {
    const manifestUrl = new URL("manifest.webmanifest", `https://example.org${basePath}`);
    const { start_url, scope } = JSON.parse(manifest);

    expect(new URL(start_url, manifestUrl).pathname).toBe(basePath);
    expect(new URL(scope, manifestUrl).pathname).toBe(basePath);
});
