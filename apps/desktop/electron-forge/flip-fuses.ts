/**
 * The Electron fuse hardening shared by every packaged build. electron-forge
 * burns {@link FUSES} in through its fuses plugin, layering the two asar
 * fuses on top in forge.config.ts. The Flathub build and the AppImage load
 * the app from a plain directory, which the asar fuses forbid, so they run
 * this file as a script, with tsx, to flip the set on their Electron binary
 * with both asar fuses off.
 */

import type { FuseConfig } from "@electron/fuses";
import { flipFuses, FuseV1Options, FuseVersion } from "@electron/fuses";

export const FUSES: FuseConfig = {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
};

// Only when run as a script. The AppImage passes a binary that forge already fused with the asar
// fuses on, so they are switched off explicitly.
if (process.argv[1] === import.meta.filename) {
    const binaryPath = process.argv[2];
    if (!binaryPath) {
        throw new Error("Pass the Electron binary to flip fuses on.");
    }
    flipFuses(binaryPath, {
        ...FUSES,
        [FuseV1Options.OnlyLoadAppFromAsar]: false,
        [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false
    }).then(
        () => console.log(`Flipped fuses on ${binaryPath}`),
        (err) => {
            console.error(err);
            process.exit(1);
        }
    );
}
