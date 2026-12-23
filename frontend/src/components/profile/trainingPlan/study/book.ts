import { Course } from '@/database/course';
import { GameKey } from '@/database/game';
import {
    Directory,
    DirectoryItemTypes,
} from '@jackstenglein/chess-dojo-common/src/database/directory';
import { shortHash } from './copies';
import {
    automaticMode,
    chapterModes,
    CourseSettings,
    ITEM_MODES,
    ItemId,
    ItemMode,
    ItemPlan,
    ItemView,
    MilestoneText,
    readCourse,
    SectionId,
    SectionView,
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
    /** Compare items against this mode in the course contents when the section sets one. */
    sectionDefaultMode?: ItemMode;
    /** The modes the member can choose. Omit for the Reader's default choices. */
    offeredModes?: ItemMode[];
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
    course?: Pick<Course, 'type' | 'id' | 'owner' | 'allowExport' | 'kind' | 'coverUrl'> &
        Pick<CourseSettings, 'defaultMode' | 'offeredModes'>;
    /** The course section behind the chapter. Its ID is unique only within the course. */
    section?: { id: SectionId; description?: string };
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

/**
 * The modes the member can choose for an item, in menu order.
 *
 * @param opening The mode the item opens in. An own game takes it from its loaded PGN.
 */
export function availableStudyModes(
    item: OwnItem | Pick<CanonicalItem, 'kind' | 'plan' | 'offeredModes'>,
    opening: ItemMode = item.kind === 'canonical' ? item.plan.mode : 'read',
): readonly ItemMode[] {
    const offered = item.kind === 'canonical' ? item.offeredModes : undefined;
    return offered
        ? ITEM_MODES.filter((mode) => mode === opening || offered.includes(mode))
        : chapterModes(opening, {});
}

/** The mode of an item without its own, and the setting that decides it. */
export interface InheritedMode {
    mode: ItemMode;
    from: 'section' | 'course';
}

export function inheritedMode(
    pgn: string,
    section: Pick<SectionView, 'defaultMode'> | undefined,
    course: Pick<CourseSettings, 'defaultMode'> | undefined,
    previewLesson: boolean,
): InheritedMode {
    if (section?.defaultMode) return { mode: section.defaultMode, from: 'section' };
    const mode = course?.defaultMode ?? (previewLesson ? 'lesson' : automaticMode(pgn));
    return { mode, from: 'course' };
}

/** How the Reader opens an item and the modes it offers, from the editor's view of the item. */
export function readerModes(
    item: Pick<ItemView, 'key' | 'pgn' | 'plan' | 'settings'>,
    section: Pick<SectionView, 'defaultMode' | 'offeredModes'> | undefined,
    course: Pick<CourseSettings, 'defaultMode' | 'offeredModes'> | undefined,
): Required<Pick<CanonicalItem, 'plan' | 'offeredModes'>> {
    const plan = item.plan;
    return {
        plan,
        offeredModes: chapterModes(plan.mode, {
            item,
            section,
            course,
        }),
    };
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
        defaultMode: outline.settings.defaultMode,
        offeredModes: outline.settings.offeredModes,
    };
    const mode = outline.settings.milestoneMode;
    const chapters = outline.sections.flatMap((section): StudyChapter[] =>
        section.items.length > 0
            ? [
                  {
                      name: section.name,
                      course: source,
                      section: { id: section.id, description: section.description },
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
                          allowExport: source.allowExport,
                          ...(section.defaultMode && { sectionDefaultMode: section.defaultMode }),
                          ...readerModes(item, section, source),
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
