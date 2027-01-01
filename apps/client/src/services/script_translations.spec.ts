import type { ScriptTranslate } from "@triliumnext/commons/src/lib/script_api.js";
import i18next from "i18next";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../test/easy-froca.js";
import { type Bundle, executeBundleWithoutErrorHandling } from "./bundle.js";
import { preactAPI } from "./frontend_script_api_preact.js";
import { ensurePrintLocale, initLocale } from "./i18n.js";

const FILES: NonNullable<Bundle["translations"]>[string] = {
    "translation.json": "{ \"greet\": \"Hello, {{name}}!\" }",
    "translation-de.json": "{ \"greet\": \"Hallo, {{name}}!\" }",
    "rel:spanishTranslation": "{ \"greet\": \"¡Hola, {{name}}!\" }",
    "none.json": { error: "Translation file \"none.json\" not found." }
};
const MAP = `{
    en: "translation.json", de: "translation-de.json", es: "rel:spanishTranslation", fr: "none.json"
}`;

describe("translations of frontend scripts", () => {
    beforeEach(() => {
        window.glob.assetPath = "assets";
        const texts = { common: { save: "Save {{name}}", link: "App <Link>docs</Link>" } };
        vi.stubGlobal("fetch", vi.fn(async () => Response.json(texts)));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        window.glob.device = "desktop";
    });

    it("translates with the files of the bundle, in the display language", async () => {
        const script = `return api.useCustomTranslations(${MAP}, "en")("greet", { name: "A/B" });`;
        const texts: unknown[] = [];
        for (const language of [ "en", "de", "es", "ro" ] as const) {
            await initLocale(language);
            texts.push(await run(script));
        }
        expect(texts).toEqual([ "Hello, A/B!", "Hallo, A/B!", "¡Hola, A/B!", "Hello, A/B!" ]);
    });

    it("gives the app's own texts and the display language", async () => {
        await initLocale("pt_br");
        expect(await run(`return [
            api.getAppTranslation("common.save", { name: "A/B" }),
            api.getAppTranslation("common.none", { defaultValue: "None" }),
            api.getCurrentLanguage()
        ];`)).toEqual([ "Save A/B", "None", "pt-BR" ]);
    });

    it("goes on without a file, with a message in the log, unless it is the fallback", async () => {
        const log = vi.spyOn(console, "log").mockImplementation(() => {});
        const missing = "Translation file \"none.json\" not found.";

        await initLocale("fr");
        expect(await run(`return api.useCustomTranslations(${MAP})("greet", { name: "Ada" });`))
            .toBe("Hello, Ada!");
        expect(log.mock.calls.flat().join("\n")).toContain(missing);

        await expect(run(`api.useCustomTranslations(${MAP}, "fr");`)).rejects.toThrow(missing);
        await expect(run(`api.useCustomTranslations({ en: "toString" });`))
            .rejects.toThrow("Translation file \"toString\" did not come with the script.");
        log.mockRestore();
    });

    it("gives each note of the bundle its own files", async () => {
        await initLocale("en");
        const script = `return api.useCustomTranslations({ en: "translation.json" })("greet");`;
        const moduleTexts = { "translation.json": "{ \"greet\": \"Module text\" }" };
        expect(await run(script, moduleTexts)).toBe("Module text");
        await expect(run(script, {}))
            .rejects.toThrow("\"translation.json\" did not come with the script.");
    });

    it("lets a text place the elements of Trans, but not change their props", async () => {
        await initLocale("en");
        const { h, Trans } = preactAPI;
        const show = (text: string, isAppText = false) => {
            const container = document.createElement("div");
            const t = isAppText ? undefined : () => text;
            const components = { Link: h("a", { href: "https://example.com/" }) };
            act(() => render(h(Trans, { t, i18nKey: "common.link", components }), container));
            return container.innerHTML;
        };
        const link = "<a href=\"https://example.com/\">docs</a>";

        expect(show("Read the <Link>docs</Link>.<br/>Now")).toBe(`Read the ${link}.<br>Now`);
        for (const attributes of [
            " href=\"javascript:alert(1)\"", "\nhref='x' title=y", "/href=\"x\"",
            " a=\"<\" href=\"x\""
        ]) {
            expect(show(`<Link${attributes}>docs</Link>`)).toBe(link);
        }
        expect(show("<Link href='x' ")).toBe("<a href=\"https://example.com/\"></a>");
        expect(show("", true)).toBe(`App ${link}`);
    });

    it("counts in Trans by the t() of the script", async () => {
        await initLocale("en");
        const { h, Trans } = preactAPI;
        const t = await run(`return api.useCustomTranslations({
            en: { files_one: "<B>{{count}}</B> file", files_other: "<B>{{count}}</B> files" }
        });`) as ScriptTranslate;
        const container = document.createElement("div");
        const components = { B: h("b", {}) };
        act(() => render(h(Trans, { t, i18nKey: "files", count: 2, components }), container));
        expect(container.innerHTML).toBe("<b>2</b> files");
    });

    it("loads the app's texts on the print page once, when a script runs", async () => {
        window.glob.currentLocale = { id: "de", name: "Deutsch" };
        expect(ensurePrintLocale()).toBeUndefined();
        expect(fetch).not.toHaveBeenCalled();

        window.glob.device = "print";
        const init = vi.spyOn(i18next, "init");
        const script = `return [
            api.getCurrentLanguage(), api.currentNote.getLabelValue("greeting")
        ];`;
        expect(await Promise.all([ run(script), run(script) ]))
            .toEqual([ [ "de", "Hallo" ], [ "de", "Hallo" ] ]);
        expect(vi.mocked(fetch).mock.calls.map(([ url ]) => url)).toEqual([
            "assets/translations/de/translation.json", "assets/translations/de/entry.json"
        ]);
        expect(init).toHaveBeenCalledTimes(1);
    });
});

/** Runs a script, or with `moduleFiles` a child note of one that has files of its own. */
function run(script: string, moduleFiles?: Record<string, string>) {
    const { noteId } = buildNote({
        "title": "Script", "#greeting": "Hello", "#locale:de:greeting": "Hallo"
    });
    const module = buildNote({ title: "Module" });
    const bundle: Bundle = {
        script: `const api = apiContext.apis["${moduleFiles ? module.noteId : noteId}"]; ${script}`,
        html: "",
        noteId,
        allNoteIds: [ noteId, module.noteId ],
        translations: { [noteId]: FILES, ...(moduleFiles && { [module.noteId]: moduleFiles }) }
    };
    return executeBundleWithoutErrorHandling(bundle);
}
