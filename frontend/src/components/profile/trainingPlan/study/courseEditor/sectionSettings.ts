/**
 * Store the description and mode settings of every section in one `StudySectionSettings` tag. The
 * API drops JSON fields it doesn't know but preserves PGN tags, so one game of the course carries
 * a versioned map keyed by section ID. `readCourse` removes the tag from the items it returns.
 */
import { Course, isNonblankCourseText } from '@/database/course';
import { escapeText, ITEM_TAGS, readTags, unescapeText, writeTags } from './itemPgn';
import { ITEM_MODES, SECTION_DESCRIPTION_LIMIT, SectionSettings } from './model';

const TAG = ITEM_TAGS.sections;
const VERSION = 1;

type SettingsMap = ReadonlyMap<string, SectionSettings>;

export interface StoredSectionSettings {
    /** Settings by section ID. Sections without settings have no entry. */
    settings: SettingsMap;
    /** The tag value a newer version of the editor wrote. Keep it and refuse section edits. */
    newer?: string;
}

/** One game's place in the course. */
interface Slot {
    pgns: string[];
    index: number;
}

/** Every game in reading order. */
function slots(course: Course): Slot[] {
    return (course.chapters ?? []).flatMap((chapter) =>
        (chapter?.modules ?? []).flatMap((module) => {
            const pgns = module?.pgns ?? [];
            return pgns.flatMap((pgn, index) =>
                isNonblankCourseText(pgn) ? [{ pgns, index }] : [],
            );
        }),
    );
}

function carriers(course: Course): (Slot & { value: string })[] {
    return slots(course).flatMap((slot) => {
        const pgn = slot.pgns[slot.index];
        const value = pgn.includes(TAG) ? readTags(pgn).get(TAG) : undefined;
        return value === undefined ? [] : [{ ...slot, value }];
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Apply a change to one section's settings. Order the modes, drop empty text and return undefined
 * when no setting remains.
 */
export function mergeSectionSettings(
    current: SectionSettings | undefined,
    change: Partial<SectionSettings>,
): SectionSettings | undefined {
    const { description, defaultMode, offeredModes } = { ...current, ...change };
    const merged: SectionSettings = {};
    const text = description?.trim();
    if (text) merged.description = text;
    if (defaultMode) merged.defaultMode = defaultMode;
    if (offeredModes) {
        merged.offeredModes = ITEM_MODES.filter((mode) => offeredModes.includes(mode));
    }
    return Object.keys(merged).length ? merged : undefined;
}

/** Ignore values of the wrong type and unknown modes, as the item tags do. */
function decodeEntry(entry: unknown): SectionSettings | undefined {
    if (!isRecord(entry)) return undefined;
    const { d, m, o } = entry;
    const names = typeof o === 'string' ? o.split(',') : [];
    const offeredModes = ITEM_MODES.filter((mode) => names.includes(mode));
    return mergeSectionSettings(undefined, {
        description: typeof d === 'string' ? d.slice(0, SECTION_DESCRIPTION_LIMIT) : undefined,
        defaultMode: ITEM_MODES.find((mode) => mode === m),
        // Only an empty string means that no other mode is offered.
        offeredModes: offeredModes.length || o === '' ? offeredModes : undefined,
    });
}

function decode(value: string): SettingsMap | 'newer' | undefined {
    let data: unknown;
    try {
        data = JSON.parse(unescapeText(value));
    } catch {
        return undefined;
    }
    if (!isRecord(data)) return undefined;
    if (typeof data.v === 'number' && data.v > VERSION) return 'newer';
    if (data.v !== VERSION || !isRecord(data.s)) return undefined;
    return new Map(
        Object.entries(data.s).flatMap(([id, entry]) => {
            const settings = decodeEntry(entry);
            return settings ? [[id, settings] as const] : [];
        }),
    );
}

/** Sort by section ID, so reordering sections leaves the tag unchanged. */
function encode(settings: SettingsMap): string {
    const entries = [...settings]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([id, { description, defaultMode, offeredModes }]) => {
            const entry = { d: description, m: defaultMode, o: offeredModes?.join(',') };
            return [id, entry] as const;
        });
    return escapeText(JSON.stringify({ v: VERSION, s: Object.fromEntries(entries) }));
}

/** Read the first valid tag. The admin form can duplicate the game that carries it. */
export function readSectionSettings(course: Course): StoredSectionSettings {
    for (const { value } of carriers(course)) {
        const decoded = decode(value);
        if (decoded === 'newer') return { settings: new Map(), newer: value };
        if (decoded) return { settings: decoded };
    }
    return { settings: new Map() };
}

/**
 * Leave exactly one tag holding `next`, in place. The game that carries it keeps it, and the first
 * game of the course takes over when that game is gone. Write nothing when the settings are already
 * stored. A course without games cannot store settings.
 *
 * @param stored What `readSectionSettings` returned before the edit.
 */
export function writeSectionSettings(
    course: Course,
    stored: StoredSectionSettings,
    next: SettingsMap,
): void {
    const held = carriers(course);
    const kept = held.find(({ value }) => decode(value)) ?? held.at(0);
    const { newer } = stored;
    if (newer === undefined && held.length <= 1) {
        const current = kept && decode(kept.value);
        if (encode(current instanceof Map ? current : new Map()) === encode(next)) return;
    }
    const target = kept ?? slots(course).at(0);
    if (!target) return;
    const put = ({ pgns, index }: Slot, value: string | null) => {
        pgns[index] = writeTags(pgns[index], { [TAG]: value });
    };
    for (const other of held) if (other !== target) put(other, null);
    put(target, newer ?? (next.size ? encode(next) : null));
}

/** The game without the settings it carries for the course's sections. */
export function withoutSectionSettings(pgn: string): string {
    return pgn.includes(TAG) ? writeTags(pgn, { [TAG]: null }) : pgn;
}
