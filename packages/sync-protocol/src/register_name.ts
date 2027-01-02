/** An entity, such as a note or a label. The note that it belongs to is its home, and never changes. */
export interface EntityName {
    /** The ID of the home. A note that is its own home has its own ID here. */
    home: string;
    /** The kind of the entity, such as `note` or `attribute`. */
    type: string;
    id: string;
}

/** A field of an entity that is a unit of conflict, such as the title of a note. */
export interface RegisterName {
    /** `null` for a register of the document itself. */
    entity: EntityName | null;
    field: string;
}

/** Written by every change that could close a cycle in the note tree, so that these changes take turns. */
export const TREE_REGISTER: RegisterName = { entity: null, field: "tree" };

const DOCUMENT = "document";
const NOTE = "note";
const WORD = /^[A-Za-z][A-Za-z0-9]*$/;

/**
 * Writes the name of an entity, such as `note:abc123/attribute:xyz789`. Register keys are made from
 * this text, so its form must never change.
 */
export function formatEntityName(entity: EntityName | null): string {
    if (!entity) {
        return DOCUMENT;
    }

    const home = formatPart(NOTE, entity.home);
    return isOwnHome(entity) ? home : `${home}/${formatPart(entity.type, entity.id)}`;
}

/** Writes the name of a register, such as `note:abc123/attribute:xyz789/value`. */
export function formatRegisterName({ entity, field }: RegisterName): string {
    if (!WORD.test(field)) {
        throw new Error(`Invalid field of a register: "${field}"`);
    }

    return `${formatEntityName(entity)}/${field}`;
}

/**
 * Reads the name of a register. Names come from other devices, so the result is `null`, not an
 * error, for a text that `formatRegisterName()` doesn't write.
 */
export function parseRegisterName(text: string): RegisterName | null {
    const separator = text.lastIndexOf("/");
    const field = text.slice(separator + 1);
    const entity = parseEntity(text.slice(0, Math.max(separator, 0)).split("/"));
    if (entity === undefined || !WORD.test(field)) {
        return null;
    }

    const name = { entity, field };
    return formatRegisterName(name) === text ? name : null;
}

/** Returns `undefined` if the parts don't name an entity, as `null` names the document. */
function parseEntity(parts: string[]): EntityName | null | undefined {
    if (parts.length === 1 && parts[0] === DOCUMENT) {
        return null;
    }

    const [ home, entity, ...rest ] = parts.map(parsePart);
    if (home?.type !== NOTE || entity === null || rest.length > 0) {
        return undefined;
    }

    return { home: home.id, ...(entity ?? home) };
}

function isOwnHome({ home, type, id }: EntityName) {
    return type === NOTE && id === home;
}

function formatPart(type: string, id: string) {
    if (!WORD.test(type)) {
        throw new Error(`Invalid type of an entity: "${type}"`);
    }
    if (!id) {
        throw new Error(`The ID of an entity of the type "${type}" is empty`);
    }

    return `${type}:${id.replaceAll("%", "%25").replaceAll("/", "%2F")}`;
}

function parsePart(part: string) {
    const separator = part.indexOf(":");
    const type = part.slice(0, Math.max(separator, 0));
    const id = part.slice(separator + 1).replaceAll("%2F", "/").replaceAll("%25", "%");
    return WORD.test(type) && id ? { type, id } : null;
}
