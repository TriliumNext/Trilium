import type i18next from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";

import translationProvider, { requestEnglishCatalogue } from "./translation_provider.js";

describe("translationProvider", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("wires up the HTTP backend and initializes i18next for the locale", async () => {
        const { config, use, init } = await initProvider();

        expect(use).toHaveBeenCalledTimes(1);
        expect(init).toHaveBeenCalledTimes(1);

        expect(config.lng).toBe("en");
        expect(config.fallbackLng).toBe("en");
        expect(config.ns).toBe("server");
        expect(config.returnEmptyString).toBe(false);
        expect(config.backend.loadPath).toContain("/{{lng}}/{{ns}}.json");
    });

    it("uses the requested English catalogue once, and only for its own URL", async () => {
        const { fetchCatalogue, urlOf } = await initProvider();
        const fetchMock = stubFetch(async () => new Response("later"));
        fetchMock.mockResolvedValueOnce(new Response("requested"));

        requestEnglishCatalogue();
        expect(fetchMock.mock.calls).toEqual([ [ urlOf("en") ] ]);

        expect(await (await fetchCatalogue(urlOf("ro"))).text()).toBe("later");
        expect(await (await fetchCatalogue(urlOf("en"))).text()).toBe("requested");
        expect(fetchMock).toHaveBeenCalledTimes(2);

        expect(await (await fetchCatalogue(urlOf("en"))).text()).toBe("later");
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([
        [ "fails", async () => { throw new TypeError("Failed to fetch"); } ],
        [ "is answered with an error", async () => new Response("", { status: 503 }) ]
    ])("downloads the catalogue again when the request %s", async (_case, firstAnswer) => {
        const { fetchCatalogue, urlOf } = await initProvider();
        const second = new Response("{}");
        const fetchMock = stubFetch(async () => second);
        fetchMock.mockImplementationOnce(firstAnswer);

        requestEnglishCatalogue();

        await expect(fetchCatalogue(urlOf("en"))).resolves.toBe(second);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

async function initProvider() {
    const init = vi.fn().mockResolvedValue(undefined);
    const use = vi.fn().mockReturnValue({ init });
    await translationProvider({ use } as unknown as typeof i18next, "en");

    const config = init.mock.calls[0][0];
    const urlOf = (locale: string): string => config.backend.loadPath
        .replace("{{lng}}", locale).replace("{{ns}}", "server");
    const fetchCatalogue: (url: string) => Promise<Response> = config.backend.alternateFetch;
    return { config, use, init, fetchCatalogue, urlOf };
}

function stubFetch(answer: () => Promise<Response>) {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(answer);
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}
