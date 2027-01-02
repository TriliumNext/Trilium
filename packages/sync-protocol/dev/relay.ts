import { startRelayServer } from "./relay_server.js";

const { port, store } = await startRelayServer(Number(process.env.PORT ?? 8765));
console.log(`The relay listens on ws://127.0.0.1:${port}. It keeps the log ${store.getLog().id} in memory.`);
