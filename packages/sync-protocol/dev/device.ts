import { createInterface } from "node:readline";

import { decodeInvitation, encodeInvitation } from "../src/index.js";
import { createDemoDevice } from "./demo_device.js";
import { createDocument, joinDocument } from "./demo_document.js";

const HELP = "title <text> | add <line> | show | invite | approve <code> | devices | revoke <device> | offline | online | quit";
const [ , , name = "device", invitation ] = process.argv;
// A device in memory forgets what it accepted, so it can't return with the same ID.
const deviceId = `${name}-${process.pid}`;
const log = (text: string) => console.log(`[${deviceId}] ${text}`);

const membership = invitation
    ? await joinDocument(decodeInvitation(new Uint8Array(Buffer.from(invitation, "base64url"))), deviceId, name, (status) => {
        log(status.type === "code" ? `Type this on the other device: approve ${status.code}` : Object.values(status).join(" "));
        if (status.type === "failed") {
            process.exit(1);
        }
    })
    : await createDocument(Number(process.env.PORT ?? 8765), deviceId);
const device = await createDemoDevice(membership, {
    onStatus: (status) => log(status.type === "revoked" ? `revoked by ${status.revocation.author}` : Object.values(status).join(" ")),
    onInviterStatus: (status) => log(`Invitation: ${Object.values(status).join(" ")}`),
    onConflict: log
});
const commands: Record<string, (text: string) => unknown> = {
    title: (text) => device.setTitle(text),
    add: (text) => device.addLine(text),
    show: () => console.log(`# ${device.getTitle()}\n${device.getContent() ?? "(on its way)"}`),
    invite: () => console.log(`pnpm --filter sync-protocol dev:device <name> ${Buffer.from(encodeInvitation(device.invite())).toString("base64url")}`),
    approve: (code) => device.approve(code),
    devices: () => console.log(device.getDevices().join("\n")),
    revoke: (id) => device.revoke(id),
    offline: () => device.client.stop(),
    online: () => device.client.start(),
    quit: () => process.exit()
};
device.client.start();
console.log(HELP);

for await (const line of createInterface({ input: process.stdin })) {
    const [ , command, text ] = /^(\S*)\s*(.*)$/.exec(line) ?? [];
    try {
        await (commands[command] ?? (() => console.log(HELP)))(text);
    } catch (error) {
        log((error as Error).message);
    }
}

process.exit();
