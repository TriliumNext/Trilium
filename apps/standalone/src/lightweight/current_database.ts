/**
 * Which pool entry holds the live database. The worker opens the database while core still loads,
 * so this module must not import core.
 *
 * @module
 */

/** Where the pointer to the live database is kept, in the origin's private filesystem. */
const POINTER_FILE = "trilium-current-database";

/**
 * The two names a database is ever kept under.
 *
 * A restore writes the new database in beside the old one and then points at it, so the name it
 * writes to has to be the one that is *not* live. Alternating between two settles that: whichever is
 * live, the other is free, and a restore can never be preparing over the database it is replacing.
 */
export const DATABASE_NAMES = [ "/trilium.db", "/trilium.alt.db" ] as const;

/** The database opened when nothing has ever been restored. */
export const DEFAULT_DATABASE_NAME = DATABASE_NAMES[0];

/**
 * Reads which pool entry holds the live database.
 *
 * Falls back to the original name, which is what every instance that has never restored anything is
 * still using, and what a browser that has lost the pointer should reach for.
 */
export async function readCurrentDatabaseName(): Promise<string> {
    try {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(POINTER_FILE);
        const name = (await (await handle.getFile()).text()).trim();

        return name || DEFAULT_DATABASE_NAME;
    } catch {
        return DEFAULT_DATABASE_NAME;
    }
}

/** Points the next start at `dbName`, which is the whole of what makes a database the live one. */
export async function writeCurrentDatabaseName(dbName: string): Promise<void> {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(POINTER_FILE, { create: true });
    const writable = await handle.createWritable();

    try {
        await writable.write(dbName);
    } catch (e) {
        await writable.abort();
        throw e;
    }
    await writable.close();
}
