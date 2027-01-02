import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { createDemoDevice } from "./demo_device.js";
import { openDemoDocument } from "./demo_document.js";

const HELP = "title <text> | add <line> | show | devices | revoke <device> | offline | online | quit";
// A device in memory forgets what it accepted, so it can't return with the same ID.
const deviceId = `${process.argv[2] ?? "device"}-${process.pid}`;
const device = await createDemoDevice({
    port: Number(process.env.PORT ?? 8765),
    deviceId,
    document: await openDemoDocument(process.env.DOCUMENT ?? join(tmpdir(), "trilium-sync2-demo.json")),
    onStatus: (status) => console.log(`[${deviceId}]`, status.type === "revoked" ? `revoked by ${status.revocation.author}` : Object.values(status).join(" ")),
    onConflict: (text) => console.log(`[${deviceId}] ${text}`)
});
device.client.start();
console.log(HELP);

for await (const line of createInterface({ input: process.stdin })) {
    const [ , command, text ] = /^(\S*)\s*(.*)$/.exec(line) ?? [];
    switch (command) {
        case "title":
            device.setTitle(text);
            break;
        case "add":
            device.addLine(text);
            break;
        case "show":
            console.log(`# ${device.getTitle()}\n${device.getContent()}`);
            break;
        case "devices":
            console.log(device.getDevices().join("\n"));
            break;
        case "revoke":
            await device.revoke(text);
            break;
        case "offline":
            device.client.stop();
            break;
        case "online":
            device.client.start();
            break;
        case "quit":
            process.exit();
            break;
        default:
            console.log(HELP);
    }
}

process.exit();
