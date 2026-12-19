import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import { fetchExtension, fetchExtensionUpdate } from "../../services/extension_sources.js";
import {
    getExtensionSettings, getExtensionSettingsOfScript, getExtensionSource, getInstalledExtensions, installExtension,
    setExtensionEnabled, setExtensionSettings, uninstallExtension
} from "../../services/extensions.js";
import { wrapStringOrBuffer } from "../../services/utils/binary.js";

/** `GET /api/extensions`: the installed plugins and themes. */
function list() {
    return getInstalledExtensions();
}

/** `POST /api/extensions/upload`: installs the uploaded `.zip`. */
async function upload(req: Request) {
    if (!req.file) {
        throw new ValidationError("No file was uploaded.");
    }
    const manifest = await installExtension(wrapStringOrBuffer(req.file.buffer as string | Uint8Array), { source: { kind: "file" } });
    return { manifest };
}

/** `POST /api/extensions/install-url` with `{ url }`: installs from a repository or a link to a zip. */
async function installFromUrl(req: Request) {
    const url = (req.body as { url?: unknown })?.url;
    if (typeof url !== "string" || !url.trim()) {
        throw new ValidationError("A URL is required.");
    }
    const { zip, ...release } = await fetchExtension(url);
    return { manifest: await installExtension(zip, release) };
}

/** `POST /api/extensions/:id/update`: installs the latest release from where the extension came from. */
async function update(req: Request<{ id: string }>) {
    const { zip, ...release } = await fetchExtensionUpdate(getExtensionSource(req.params.id));
    return { manifest: await installExtension(zip, release) };
}

/** `PUT /api/extensions/:id/enabled` with `{ enabled }`. */
function setEnabled(req: Request<{ id: string }>) {
    const enabled = (req.body as { enabled?: unknown })?.enabled;
    if (typeof enabled !== "boolean") {
        throw new ValidationError("'enabled' must be true or false.");
    }
    setExtensionEnabled(req.params.id, enabled);
}

/** `GET /api/extensions/:id/settings`. */
function getSettings(req: Request<{ id: string }>) {
    return getExtensionSettings(req.params.id);
}

/** `PUT /api/extensions/:id/settings` with the values to change. */
function setSettings(req: Request<{ id: string }>) {
    const values = req.body;
    if (!values || typeof values !== "object" || Array.isArray(values)) {
        throw new ValidationError("The settings must be an object.");
    }
    return setExtensionSettings(req.params.id, values as Record<string, unknown>);
}

/** `GET /api/extensions/settings-of-script/:noteId`: the settings a script of an extension reads. */
function getSettingsOfScript(req: Request<{ noteId: string }>) {
    return getExtensionSettingsOfScript(req.params.noteId);
}

/** `DELETE /api/extensions/:id`. */
function uninstall(req: Request<{ id: string }>) {
    uninstallExtension(req.params.id);
}

export default { list, upload, installFromUrl, update, setEnabled, getSettings, setSettings, getSettingsOfScript, uninstall };
