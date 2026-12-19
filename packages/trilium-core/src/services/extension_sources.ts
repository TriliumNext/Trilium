import type { ExtensionSource } from "@triliumnext/commons";

import { ValidationError } from "../errors";
import type { ExtensionReleaseInfo } from "./extensions.js";

/** A package fetched from a URL, with what its source says about the release. */
export interface FetchedExtension extends ExtensionReleaseInfo {
    zip: Uint8Array;
}

const MAX_DOWNLOAD_SIZE = 50 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

/**
 * Fetches an extension package from a GitHub or GitLab repository, or from a direct link to a zip.
 *
 * For a repository the latest release is preferred: its `.zip` asset, else the source archive of its
 * tag. A repository without releases is installed from the archive of its default branch. GitHub
 * counts the downloads of release assets; GitLab and plain archives count none.
 */
export async function fetchExtension(rawUrl: string): Promise<FetchedExtension> {
    let url: URL;
    try {
        url = new URL(rawUrl.trim());
    } catch {
        throw new ValidationError("This is not a valid URL.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new ValidationError("Only http and https links can be installed.");
    }

    if (url.hostname === "github.com" || url.hostname === "www.github.com") {
        return fetchFromGitHub(url);
    }
    if (url.pathname.toLowerCase().endsWith(".zip")) {
        return { zip: await download(url.href), source: { kind: "url", url: url.href } };
    }
    if (url.hostname.includes("gitlab")) {
        return fetchFromGitLab(url);
    }
    throw new ValidationError("Give the link of a GitHub or GitLab repository, or of a .zip file.");
}

/** Fetches the package again from where an installed extension came from. */
export async function fetchExtensionUpdate(source: ExtensionSource) {
    if (!source.url || source.kind === "file") {
        throw new ValidationError("This extension was installed from a file, so it cannot be updated from a source.");
    }
    return fetchExtension(source.url);
}

async function fetchFromGitHub(url: URL): Promise<FetchedExtension> {
    const [ owner, rawRepo, section, kind, tag ] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/, "");
    if (!owner || !repo) {
        throw new ValidationError("The GitHub link does not name a repository.");
    }
    const api = `https://api.github.com/repos/${owner}/${repo}`;
    const source: ExtensionSource = { kind: "github", url: `https://github.com/${owner}/${repo}` };
    const releasePath = section === "releases" && kind === "tag" && tag ? `releases/tags/${encodeURIComponent(tag)}` : "releases/latest";

    const release = await getJson<GitHubRelease>(`${api}/${releasePath}`, true);
    if (release) {
        const asset = release.assets?.find((candidate) => candidate.name.toLowerCase().endsWith(".zip"));
        return {
            zip: await download(asset?.browser_download_url ?? release.zipball_url),
            source,
            downloads: asset?.download_count,
            releaseDate: release.published_at ?? undefined
        };
    }

    const info = await getJson<{ default_branch: string, pushed_at?: string }>(api, false);
    return {
        zip: await download(`${api}/zipball/${encodeURIComponent(info?.default_branch ?? "HEAD")}`),
        source,
        releaseDate: info?.pushed_at
    };
}

async function fetchFromGitLab(url: URL): Promise<FetchedExtension> {
    const path = url.pathname.split("/-/")[0].replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    if (!path.includes("/")) {
        throw new ValidationError("The GitLab link does not name a project.");
    }
    const api = `${url.origin}/api/v4/projects/${encodeURIComponent(path)}`;
    const source: ExtensionSource = { kind: "gitlab", url: `${url.origin}/${path}` };

    const releases = await getJson<GitLabRelease[]>(`${api}/releases?per_page=1`, true);
    const release = releases?.[0];
    if (release) {
        const link = release.assets?.links?.find((candidate) => (candidate.direct_asset_url ?? candidate.url).toLowerCase().endsWith(".zip"));
        const archive = release.assets?.sources?.find((candidate) => candidate.format === "zip");
        const zipUrl = link?.direct_asset_url ?? link?.url ?? archive?.url;
        if (zipUrl) {
            return { zip: await download(zipUrl), source, releaseDate: release.released_at ?? release.created_at };
        }
    }

    const info = await getJson<{ last_activity_at?: string }>(api, false);
    return {
        zip: await download(`${api}/repository/archive.zip`),
        source,
        releaseDate: info?.last_activity_at
    };
}

/** Reads JSON from an API, giving `undefined` for a 404 when that only means there is none. */
async function getJson<T>(url: string, allowMissing: boolean): Promise<T | undefined> {
    const response = await request(url, { Accept: "application/json" });
    if (response.status === 404 && allowMissing) return undefined;
    if (!response.ok) {
        throw new ValidationError(response.status === 404
            ? "The repository was not found, or it is private."
            : `The source answered with HTTP ${response.status}.`);
    }
    return await response.json() as T;
}

async function download(url: string) {
    const response = await request(url, { Accept: "application/octet-stream, application/zip, */*" });
    if (!response.ok) {
        throw new ValidationError(`Downloading the package failed with HTTP ${response.status}.`);
    }
    const length = Number(response.headers.get("content-length"));
    if (length > MAX_DOWNLOAD_SIZE) {
        throw new ValidationError("The package is larger than 50 MB.");
    }
    const content = new Uint8Array(await response.arrayBuffer());
    if (content.length > MAX_DOWNLOAD_SIZE) {
        throw new ValidationError("The package is larger than 50 MB.");
    }
    return content;
}

async function request(url: string, headers: Record<string, string>) {
    try {
        return await fetch(url, {
            headers: { ...headers, "User-Agent": "Trilium-Notes" },
            redirect: "follow",
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    } catch (e) {
        throw new ValidationError(`Could not reach ${new URL(url).hostname}: ${e instanceof Error ? e.message : String(e)}`);
    }
}

interface GitHubRelease {
    zipball_url: string;
    published_at?: string | null;
    assets?: { name: string, browser_download_url: string, download_count: number }[];
}

interface GitLabRelease {
    released_at?: string;
    created_at?: string;
    assets?: {
        links?: { url: string, direct_asset_url?: string }[];
        sources?: { format: string, url: string }[];
    };
}
