export { APPROVAL_STATUSES, KiError, KiHomeError, READER_MAX_ARTIFACTS, READER_MAX_FILE_BYTES, REQUIRED_FIELDS, SLUG_PATTERN } from './types.js';
export { assertSlug, isValidSlug, resolveKiHome } from './paths.js';
export { validateMetadata } from './metadata.js';
export { KiService } from './store.js';
export type {
  ApprovalStatus,
  KiApproval,
  KiArtifact,
  KiListEntry,
  KiListReport,
  KiMetadata,
  KiServiceOptions,
  KiValidation,
  KnowledgeItem,
  MetadataCheck,
  UpsertKiInput,
} from './types.js';
export { copyItemsFromRoots, formatCopyReport } from './copy.js';
export type { CopyOptions, CopyReport } from './copy.js';
export { formatKnowledgeItem } from './format.js';
export { deriveProjectName } from './project.js';
export { VERSION } from './version.js';
export { escapeText } from './text.js';
