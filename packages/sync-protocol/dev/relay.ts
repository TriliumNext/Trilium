import { join } from "node:path";

import { startRelayServer } from "./relay_server.js";

const { port, store, stop } = await startRelayServer(Number(process.env.PORT ?? 8765), undefined, process.env.STORAGE && join(process.env.STORAGE, "relay.db"));
console.log(`The relay listens on ws://127.0.0.1:${port}. It keeps the log ${store.getLog().id} until it stops.`);

for (const signal of [ "SIGINT", "SIGTERM" ]) {
    process.on(signal, () => void stop().then(() => process.exit()));
}
