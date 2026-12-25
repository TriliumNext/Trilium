import type { CryptoProvider, ScryptOptions } from "@triliumnext/core";
import { binary_utils } from "@triliumnext/core";
import crypto from "crypto";
import { promisify } from "util";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const scryptAsync = promisify(crypto.scrypt) as (
    password: crypto.BinaryLike,
    salt: crypto.BinaryLike,
    keyLength: number,
    options: crypto.ScryptOptions
) => Promise<Buffer>;

export default class NodejsCryptoProvider implements CryptoProvider {

    createHash(algorithm: "md5" | "sha1" | "sha256" | "sha512", content: string | Uint8Array): Uint8Array {
        return crypto.createHash(algorithm).update(content).digest();
    }

    createCipheriv(algorithm: "aes-128-cbc", key: Uint8Array, iv: Uint8Array): { update(data: Uint8Array): Uint8Array; final(): Uint8Array; } {
        return crypto.createCipheriv(algorithm, key, iv);
    }

    createDecipheriv(algorithm: "aes-128-cbc", key: Uint8Array, iv: Uint8Array) {
        return crypto.createDecipheriv(algorithm, key, iv);
    }

    randomBytes(size: number): Uint8Array {
        return crypto.randomBytes(size);
    }

    randomString(length: number): string {
        let result = "";
        for (let i = 0; i < length; i++) {
            result += CHARS[crypto.randomInt(CHARS.length)];
        }
        return result;
    }

    hmac(secret: string | Uint8Array, value: string | Uint8Array) {
        // Bytes are used as they are and text as UTF-8, like the browser provider does.
        const hmac = crypto.createHmac("sha256", binary_utils.wrapStringOrBuffer(secret));
        hmac.update(binary_utils.wrapStringOrBuffer(value));
        return hmac.digest("base64");
    }

    async scrypt(
        password: Uint8Array | string,
        salt: Uint8Array | string,
        keyLength: number,
        options: ScryptOptions = {}
    ): Promise<Uint8Array> {
        const { N = 16384, r = 8, p = 1 } = options;
        const passwordBytes = binary_utils.wrapStringOrBuffer(password);
        const saltBytes = binary_utils.wrapStringOrBuffer(salt);
        // The async variant runs on the libuv thread pool, so the event loop keeps serving.
        return new Uint8Array(await scryptAsync(passwordBytes, saltBytes, keyLength, { N, r, p }));
    }

    constantTimeCompare(a: Uint8Array, b: Uint8Array): boolean {
        const bufA = Buffer.from(a);
        const bufB = Buffer.from(b);

        if (bufA.length !== bufB.length) {
            // Compare bufA against itself to maintain constant time behavior
            crypto.timingSafeEqual(bufA, bufA);
            return false;
        }

        return crypto.timingSafeEqual(bufA, bufB);
    }

    base64Encode(bytes: Uint8Array): string {
        // View the existing memory (zero-copy) rather than reallocating, then let Node's native
        // (C++) encoder do the work — orders of magnitude faster than a per-byte JS loop.
        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    }

    base64Decode(base64: string): Uint8Array {
        return Buffer.from(base64, "base64");
    }
}
