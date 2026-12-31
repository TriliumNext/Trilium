import { execFile } from "child_process";
import fs from "fs";
import { promisify } from "util";

import type { ShortcutFormat } from "./shortcuts.js";

/**
 * JavaScript for `osascript`, which hides the extension of a file and sets its icon. The paths are
 * arguments of the script, never a part of its code.
 */
const COMPLETE_SCRIPT = `
ObjC.import("AppKit");
function run([ file, icon ]) {
    $.NSFileManager.defaultManager.setAttributesOfItemAtPathError(
        $({ NSFileExtensionHidden: true }), file, null);
    if (icon) {
        const image = $.NSImage.alloc.initWithContentsOfFile(icon);
        $.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, file, 0);
    }
}`;

/** An `.inetloc` file, which opens an app link. A `.webloc` file opens only web addresses. */
export const macosFormat: ShortcutFormat = {
    extension: ".inetloc",
    // The largest icon on the desktop: 128 points, at twice the pixels.
    iconSizes: [ 256 ],
    iconExtension: ".png",
    encodeIcon: ([ { png } ]) => png,
    isNameInFile: false,
    isAvailable: () => true,

    async write(draft, { link }) {
        await fs.promises.writeFile(draft, buildLinkFile(link));
    },

    async complete(draft, { icon }) {
        await promisify(execFile)("/usr/bin/osascript",
            [ "-l", "JavaScript", "-e", COMPLETE_SCRIPT, draft, icon ?? "" ], { timeout: 10_000 });
    }
};

/** A property list with the address, as the Finder writes it for a dragged link. */
function buildLinkFile(link: string) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" \
"http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>URL</key>
    <string>${link}</string>
</dict>
</plist>
`;
}
