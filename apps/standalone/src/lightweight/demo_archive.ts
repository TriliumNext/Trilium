import { isDisplayableLocale } from "@triliumnext/commons";

/** A missing localized file can resolve to the SPA shell, even with HTTP status 200. */
async function fetchZip(name: string): Promise<Uint8Array | null> {
    try {
        const response = await fetch(`/server-assets/db/${name}.zip`);
        const contentType = response.headers.get("content-type");
        if (!response.ok || contentType?.toLowerCase().includes("text/html")) {
            return null;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Demo archives are nonempty: the first entry starts with a ZIP local file header.
        const zip = bytes[0] === 0x50 && bytes[1] === 0x4b
            && bytes[2] === 0x03 && bytes[3] === 0x04;
        return zip ? bytes : null;
    } catch {
        // An offline cache may contain only the default demo.
        return null;
    }
}

export async function fetchDemoArchive(locale?: string): Promise<Uint8Array | null> {
    if (isDisplayableLocale(locale) && locale !== "en") {
        const localized = await fetchZip(`demo-${locale}`);
        if (localized) {
            return localized;
        }
    }
    return fetchZip("demo");
}
