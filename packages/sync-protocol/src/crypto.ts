/** A private key of the host, which might not let anybody read its bytes. */
export type PrivateKey = object;

export interface KeyPair {
    /** 32 bytes, for both algorithms. */
    publicKey: Uint8Array;
    privateKey: PrivateKey;
}

/**
 * The encryption and the signatures of the host. They are asynchronous, as WebCrypto is, so they can't
 * run inside a transaction of the database. `Hasher` has what is needed there.
 */
export interface Crypto {
    getRandomBytes(length: number): Uint8Array;
    /** AES-256-GCM, with the tag of 16 bytes at the end of the result. */
    encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, associatedData: Uint8Array): Promise<Uint8Array>;
    /** Returns `null` if the key, the nonce, the ciphertext or the associated data isn't the right one. */
    decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, associatedData: Uint8Array): Promise<Uint8Array | null>;
    /** Creates a pair for X25519. */
    generateEncryptionKeys(): Promise<KeyPair>;
    /** X25519. Returns `null` if the public key would give the same secret to everybody. */
    agree(privateKey: PrivateKey, publicKey: Uint8Array): Promise<Uint8Array | null>;
    /** Creates a pair for Ed25519. */
    generateSigningKeys(): Promise<KeyPair>;
    sign(privateKey: PrivateKey, message: Uint8Array): Promise<Uint8Array>;
    verify(publicKey: Uint8Array, signature: Uint8Array, message: Uint8Array): Promise<boolean>;
}
