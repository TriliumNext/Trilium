import electron from "electron";
import fs from "fs";
import { t } from "i18next";
import path from "path";

import { isSquirrelInstall } from "../app_links.js";
import { encodeIco } from "./ico.js";
import type { ShortcutFormat } from "./shortcuts.js";

/** A `.lnk` file, which starts the app itself and so needs no registered link scheme. */
export const windowsFormat: ShortcutFormat = {
    extension: ".lnk",
    // The sizes that Microsoft lists for the icon of an app on Windows 11.
    iconSizes: [ 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256 ],
    iconExtension: ".ico",
    encodeIcon: encodeIco,
    isNameInFile: false,
    isAvailable: () => true,

    async write(draft, { link, icon }) {
        const target = getLaunchTarget();
        const isWritten = electron.shell.writeShortcutLink(draft, "create", {
            target,
            cwd: path.dirname(target),
            args: link,
            description: t("note_shortcuts.description"),
            ...icon ? { icon, iconIndex: 0 } : {}
        });
        if (!isWritten) {
            throw new Error("Windows did not write the shortcut");
        }
    }
};

/**
 * The executable that a shortcut starts. An update of Squirrel.Windows removes the directory of
 * the running version, so an installed copy starts through the launcher above that directory,
 * which passes its arguments on to the latest version.
 */
function getLaunchTarget() {
    const { execPath } = process;
    const launcher = path.resolve(path.dirname(execPath), "..", path.basename(execPath));
    return isSquirrelInstall() && fs.existsSync(launcher) ? launcher : execPath;
}
