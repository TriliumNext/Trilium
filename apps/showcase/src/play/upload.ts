import { execFileSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Browser } from "playwright";

import { type Builder, repoRoot } from "../shared/build.ts";
import { DEVICES } from "../shared/scenes.ts";
import { listStoreShots } from "../shared/store_shots.ts";
import { checkPlayAssets, listing, shotsDir } from "./build.ts";

/**
 * Replaces the screenshots and the texts of the app's default Play Store listing, through the
 * Google Play Developer API, once the Play checks pass. The phone screenshots in
 * `out/screenshots` become the listing's phone screenshots, and the tablet ones both its 7-inch and
 * 10-inch tablet screenshots; the title and the short and full descriptions come from
 * `listing.json`. Committing the edit sends it for review; when the app's changes are
 * published by hand (managed publishing), the edit waits in the Play Console to be sent instead.
 *
 * `PLAY_SERVICE_ACCOUNT` names a Google Cloud service account that the Play Console's _Users and
 * permissions_ give _View app information_, _Manage store presence_ and, while the app has no
 * production release, _Edit and delete draft apps_ on the app: either its email address, which
 * the user signed in to `gcloud` impersonates with a short-lived token, or the path of a JSON
 * key, for an organization that allows them.
 */
export const PLAY_UPLOAD_TARGETS: Record<string, Builder> = {
    "play-upload": uploadListing
};

async function uploadListing(browser: Browser) {
    const checks = await checkPlayAssets(browser);
    if (checks.some((check) => !check.ok)) {
        throw new Error("The Play assets fail their checks, so nothing was uploaded.");
    }
    const shots = listStoreShots(shotsDir, "play", DEVICES);
    const files = Object.fromEntries(Object.keys(IMAGE_TYPES).map((device) => {
        const deviceShots = shots.filter((shot) => shot.device === device);
        return [ device, deviceShots.map((shot) => path.join(shotsDir, shot.file)) ];
    }));
    for (const [ device, deviceFiles ] of Object.entries(files)) {
        if (!deviceFiles.length) {
            throw new Error(`There are no ${device} screenshots in ${shotsDir}; build them first.`);
        }
    }

    console.log("Uploading the listing to Google Play...");
    const call = createClient(await signIn(), readPackageName());
    const { id: editId } = await call<{ id: string }>("POST", "edits");
    let committed = false;
    try {
        const { defaultLanguage } = await call<{ defaultLanguage: string }>(
            "GET", `edits/${editId}/details`);
        for (const [ device, imageTypes ] of Object.entries(IMAGE_TYPES)) {
            for (const imageType of imageTypes) {
                const images = `edits/${editId}/listings/${defaultLanguage}/${imageType}`;
                await call("DELETE", images);
                for (const file of files[device]) {
                    await call("POST", images, new Uint8Array(fs.readFileSync(file)));
                }
                const count = files[device].length;
                console.log(`  ${defaultLanguage} ${imageType}: ${count} screenshots`);
            }
        }
        const { name: title, shortDescription, fullDescription } = listing;
        await call("PATCH", `edits/${editId}/listings/${defaultLanguage}`,
            { title, shortDescription, fullDescription });
        console.log(`  ${defaultLanguage} title and descriptions`);
        committed = await commit(call, editId);
    } finally {
        if (!committed) await call("DELETE", `edits/${editId}`).catch(() => undefined);
    }
}

/** The image types of the listing that the screenshots of each device in `DEVICES` replace. */
const IMAGE_TYPES: Record<string, string[]> = {
    phone: [ "phoneScreenshots" ],
    tablet: [ "sevenInchScreenshots", "tenInchScreenshots" ]
};

const API_HOST = "https://androidpublisher.googleapis.com";
const API_URL = `${API_HOST}/androidpublisher/v3/applications`;
const UPLOAD_URL = `${API_HOST}/upload/androidpublisher/v3/applications`;
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const CREDENTIALS_URL = "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts";

/** The fields of a service account's JSON key that signing in reads. */
interface ServiceAccount {
    client_email: string;
    private_key: string;
    token_uri: string;
}

/**
 * A call to the API of the app's edits: `body`, when given, is a PNG uploaded as is, or an object
 * sent as JSON. Returns the JSON of the response, or throws with the API's message.
 */
type ApiCall = <T = unknown>(method: string, apiPath: string,
    body?: Uint8Array<ArrayBuffer> | object) => Promise<T>;

function createClient(accessToken: string, packageName: string): ApiCall {
    return async (method, apiPath, body) => {
        const isImage = body instanceof Uint8Array;
        const base = isImage ? UPLOAD_URL : API_URL;
        const url = `${base}/${packageName}/${apiPath}${isImage ? "?uploadType=media" : ""}`;
        const contentType = isImage ? "image/png" : "application/json";
        const response = await fetch(url, {
            method,
            headers: {
                Authorization: `Bearer ${accessToken}`,
                ...(body && { "Content-Type": contentType })
            },
            body: isImage || !body ? body : JSON.stringify(body)
        });
        const text = await response.text();
        if (!response.ok) {
            const message = `${method} ${apiPath}: ${response.status} ${text}`;
            throw new ApiError(message, response.status, text);
        }
        return text ? JSON.parse(text) : undefined;
    };
}

class ApiError extends Error {
    status: number;
    body: string;

    constructor(message: string, status: number, body: string) {
        super(message);
        this.status = status;
        this.body = body;
    }
}

/**
 * Commits the edit, which sends it for review. An app whose changes are published by hand refuses
 * that, and its edit is committed without being sent, for the Play Console to send. Returns
 * `true` once committed.
 */
async function commit(call: ApiCall, editId: string) {
    try {
        await call("POST", `edits/${editId}:commit`);
        console.log("  Committed and sent for review.");
    } catch (e) {
        const refused = e instanceof ApiError && e.status === 400
            && e.body.includes("changesNotSentForReview");
        if (!refused) throw e;
        await call("POST", `edits/${editId}:commit?changesNotSentForReview=true`);
        console.log("  Committed. Send the changes for review from the Play Console's "
            + "Publishing overview.");
    }
    return true;
}

/** Returns an access token for the API, as the service account `PLAY_SERVICE_ACCOUNT` names. */
function signIn() {
    const account = process.env.PLAY_SERVICE_ACCOUNT;
    if (!account) {
        throw new Error("Set PLAY_SERVICE_ACCOUNT to the email address or the JSON key of the "
            + "service account that uploads to Google Play.");
    }
    if (account.endsWith(".gserviceaccount.com")) return impersonate(account);
    return getAccessToken(JSON.parse(fs.readFileSync(account, "utf8")));
}

/**
 * Returns a token of the service account `email` that expires within the hour, which the user
 * signed in to `gcloud` asks for. The user needs the _Service Account Token Creator_ role on the
 * service account, and its project the IAM Service Account Credentials API.
 */
async function impersonate(email: string) {
    let userToken: string;
    try {
        userToken = execFileSync("gcloud", [ "auth", "print-access-token" ], {
            encoding: "utf8", stdio: [ "ignore", "pipe", "inherit" ]
        }).trim();
    } catch {
        throw new Error("Impersonating a service account needs `gcloud`, signed in with "
            + "`gcloud auth login`.");
    }
    const url = `${CREDENTIALS_URL}/${encodeURIComponent(email)}:generateAccessToken`;
    const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${userToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ scope: [ SCOPE ] })
    });
    const result = await response.json() as { accessToken?: string; error?: { message?: string } };
    if (!result.accessToken) {
        const reason = result.error?.message ?? response.status;
        throw new Error(`Google refused to let you act as ${email}: ${reason}`);
    }
    return result.accessToken;
}

/** The app's package name, which is the Capacitor app's ID. */
function readPackageName(): string {
    const config = path.join(repoRoot, "apps", "mobile", "capacitor.config.json");
    return JSON.parse(fs.readFileSync(config, "utf8")).appId;
}

/** Signs in as the service account with a signed JWT and returns an access token for the API. */
async function getAccessToken({ client_email, private_key, token_uri }: ServiceAccount) {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { iss: client_email, scope: SCOPE, aud: token_uri, iat: now, exp: now + 3600 };
    const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`;
    const signature = crypto.sign("RSA-SHA256", Buffer.from(unsigned), private_key);
    const response = await fetch(token_uri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion: `${unsigned}.${signature.toString("base64url")}`
        })
    });
    const result = await response.json() as { access_token?: string; error_description?: string };
    if (!result.access_token) {
        const reason = result.error_description ?? response.status;
        throw new Error(`Google refused the service account: ${reason}`);
    }
    return result.access_token;
}
