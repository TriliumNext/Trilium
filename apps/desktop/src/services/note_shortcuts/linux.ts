import electron from "electron";
import fs from "fs";

import { getLinuxLaunchCommand } from "../auto_launch.js";
import type { NoteShortcut, ShortcutFormat } from "./shortcuts.js";

/**
 * The values of `XDG_CURRENT_DESKTOP` for desktops that show no files. The GNOME of Ubuntu shows
 * them, and its value is `ubuntu:GNOME`.
 */
const DESKTOPS_WITHOUT_FILES = [ "GNOME", "Pantheon" ];

/** A desktop entry that starts the app. Several desktops open no entry of the type `Link`. */
export const linuxFormat: ShortcutFormat = {
    extension: ".desktop",
    iconSizes: [ 256 ],
    iconExtension: ".png",
    encodeIcon: ([ { png } ]) => png,
    // Desktops show the `Name=` line, not the name of the file.
    isNameInFile: true,

    isAvailable() {
        const desktop = electron.app.getPath("desktop");
        // The desktop cannot start a Flatpak by the path of its executable.
        return !process.env.FLATPAK_ID
            && !DESKTOPS_WITHOUT_FILES.includes(process.env.XDG_CURRENT_DESKTOP ?? "")
            // The desktop folder is the home folder when the user has turned it off.
            && desktop !== electron.app.getPath("home") && fs.existsSync(desktop);
    },

    async write(draft, shortcut) {
        await fs.promises.writeFile(draft, buildDesktopEntry(shortcut));
        // Ubuntu refuses a launcher without this mode, and other desktops ask first.
        await fs.promises.chmod(draft, 0o755);
    }
};

function buildDesktopEntry({ name, link, icon }: NoteShortcut) {
    return [
        "[Desktop Entry]",
        "Type=Application",
        `Name=${name}`,
        `Exec=${getLinuxLaunchCommand()} ${link}`,
        `Icon=${icon ?? "trilium"}`,
        "Terminal=false",
        ""
    ].join("\n");
}
