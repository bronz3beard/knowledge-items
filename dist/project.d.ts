/**
 * The project name of a folder: the `name` in the nearest package.json that has one, going up from the folder (the
 * root of the disk is not looked at); else the name of the folder itself. Undefined only for the root of the disk.
 */
export declare function deriveProjectName(startDir: string): Promise<string | undefined>;
