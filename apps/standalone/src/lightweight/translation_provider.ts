import { LOCALE_IDS } from "@triliumnext/commons";
import type i18next from "i18next";
import I18NextHttpBackend from "i18next-http-backend";

const NAMESPACE = "server";

let englishCatalogue: { url: string, response: Promise<Response> } | null = null;

export default async function translationProvider(i18nextInstance: typeof i18next, locale: LOCALE_IDS) {
    await i18nextInstance.use(I18NextHttpBackend).init({
        lng: locale,
        fallbackLng: "en",
        ns: NAMESPACE,
        backend: {
            loadPath: `${getCataloguesUrl()}/{{lng}}/{{ns}}.json`,
            alternateFetch: fetchCatalogue
        },
        returnEmptyString: false,
        debug: true
    });
}

/**
 * Starts downloading the English catalogue, which every start needs, so that it travels while the
 * worker loads core. {@link translationProvider} uses the response.
 */
export function requestEnglishCatalogue() {
    const url = `${getCataloguesUrl()}/en/${NAMESPACE}.json`;
    const response = fetch(url).then(async (downloading) =>
        new Response(await downloading.arrayBuffer(), { status: downloading.status }));
    // `fetchCatalogue()` requests the file again after a failure.
    response.catch(() => {});
    englishCatalogue = { url, response };
}

async function fetchCatalogue(url: string, init?: RequestInit): Promise<Response> {
    const requested = englishCatalogue;
    if (requested?.url === url) {
        englishCatalogue = null;
        try {
            const response = await requested.response;
            if (response.ok) return response;
        } catch {
            // The request below reports the failure.
        }
    }
    return fetch(url, init);
}

function getCataloguesUrl() {
    return import.meta.resolve("../server-assets/translations");
}
