/**
 * @module
 *
 * The attributes that reach a note, in an order that comes from synced data alone (design 5.1):
 * the note's own attributes by position and then by ID, then what each parent passes down, the
 * parents by branch ID, then what its templates give. Becca and Froca give their notes to the walk
 * as `WalkNote`, so the backend and the client read a label alike.
 *
 * Notes that reach each other through their parents and their own `template` and `inherit`
 * relations form a group. Each note of a group gets every attribute that reaches it, computed
 * from the group alone, so the result does not depend on which note was read first. A group of
 * more than 50 notes, or whose attributes take more than 20,000 offers, is not read.
 */

import type { LabelReader } from "./event_dates.js";

/** The fields of an attribute that the walk reads. `BAttribute` and `FAttribute` have them. */
export interface WalkAttribute {
    attributeId: string;
    /** `label` or `relation`; the walk reads no other type. */
    type: string;
    name: string;
    value: string;
    position: number;
    isInheritable: boolean;
}

/** What the walk reads of a note. */
export interface WalkNote<A extends WalkAttribute> {
    noteId: string;
    getOwnedAttributes(): A[];
    /** The parents, each with the ID of the branch to it. A search note is no parent here. */
    getParents(): { branchId: string; note: WalkNote<A> }[];
    /** The target of a `template` or `inherit` relation, or `null` when it is not loaded. */
    getTarget(noteId: string): WalkNote<A> | null;
}

/** What one pass keeps, so that each note is read once. */
export interface WalkPass<A extends WalkAttribute> {
    /** The list of each note that the pass walked, `null` for a note that it does not read. */
    lists: Map<string, A[] | null>;
    /** The group of each note that the pass met, `null` for a note on no cycle. */
    groups: Map<string, WalkGroup<A> | null>;
    facts: Map<string, NoteFacts<A>>;
}

/** The most notes of a group that is read. */
export const WALK_GROUP_MAX_NOTES = 50;
/** The most offers of a group that is read. An offer is one attribute offered to one note. */
export const WALK_GROUP_MAX_OFFERS = 20_000;

/** The notes of a group, by note ID. */
interface WalkGroup<A extends WalkAttribute> {
    notes: NoteFacts<A>[];
}

/** What the walk reads of a note, once per pass. */
interface NoteFacts<A extends WalkAttribute> {
    note: WalkNote<A>;
    /** Its own attributes, by position and then by ID. */
    own: A[];
    /** Its parents by branch ID; none for the root and the hidden root. */
    parents: WalkNote<A>[];
    /** The targets of its own `template` and `inherit` relations that are loaded, in order. */
    templates: WalkNote<A>[];
}

/** What the computation of a group keeps for one of its notes. */
interface GroupNote<A extends WalkAttribute> {
    facts: NoteFacts<A>;
    /** Every attribute that reaches the note, so far. */
    all: A[];
    allIds: Set<string>;
    /** Its own attributes and those that its parents pass down, where its templates come from. */
    passed: A[];
    passedIds: Set<string>;
    /** How many attributes of `passed` were looked at for templates. */
    passedRead: number;
    templateIds: Set<string>;
    /** Where the note takes from, in the order of the walk: a note of the group, or a list. */
    parentSources: Source<A>[];
    templateSources: Source<A>[];
    /** The notes of the group that take from this one. */
    takers: Taker<A>[];
    isQueued: boolean;
}

type Source<A extends WalkAttribute> = { member: GroupNote<A> } | { list: A[] };

interface Taker<A extends WalkAttribute> {
    member: GroupNote<A>;
    isParent: boolean;
    /** How many attributes of the source were offered to this taker. */
    offered: number;
}

export function createWalkPass<A extends WalkAttribute>(): WalkPass<A> {
    return { lists: new Map(), groups: new Map(), facts: new Map() };
}

/**
 * The attributes that reach a note, each once, or `null` when the note lies in a group past its
 * limits or takes from one. Without a `pass`, the walk makes its own.
 */
export function walkAttributes<A extends WalkAttribute>(
    note: WalkNote<A>,
    pass: WalkPass<A> = createWalkPass()
): A[] | null {
    const known = pass.lists.get(note.noteId);
    if (known !== undefined) {
        return known;
    }

    findGroups(note, pass);
    const group = pass.groups.get(note.noteId);
    return group ? readGroup(group, note.noteId, pass) : readAlone(note, pass);
}

/** Reads the first label of a name in a list of attributes. */
export function createLabelReader(attributes: readonly WalkAttribute[]): LabelReader {
    const values = new Map<string, string>();
    for (const attribute of attributes) {
        if (attribute.type === "label" && !values.has(attribute.name)) {
            values.set(attribute.name, attribute.value);
        }
    }
    return (name) => values.get(name) ?? null;
}

/** Orders the attributes of one note as the walk reads them: by position, then by ID. */
export function byPositionAndId(a: WalkAttribute, b: WalkAttribute) {
    return a.position - b.position || compareText(a.attributeId, b.attributeId);
}

/** A note on no cycle, as Becca walks it. */
function readAlone<A extends WalkAttribute>(note: WalkNote<A>, pass: WalkPass<A>): A[] | null {
    const facts = getFacts(note, pass);
    const passed = facts.own.slice();
    const fromTemplates: A[] = [];

    for (const parent of facts.parents) {
        const list = walkAttributes(parent, pass);
        if (list === null) {
            pass.lists.set(note.noteId, null);
            return null;
        }
        passed.push(...list.filter((attribute) => attribute.isInheritable));
    }

    for (const relation of passed) {
        const template = isTemplateRelation(relation) ? note.getTarget(relation.value) : null;
        const list = template ? walkAttributes(template, pass) : [];
        if (list === null) {
            pass.lists.set(note.noteId, null);
            return null;
        }
        fromTemplates.push(...list.filter((attribute) => !isTemplateMarker(attribute)));
    }

    const result = withoutRepeats([ ...passed, ...fromTemplates ]);
    pass.lists.set(note.noteId, result);
    return result;
}

/**
 * Gives each note of a group the least set of attributes that contains its own attributes, the
 * inheritable attributes of its parents and the attributes of its templates, by offering what a
 * note gains to the notes that take from it until no set grows. Returns the list of `noteId`.
 */
function readGroup<A extends WalkAttribute>(
    group: WalkGroup<A>, noteId: string, pass: WalkPass<A>
): A[] | null {
    const members = new Map<string, GroupNote<A>>();
    for (const facts of group.notes) {
        members.set(facts.note.noteId, createGroupNote(facts));
    }
    const queue: GroupNote<A>[] = [];
    let offers = 0;

    const markUnread = () => {
        for (const facts of group.notes) {
            pass.lists.set(facts.note.noteId, null);
        }
        return null;
    };
    const enqueue = (member: GroupNote<A>) => {
        if (!member.isQueued) {
            member.isQueued = true;
            queue.push(member);
        }
    };
    /** Offers an attribute to a note of the group; `false` once the group is past its offers. */
    const offer = (member: GroupNote<A>, attribute: A, isPassed: boolean) => {
        offers++;
        if (!member.allIds.has(attribute.attributeId)) {
            member.allIds.add(attribute.attributeId);
            member.all.push(attribute);
            enqueue(member);
        }
        if (isPassed && !member.passedIds.has(attribute.attributeId)) {
            member.passedIds.add(attribute.attributeId);
            member.passed.push(attribute);
            enqueue(member);
        }
        return offers <= WALK_GROUP_MAX_OFFERS;
    };
    /** Adds a template of a note; `false` when the group is not read. */
    const addTemplate = (member: GroupNote<A>, template: WalkNote<A>) => {
        if (member.templateIds.has(template.noteId)) {
            return true;
        }
        member.templateIds.add(template.noteId);

        const templateMember = members.get(template.noteId);
        if (templateMember) {
            templateMember.takers.push({ member, isParent: false, offered: 0 });
            member.templateSources.push({ member: templateMember });
            enqueue(templateMember);
            return true;
        }

        const list = walkAttributes(template, pass);
        if (list === null) {
            return false;
        }
        member.templateSources.push({ list });
        return list.every((attribute) =>
            isTemplateMarker(attribute) || offer(member, attribute, false));
    };

    if (group.notes.length > WALK_GROUP_MAX_NOTES) {
        return markUnread();
    }

    // The own attributes and the parents, inside the group or outside it.
    for (const member of members.values()) {
        if (!member.facts.own.every((attribute) => offer(member, attribute, true))) {
            return markUnread();
        }

        for (const parent of member.facts.parents) {
            const parentMember = members.get(parent.noteId);
            if (parentMember) {
                parentMember.takers.push({ member, isParent: true, offered: 0 });
                member.parentSources.push({ member: parentMember });
                continue;
            }

            const list = walkAttributes(parent, pass);
            if (list === null) {
                return markUnread();
            }
            member.parentSources.push({ list });
            const isWithinLimits = list.every((attribute) =>
                !attribute.isInheritable || offer(member, attribute, true));
            if (!isWithinLimits) {
                return markUnread();
            }
        }
    }

    // What a note gains goes to the notes that take from it, until no set grows.
    for (let head = 0; head < queue.length; head++) {
        const member = queue[head];
        member.isQueued = false;

        for (; member.passedRead < member.passed.length; member.passedRead++) {
            const relation = member.passed[member.passedRead];
            const template = isTemplateRelation(relation)
                ? member.facts.note.getTarget(relation.value)
                : null;
            if (template && !addTemplate(member, template)) {
                return markUnread();
            }
        }

        for (const taker of member.takers) {
            for (; taker.offered < member.all.length; taker.offered++) {
                const attribute = member.all[taker.offered];
                const isTaken = taker.isParent
                    ? attribute.isInheritable
                    : !isTemplateMarker(attribute);
                if (isTaken && !offer(taker.member, attribute, taker.isParent)) {
                    return markUnread();
                }
            }
        }
    }

    let result: A[] | null = null;
    for (const [ memberId, member ] of members) {
        const list = orderGroupNote(member);
        pass.lists.set(memberId, list);
        if (memberId === noteId) {
            result = list;
        }
    }
    return result;
}

/**
 * The order of a note of a group: its own attributes, then the rest in the order of a walk from
 * the note that visits each note once, its parents before its templates.
 */
function orderGroupNote<A extends WalkAttribute>(member: GroupNote<A>): A[] {
    const list: A[] = [];
    const listedIds = new Set<string>();
    const visited = new Set<GroupNote<A>>();

    const add = (attributes: A[]) => {
        for (const attribute of attributes) {
            if (member.allIds.has(attribute.attributeId) && !listedIds.has(attribute.attributeId)) {
                listedIds.add(attribute.attributeId);
                list.push(attribute);
            }
        }
    };
    const visit = (current: GroupNote<A>) => {
        if (visited.has(current)) {
            return;
        }
        visited.add(current);
        add(current.facts.own);
        for (const source of [ ...current.parentSources, ...current.templateSources ]) {
            if ("list" in source) {
                add(source.list);
            } else {
                visit(source.member);
            }
        }
    };

    visit(member);
    return list;
}

function createGroupNote<A extends WalkAttribute>(facts: NoteFacts<A>): GroupNote<A> {
    return {
        facts,
        all: [],
        allIds: new Set(),
        passed: [],
        passedIds: new Set(),
        passedRead: 0,
        templateIds: new Set(),
        parentSources: [],
        templateSources: [],
        takers: [],
        isQueued: false
    };
}

/**
 * Finds the groups of the notes that `start` reaches through parents and its own `template` and
 * `inherit` relations: Tarjan's algorithm, with a stack of frames in place of recursion.
 */
function findGroups<A extends WalkAttribute>(start: WalkNote<A>, pass: WalkPass<A>) {
    if (pass.groups.has(start.noteId)) {
        return;
    }
    // A note whose parents and templates are all placed lies on no cycle.
    const { parents, templates } = getFacts(start, pass);
    const isPlaced = (note: WalkNote<A>) =>
        note.noteId !== start.noteId && pass.groups.has(note.noteId);
    if (parents.every(isPlaced) && templates.every(isPlaced)) {
        pass.groups.set(start.noteId, null);
        return;
    }

    interface Visit {
        facts: NoteFacts<A>;
        index: number;
        low: number;
        isOnStack: boolean;
        edges: WalkNote<A>[];
        nextEdge: number;
    }

    const visits = new Map<string, Visit>();
    const stack: Visit[] = [];
    const frames: Visit[] = [];
    const push = (note: WalkNote<A>) => {
        const facts = getFacts(note, pass);
        const visit: Visit = {
            facts,
            index: visits.size,
            low: visits.size,
            isOnStack: true,
            edges: [ ...facts.parents, ...facts.templates ],
            nextEdge: 0
        };
        visits.set(note.noteId, visit);
        stack.push(visit);
        frames.push(visit);
    };

    push(start);

    while (frames.length > 0) {
        const frame = frames[frames.length - 1];
        if (frame.nextEdge < frame.edges.length) {
            const target = frame.edges[frame.nextEdge];
            const targetVisit = visits.get(target.noteId);
            frame.nextEdge++;
            if (pass.groups.has(target.noteId)) {
                continue;
            } else if (!targetVisit) {
                push(target);
            } else if (targetVisit.isOnStack) {
                frame.low = Math.min(frame.low, targetVisit.index);
            }
            continue;
        }

        frames.pop();
        if (frames.length > 0) {
            const caller = frames[frames.length - 1];
            caller.low = Math.min(caller.low, frame.low);
        }
        if (frame.low !== frame.index) {
            continue;
        }

        const component = stack.splice(stack.indexOf(frame));
        const noteId = frame.facts.note.noteId;
        const isCycle = component.length > 1 || frame.edges.some((edge) => edge.noteId === noteId);
        const notes = component.map((visit) => visit.facts).sort((a, b) =>
            compareText(a.note.noteId, b.note.noteId));
        for (const visit of component) {
            visit.isOnStack = false;
            pass.groups.set(visit.facts.note.noteId, isCycle ? { notes } : null);
        }
    }
}

function getFacts<A extends WalkAttribute>(note: WalkNote<A>, pass: WalkPass<A>): NoteFacts<A> {
    const known = pass.facts.get(note.noteId);
    if (known) {
        return known;
    }

    const own = note.getOwnedAttributes().slice().sort(byPositionAndId);
    // Inheritable attributes of the root are not meant for the hidden subtree.
    const parents = note.noteId === "root" || note.noteId === "_hidden"
        ? []
        : note.getParents().slice().sort(byBranchId).map((parent) => parent.note);
    const templates: WalkNote<A>[] = [];
    for (const relation of own) {
        const template = isTemplateRelation(relation) ? note.getTarget(relation.value) : null;
        if (template) {
            templates.push(template);
        }
    }

    const facts = { note, own, parents, templates };
    pass.facts.set(note.noteId, facts);
    return facts;
}

function isTemplateRelation(attribute: WalkAttribute) {
    return attribute.type === "relation"
        && (attribute.name === "template" || attribute.name === "inherit");
}

/** `#template` marks a template, and the notes made from it do not take it. */
function isTemplateMarker(attribute: WalkAttribute) {
    return attribute.type === "label"
        && (attribute.name === "template" || attribute.name === "workspaceTemplate");
}

function withoutRepeats<A extends WalkAttribute>(attributes: A[]): A[] {
    const ids = new Set<string>();
    return attributes.filter((attribute) => {
        if (ids.has(attribute.attributeId)) {
            return false;
        }
        ids.add(attribute.attributeId);
        return true;
    });
}

function byBranchId(a: { branchId: string }, b: { branchId: string }) {
    return compareText(a.branchId, b.branchId);
}

/** Compares by UTF-16 code units, which every instance does alike, unlike `localeCompare()`. */
function compareText(a: string, b: string) {
    return Number(a > b) - Number(a < b);
}
