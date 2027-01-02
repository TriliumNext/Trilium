import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/** A connection between a device and its relay. */
export interface LinkSpeed {
    /** From the device to the relay, in Mbit/s. */
    up: number;
    down: number;
    /** The time of a round trip in milliseconds. */
    roundTrip: number;
}

const BITS_PER_BYTE = 8;
/** What one connection can have on its way, so that several connections share the link. */
const WINDOW_BYTES = 256 * 1024;

/**
 * Forwards every connection to `target` at the speed of a slower network, and returns its own port. All
 * connections share the link. It doesn't lose packets, and has neither TLS nor the slow start of TCP.
 */
export async function startSlowLink(target: number, { up, down, roundTrip }: LinkSpeed) {
    const links = { up: new Link(up, roundTrip), down: new Link(down, roundTrip) };
    const server = createServer((device) => {
        const relay = connect(target, "127.0.0.1");
        for (const socket of [ device, relay ]) {
            socket.setNoDelay(true);
            // The other side closes too, as the connection is of no use any more.
            socket.on("error", () => {});
        }
        // The handshake takes a round trip before the first byte.
        void forward(device, relay, links.up, roundTrip);
        void forward(relay, device, links.down, 0);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return { port: (server.address() as AddressInfo).port, stop: () => server.close() };
}

/** One direction of the connection. */
class Link {
    private freeAt = 0;
    private readonly bytesPerMs: number;
    private readonly delay: number;

    constructor(speed: number, roundTrip: number) {
        this.bytesPerMs = speed * 1000 / BITS_PER_BYTE;
        this.delay = roundTrip / 2;
    }

    /** Returns when the last of the bytes arrives. */
    send(bytes: number) {
        this.freeAt = Math.max(performance.now(), this.freeAt) + bytes / this.bytesPerMs;
        return this.freeAt + this.delay;
    }

    /** How many bytes fit on the way at the same time, so that the distance doesn't limit the speed. */
    getWindow() {
        return WINDOW_BYTES + 2 * this.delay * this.bytesPerMs;
    }
}

async function forward(from: Socket, to: Socket, link: Link, handshake: number) {
    let underway = 0;
    let last = Promise.resolve();
    let isFirst = true;
    from.on("data", (data) => {
        underway += data.length;
        if (underway > link.getWindow()) {
            from.pause();
        }

        const arrival = link.send(data.length) + (isFirst ? handshake : 0);
        isFirst = false;
        last = last.then(async () => {
            const wait = arrival - performance.now();
            if (wait > 0) {
                await sleep(wait);
            }
            to.write(data);
            underway -= data.length;
            from.resume();
        });
    });
    await new Promise<void>((resolve) => from.once("close", () => resolve()));
    await last;
    to.end();
}

// The benchmark starts it as a process, so that the work of the devices doesn't delay it.
if (process.argv[1] === new URL(import.meta.url).pathname) {
    const [ target, up, down, roundTrip ] = process.argv.slice(2).map(Number);
    console.log((await startSlowLink(target, { up, down, roundTrip })).port);
}
