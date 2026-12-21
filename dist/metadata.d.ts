import { type KiApproval, type MetadataCheck, type UpsertKiInput } from './types.js';
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;
/** JSON text, with or without a byte order mark in front. */
export declare const parseJson: (text: string) => unknown;
/** One sentence per problem a write would leave in metadata.json, each with the way out. */
export declare function refusal(o: {
    slug: string;
    problems: string[];
    call: 'update' | 'approve';
}): string;
/** The approval record as it is stored: status, by and timestamp only, each of the right type. */
export declare function cleanApproval(approval: unknown): KiApproval;
export declare function checkInput(input: UpsertKiInput, key: (name: string) => string): void;
/** Checks a parsed metadata.json against format v1. Errors break the format; warnings hide the item from some readers. */
export declare function validateMetadata(value: unknown): MetadataCheck;
