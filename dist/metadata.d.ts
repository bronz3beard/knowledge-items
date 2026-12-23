import { type KiApproval, type KiListOptions, type KiValidateOptions, type MetadataCheck, type UpsertKiInput } from './types.js';
/** A plain object: not null, not an array. JSON objects from disk and call inputs are checked with it. */
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;
/** JSON text, with or without a byte order mark in front. */
export declare const parseJson: (text: string) => unknown;
/** One sentence per problem a write would leave in metadata.json, each with the way out. */
export declare function refusal(o: {
    slug: string;
    problems: string[];
    call: 'update' | 'approve';
}): string;
/** The approval record as it is stored: status, by, timestamp and note only, each of the right type. */
export declare function cleanApproval(approval: unknown): KiApproval;
/**
 * Refuses a create or update input that is not well formed, before anything is read or written: a bad slug, a bad
 * artifact name, a name given twice, or two names that `key` says are one file on some disks.
 */
export declare function checkInput(input: UpsertKiInput, key: (name: string) => string): void;
/** Refuses list options of the wrong type or out of range, before anything is read. */
export declare function checkListOptions(options: KiListOptions): void;
/** Refuses validate options out of range. */
export declare function checkValidateOptions(options: KiValidateOptions): void;
/** Checks a parsed metadata.json against format v1. Errors break the format; warnings hide the item from some readers. */
export declare function validateMetadata(value: unknown): MetadataCheck;
