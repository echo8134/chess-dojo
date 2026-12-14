import { Course } from '@/database/course';
import { GameKey } from '@/database/game';
import {
    Directory,
    DirectoryItemTypes,
} from '@jackstenglein/chess-dojo-common/src/database/directory';
import { shortHash } from './copies';
import {
    DEFAULT_OFFERED_MODES,
    ItemId,
    ItemMode,
    ItemPlan,
    MilestoneText,
    OFFERED_MODES,
    OfferedMode,
    readCourse,
} from './courseEditor';

/** The Reader shows the course PGN until the student has a working copy. */
export interface CanonicalItem {
    kind: 'canonical';
    key: string;
    id: ItemId;
    name: string;
    pgn: string;
    /** The course item's plan. A working copy never changes it. */
    plan: ItemPlan;
    allowExport: boolean;
    offeredModes?: OfferedMode[];
    milestone?: MilestoneText;
}

/** A game the student owns, opened and saved in place. */
export interface OwnItem {
    kind: 'own';
    key: string;
    name: string;
    game: GameKey;
}

export type StudyItem = CanonicalItem | OwnItem;

export interface StudyChapter {
    /** Absent for chapters assembled from a directory. */
    course?: Pick<Course, 'type' | 'id' | 'owner' | 'allowExport' | 'kind' | 'coverUrl'>;
    milestones?: { mode: 'chapter' } | { mode: 'section'; id: string; text?: MilestoneText };
    name: string;
    items: StudyItem[];
}

export interface StudyBook {
    title: string;
    chapters: StudyChapter[];
    /** Number of games skipped because the student does not own them. */
    skipped: number;
}

/** Public timeline marks store a hash of the cohort and game ID. */
async function gameItemKey(game: GameKey): Promise<string> {
    return `game:${await shortHash(`${game.cohort}/${game.id}`)}`;
}

/** Lesson and two-sided memorization share the practice slot with Solve. */
export const studyModeSlot = {
    read: 'read',
    book: 'book',
    solve: 'solve',
    memorize: 'solve',
    lesson: 'solve',
} as const satisfies Record<ItemMode, OfferedMode>;

export function availableStudyModes(item: StudyItem): readonly OfferedMode[] {
    if (item.kind === 'own') return DEFAULT_OFFERED_MODES;
    const offered = item.offeredModes ?? DEFAULT_OFFERED_MODES;
    return OFFERED_MODES.filter(
        (mode) => mode === studyModeSlot[item.plan.mode] || offered.includes(mode),
    );
}

export function courseBook(course: Course): StudyBook {
    const outline = readCourse(course);
    const source = {
        type: course.type,
        id: course.id,
        owner: course.owner,
        allowExport: outline.settings.allowExport,
        coverUrl: course.coverUrl,
        kind: course.kind,
    };
    const mode = outline.settings.milestoneMode;
    const chapters = outline.sections.flatMap((section): StudyChapter[] =>
        section.items.length > 0
            ? [
                  {
                      name: section.name,
                      course: source,
                      milestones:
                          mode === 'section'
                              ? {
                                    mode,
                                    id: `section:${course.type}/${course.id}/${section.id}`,
                                    text: section.milestone,
                                }
                              : mode === 'chapter'
                                ? { mode }
                                : undefined,
                      items: section.items.map((item) => ({
                          kind: 'canonical',
                          key: item.key,
                          id: item.id,
                          name: item.title,
                          pgn: item.pgn,
                          milestone: mode === 'chapter' ? item.milestone : undefined,
                          plan: item.plan,
                          allowExport: source.allowExport,
                          offeredModes: outline.settings.offeredModes,
                      })),
                  },
              ]
            : [],
    );
    return { title: outline.settings.name, chapters, skipped: 0 };
}

export async function directoryBook(directory: Directory, username: string): Promise<StudyBook> {
    const items: StudyItem[] = [];
    let skipped = 0;
    for (const id of directory.itemIds) {
        const item = directory.items[id];
        if (!item || item.type === DirectoryItemTypes.DIRECTORY) {
            continue;
        }
        if (item.type !== DirectoryItemTypes.OWNED_GAME || item.metadata.owner !== username) {
            skipped += 1;
            continue;
        }
        const game = { cohort: item.metadata.cohort, id: item.metadata.id };
        items.push({
            kind: 'own',
            key: await gameItemKey(game),
            name: `${item.metadata.white} vs ${item.metadata.black}`,
            game,
        });
    }
    return {
        title: directory.name,
        chapters: items.length > 0 ? [{ name: directory.name, items }] : [],
        skipped,
    };
}

export function itemsOf(book: StudyBook): StudyItem[] {
    return book.chapters.flatMap((chapter) => chapter.items);
}

/**
 * Combine books in material order. Preserve item keys, which already include the course.
 */
export function concatBooks(title: string, books: StudyBook[]): StudyBook {
    return {
        title,
        chapters: books.flatMap((book) => book.chapters),
        skipped: books.reduce((n, book) => n + book.skipped, 0),
    };
}

/** Keep the given items in book order and remove empty chapters. */
export function sliceBook(book: StudyBook, items: StudyItem[]): StudyBook {
    const keep = new Set(items.map((item) => item.key));
    const chapters = book.chapters
        .map((chapter) => ({
            ...chapter,
            items: chapter.items.filter((item) => keep.has(item.key)),
        }))
        .filter((chapter) => chapter.items.length > 0);
    return { ...book, chapters };
}

/** Find the chapter by item key. */
export function chapterOf(book: StudyBook, item: StudyItem): StudyChapter | undefined {
    return book.chapters.find((chapter) => chapter.items.some((i) => i.key === item.key));
}

/**
 * Follow reading order across chapters. Next skips completed items unless all remaining items
 * are complete. In that case it advances one item. Prev always goes back one item.
 */
export function neighbours(
    book: StudyBook,
    current: StudyItem,
    done?: ReadonlySet<string>,
): { prev?: StudyItem; next?: StudyItem } {
    const items = itemsOf(book);
    const index = items.findIndex((item) => item.key === current.key);
    if (index < 0) {
        return {};
    }
    const later = items.slice(index + 1);
    const next = (done && later.find((item) => !done.has(item.key))) ?? later[0];
    return { prev: items[index - 1], next };
}
