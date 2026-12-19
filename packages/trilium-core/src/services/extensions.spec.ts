import type { ExtensionList } from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";

import becca from "../becca/becca.js";
import { CoreApiTester } from "../test/api_tester";
import { getContext } from "./context.js";
import {
    getExtensionSettingsOfScript, getExtensionThemeNotes, installExtension, setExtensionEnabled,
    setExtensionSettings, uninstallExtension
} from "./extensions.js";
import hiddenSubtreeService from "./hidden_subtree.js";

function buildPackage(manifest: object, files: Record<string, string>, folder = "") {
    return zipSync({
        [`${folder}extension.json`]: strToU8(JSON.stringify(manifest)),
        ...Object.fromEntries(Object.entries(files).map(([ name, content ]) => [ `${folder}${name}`, strToU8(content) ]))
    });
}

const PLUGIN = {
    id: "spec_plugin", type: "plugin", name: "Spec plugin", version: "1.0.0", author: "Someone",
    settings: [
        { key: "greeting", type: "text", label: "Greeting", default: "hello" },
        { key: "loud", type: "boolean", label: "Loud" }
    ]
};

const install = (zip: Uint8Array) => getContext().init(() => installExtension(zip, { source: { kind: "file" } }));
const labelsOf = (noteId: string) => becca.getNoteOrThrow(noteId).getChildNotes()
    .flatMap((child) => child.getOwnedAttributes().filter((attribute) => attribute.type === "label").map((label) => `${child.title}:${label.name}=${label.value}`))
    .sort();

describe("extensions", () => {
    beforeAll(() => getContext().init(() => hiddenSubtreeService.checkHiddenSubtree()));

    it("installs a plugin as script notes under the hidden extensions note, from the folder of an archive", async () => {
        await install(buildPackage(PLUGIN, {
            "frontend.js": "api.log(1);", "backend.js": "api.log(2);", "style.css": "a {}", "README.md": "-"
        }, "spec_plugin-main/"));

        const note = becca.getNoteOrThrow("_extension_spec_plugin");
        expect(note.getParentNotes().map((parent) => parent.noteId)).toEqual([ "_extensions" ]);
        expect(labelsOf(note.noteId)).toEqual([
            "backend.js:run=backendStartup", "frontend.js:run=frontendStartup", "style.css:appCss="
        ]);
        const frontend = note.getChildNotes().find((child) => child.title === "frontend.js");
        expect(frontend?.mime).toBe("application/javascript;env=frontend");
        expect(frontend?.getContent()).toBe("api.log(1);");

        const { body } = await CoreApiTester.build().get<ExtensionList>("/api/extensions");
        const listed = body.extensions.find(({ manifest }) => manifest.id === "spec_plugin");
        expect(listed).toMatchObject({ enabled: true, source: { kind: "file" }, settings: { greeting: "hello", loud: false } });
        expect(listed?.manifest.frontend).toEqual([ "frontend.js" ]);

        const startup = await CoreApiTester.build().get<{ noteId: string }[]>("/api/script/startup");
        expect(startup.body.map(({ noteId }) => noteId)).toContain(frontend?.noteId);
    });

    it("turns a plugin off and on by renaming its labels, and keeps the state and settings over a reinstall", async () => {
        await install(buildPackage(PLUGIN, { "frontend.js": "1", "widget.js": "2" }));
        const noteId = "_extension_spec_plugin";

        await getContext().init(() => setExtensionEnabled("spec_plugin", false));
        expect(labelsOf(noteId)).toEqual([ "frontend.js:disabled:run=frontendStartup", "widget.js:disabled:widget=" ]);

        await getContext().init(() => setExtensionSettings("spec_plugin", { loud: true }));
        expect(() => setExtensionSettings("spec_plugin", { loud: "yes" })).toThrow("not valid");

        await install(buildPackage({ ...PLUGIN, version: "2.0.0" }, { "frontend.js": "3" }));
        expect(labelsOf(noteId)).toEqual([ "frontend.js:disabled:run=frontendStartup" ]);
        const script = becca.getNoteOrThrow(noteId).getChildNotes()[0];
        expect(getExtensionSettingsOfScript(script.noteId)).toEqual({ greeting: "hello", loud: true });

        await getContext().init(() => setExtensionEnabled("spec_plugin", true));
        expect(labelsOf(noteId)).toEqual([ "frontend.js:run=frontendStartup" ]);
    });

    it("installs a theme that the theme selection lists under its name, and uninstalls it", async () => {
        await install(buildPackage({ id: "spec_theme", type: "theme", name: "Spec theme", themeBase: "next-dark" }, { "theme.css": ":root {}" }));
        const theme = getExtensionThemeNotes().find((note) => note.getOwnedLabelValue("appTheme") === "extension-spec_theme");
        expect(theme?.title).toBe("Spec theme");
        expect(theme?.getOwnedLabelValue("appThemeBase")).toBe("next-dark");

        const { body } = await CoreApiTester.build().get<{ val: string, title: string }[]>("/api/options/user-themes");
        expect(body).toContainEqual(expect.objectContaining({ val: "extension-spec_theme", title: "Spec theme" }));

        await getContext().init(() => uninstallExtension("spec_theme"));
        expect(becca.getNote("_extension_spec_theme")).toBeNull();
    });

    it("writes the settings with a CSS variable into the stylesheet of a theme, replacing them on each change", async () => {
        const settings = [ { key: "accent", type: "color", default: "#0078d4", cssVariable: "--spec-accent" } ];
        await install(buildPackage({ id: "spec_vars", type: "theme", name: "Vars", settings }, { "theme.css": ":root {}" }));
        const themeCss = () => String(getExtensionThemeNotes()
            .find((note) => note.getOwnedLabelValue("appTheme") === "extension-spec_vars")?.getContent());
        expect(themeCss()).toMatch(/^:root \{\}\n\/\*.*\*\/\n:root:root:root \{\n    --spec-accent: #0078d4;\n\}\n$/);

        await getContext().init(() => setExtensionSettings("spec_vars", { accent: "#ff0000" }));
        expect(themeCss()).toContain("--spec-accent: #ff0000;");
        expect(themeCss()).not.toContain("#0078d4");
        await getContext().init(() => uninstallExtension("spec_vars"));
    });

    it("refuses a package that is not an extension", async () => {
        await expect(install(zipSync({ "index.js": strToU8("") }))).rejects.toThrow("no extension.json");
        await expect(install(buildPackage({ ...PLUGIN, id: "Bad ID" }, { "frontend.js": "" }))).rejects.toThrow("may only have");
        await expect(install(buildPackage(PLUGIN, { "notes.txt": "" }))).rejects.toThrow("no script and no stylesheet");
        await expect(install(buildPackage({ ...PLUGIN, frontend: "missing.js" }, {}))).rejects.toThrow("no 'missing.js'");
    });
});
