import { type HelpBundle, type HiddenSubtreeItem, isDisplayableLocale } from "@triliumnext/commons";
import { InAppHelpProvider } from "@triliumnext/core";
import i18next from "i18next";

import helpMeta from "../../../server/src/assets/help/help_meta.json";

/** Where the build copies the guide's content and assets (see vite.config.mts). */
const HELP_ASSETS = "server-assets/help";

/**
 * Standalone in-app help provider, reading the same artifacts the server does: the note tree
 * `edit-docs` builds from the User Guide, and the rendered content of its pages.
 *
 * The default (English) tree is inlined by the bundler, because the subtree is built synchronously
 * on every becca load. Localized trees and all content bundles are fetched by {@link load} during
 * worker startup: they are not needed before then, and `getContent`/`getSubtree` are synchronous
 * by the time anything reads them. Languages without a translation fall back to the English
 * artifacts.
 */
export default class StandaloneInAppHelpProvider extends InAppHelpProvider {

    private defaultMeta = helpMeta as HiddenSubtreeItem[];
    private metaByLocale = new Map<string, HiddenSubtreeItem[]>();
    private contentByLocale = new Map<string, HelpBundle>();
    private availableLocales = new Set<string>([ "en" ]);
    private pendingLoads = new Map<string, Promise<void>>();

    getHelpHiddenSubtreeData(locale?: string): HiddenSubtreeItem[] {
        if (locale) {
            const localized = this.metaByLocale.get(locale);
            if (localized) {
                return localized;
            }
        }
        return this.defaultMeta;
    }

    getHelpContent(locale?: string): HelpBundle {
        if (locale) {
            const localized = this.contentByLocale.get(locale);
            if (localized) {
                return localized;
            }
        }
        return this.contentByLocale.get("en") ?? {};
    }

    getHelpAssetBase(): string {
        return HELP_ASSETS;
    }

    async getHelpAsset(assetPath: string): Promise<Uint8Array | null> {
        const url = `/${HELP_ASSETS}/${assetPath.split("/").map(encodeURIComponent).join("/")}`;
        try {
            const response = await fetch(url);
            return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
        } catch {
            return null;
        }
    }

    /**
     * Loads the English fallback and the active display language; other shipped languages are
     * fetched lazily via {@link ensureLocale} when the user switches language.
     */
    async load(preferredLocale = i18next.language || "en"): Promise<void> {
        try {
            const locales = await this.loadLocales();
            this.availableLocales = new Set([ "en", ...locales ]);
            const toLoad = [ "en" ];
            if (preferredLocale !== "en" && this.availableLocales.has(preferredLocale)) {
                toLoad.push(preferredLocale);
            }
            await Promise.all(toLoad.map((locale) => this.ensureLocale(locale)));
        } catch (e) {
            console.warn("[Worker] In-app help content could not be loaded:", e);
        }
    }

    async ensureLocale(locale: string): Promise<void> {
        if (!this.availableLocales.has(locale) || this.contentByLocale.has(locale)) {
            return;
        }
        const existing = this.pendingLoads.get(locale);
        if (existing) {
            return existing;
        }
        const task = this.loadLocale(locale)
            .catch((e) => {
                console.warn("[Worker] In-app help content could not be loaded:", e);
            })
            .finally(() => {
                this.pendingLoads.delete(locale);
            });
        this.pendingLoads.set(locale, task);
        return task;
    }

    /** The languages the shipped assets carry a translation for (`help_locales.json`). */
    private async loadLocales(): Promise<string[]> {
        try {
            const response = await fetch(`/${HELP_ASSETS}/help_locales.json`);
            if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
                return [ "en" ];
            }
            const parsed = await response.json();
            return Array.isArray(parsed) ? parsed.filter(isDisplayableLocale) : [ "en" ];
        } catch {
            return [ "en" ];
        }
    }

    private async loadLocale(locale: string): Promise<void> {
        const suffix = locale === "en" ? "" : `.${locale}`;
        // English metadata is already bundled: a missing network copy must not hide English pages.
        const [ metaResponse, contentResponse ] = await Promise.all([
            locale === "en" ? null : fetch(`/${HELP_ASSETS}/help_meta${suffix}.json`),
            fetch(`/${HELP_ASSETS}/help_content${suffix}.json`)
        ]);

        if (!contentResponse.ok || (metaResponse && !metaResponse.ok)) {
            throw new Error(`Missing help files for ${locale}`);
        }
        // Publish the localized tree and its pages together. If either is the SPA fallback,
        // leave the English tree and content in place and let a later language switch retry.
        const content = await contentResponse.json() as HelpBundle;
        const meta = metaResponse ? await metaResponse.json() as HiddenSubtreeItem[] : null;
        if (!content || typeof content !== "object" || Array.isArray(content)
            || (metaResponse && !Array.isArray(meta))) {
            throw new Error(`Invalid help files for ${locale}`);
        }
        if (meta) {
            this.metaByLocale.set(locale, meta);
        }
        this.contentByLocale.set(locale, content);
    }

}
