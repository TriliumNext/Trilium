#!/usr/bin/env node
/**
 * Prints the public and protected fields and methods of Java class files, with their descriptors,
 * without a JDK: node classdump.mjs <file.class>…
 * Enough to read an AAR's API (unzip it, then its classes.jar); `javap -c -p` shows method bodies.
 */
import { readFileSync } from "node:fs";

const ACC_PUBLIC = 0x1;
const ACC_PRIVATE = 0x2;
const ACC_PROTECTED = 0x4;
const ACC_STATIC = 0x8;
const ACC_INTERFACE = 0x200;
const ACC_ABSTRACT = 0x400;

for (const path of process.argv.slice(2)) {
    const bytes = readFileSync(path);
    let offset = 8;
    const u1 = () => bytes[offset++];
    const u2 = () => {
        const value = bytes.readUInt16BE(offset);
        offset += 2;
        return value;
    };
    const u4 = () => {
        const value = bytes.readUInt32BE(offset);
        offset += 4;
        return value;
    };

    const constants = readConstantPool(u1, u2, () => offset, (skip) => (offset += skip), bytes);
    const className = (index) => constants[constants[index].ref];
    const flags = u2();
    const name = className(u2());
    const superName = className(u2());
    const interfaces = Array.from({ length: u2() }, () => className(u2()));
    const skipAttributes = () => {
        for (let count = u2(); count > 0; count--) {
            u2();
            const length = u4();
            offset += length;
        }
    };
    const members = (kind) => Array.from({ length: u2() }, () => {
        const access = u2();
        const memberName = constants[u2()];
        const descriptor = constants[u2()];
        skipAttributes();
        return { kind, access, memberName, descriptor };
    });
    const fields = members("F");
    const methods = members("M");

    const type = classKind(flags);
    const implemented = interfaces.length ? ` implements ${interfaces.join(",")}` : "";
    console.log(`${type} ${name} extends ${superName}${implemented}`);
    for (const { kind, access, memberName, descriptor } of [ ...fields, ...methods ]) {
        const synthetic = memberName === "<clinit>" || /^(access|lambda)\$/.test(memberName);
        if (access & ACC_PRIVATE || synthetic) continue;
        const visibility = visibilityOf(access);
        const scope = access & ACC_STATIC ? "static " : "";
        console.log(`  ${kind} ${scope}${visibility}${memberName} ${descriptor}`);
    }
    console.log();
}

function classKind(flags) {
    if (flags & ACC_INTERFACE) return "interface";
    return flags & ACC_ABSTRACT ? "abstract class" : "class";
}

function visibilityOf(access) {
    if (access & ACC_PUBLIC) return "public ";
    return access & ACC_PROTECTED ? "protected " : "";
}

/** Reads the constant pool: UTF-8 entries as strings, class and string entries as `{ ref }`. */
function readConstantPool(u1, u2, getOffset, skip, bytes) {
    const count = u2();
    const constants = new Array(count);
    for (let index = 1; index < count; index++) {
        const tag = u1();
        if (tag === 1) {
            const length = u2();
            constants[index] = bytes.toString("utf8", getOffset(), getOffset() + length);
            skip(length);
        } else if (tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20) {
            constants[index] = { ref: u2() };
        } else if (tag === 3 || tag === 4) {
            skip(4);
        } else if (tag === 5 || tag === 6) {
            skip(8);
            index++;
        } else if ([ 9, 10, 11, 12, 17, 18 ].includes(tag)) {
            skip(4);
        } else if (tag === 15) {
            skip(3);
        } else {
            throw new Error(`unknown constant tag ${tag}`);
        }
    }
    return constants;
}
