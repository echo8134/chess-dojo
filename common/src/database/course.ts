export const OFFERED_MODES = ['read', 'solve', 'book'] as const;
export type OfferedMode = (typeof OFFERED_MODES)[number];

/** Courses without an offeredModes field keep the original reader choices. */
export const DEFAULT_OFFERED_MODES: readonly OfferedMode[] = ['read', 'solve'];
