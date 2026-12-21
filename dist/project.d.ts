/**
 * The project name of a folder: the `name` in the nearest package.json that has one, going up from the folder (the
 * root of the disk and the home folder are not looked at); else the name of the folder itself. Undefined for the root
 * of the disk and for the home folder: neither is a project, and the home folder's name is often the user's name.
 */
export declare function deriveProjectName(startDir: string): Promise<string | undefined>;
