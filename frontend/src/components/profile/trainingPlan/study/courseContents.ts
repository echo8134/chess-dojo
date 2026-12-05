import { Header } from '@jackstenglein/chess';
import type { StudyBook, StudyChapter, StudyItem } from './book';
import { ITEM_MODES, resolvePlan } from './courseEditor';
import type { StudyReady, StudySessionState } from './useStudy';

export type ContentsStudy = Pick<
    StudyReady,
    'book' | 'courses' | 'current' | 'workedOn' | 'taskDescription'
> & {
    session?: Pick<
        StudySessionState,
        | 'task'
        | 'cohort'
        | 'mapping'
        | 'currentCount'
        | 'totalCount'
        | 'minutesSpent'
        | 'lastStudy'
        | 'historyStatus'
        | 'done'
    >;
};

export interface ContentsGroup {
    name?: string;
    first: number;
    items: StudyItem[];
}

export interface ContentsPart {
    courseId?: string;
    groups: ContentsGroup[];
}

export function contentsSectionName(
    book: StudyBook,
    section: StudyChapter,
    courseTitle = book.title,
) {
    const name = section.name.trim();
    if (!name) return;
    if (section.milestones?.mode === 'section') return name;
    // Legacy Master Games stores each game under a section with the identical title.
    if (section.items.length === 1 && name === section.items[0].name) return;
    if (
        book.chapters.length === 1 &&
        (!section.course || name === courseTitle || name === book.title)
    )
        return;
    return name;
}

export function contentsParts(book: StudyBook, courseTitle = book.title): ContentsPart[] {
    const parts: ContentsPart[] = [];
    let first = 1;
    for (const section of book.chapters) {
        if (!section.items.length) continue;
        const courseId = section.course?.id;
        let part = parts.at(-1);
        if (!part || part.courseId !== courseId) {
            part = { courseId, groups: [] };
            parts.push(part);
        }
        const previous = part.groups.at(-1);
        const name = contentsSectionName(book, section, courseTitle);
        if (!name && previous && previous.name === undefined) {
            previous.items.push(...section.items);
        } else {
            part.groups.push({
                name,
                first,
                items: [...section.items],
            });
        }
        first += section.items.length;
    }
    return parts;
}

function gameTags(item: StudyItem) {
    if (item.kind === 'own') return;
    const tags = /^(?:[ \t]*\[[^\r\n]*\][ \t]*(?:\r?\n|$))+/.exec(item.pgn.trimStart())?.[0];
    if (!tags) return;
    try {
        return new Header({ pgn: tags });
    } catch {
        return;
    }
}

function tag(header: Header | undefined, name: string) {
    const value = header?.getRawValue(name)?.trim();
    return value && !/^[?.\s-]+$/.test(value) ? value : undefined;
}

export function chapterDetail(
    item: StudyItem,
    formatRound: (round: string) => string,
    sameTitleItems: readonly StudyItem[] = [],
    fallbackLabel?: string,
): string | undefined {
    const header = gameTags(item);
    const event = tag(header, 'Event');
    const round = tag(header, 'Round');
    const detail = [event, round && formatRound(round)].filter(Boolean);
    const matches = sameTitleItems
        .filter((peer) => peer.key !== item.key)
        .map(gameTags)
        .filter((other) => tag(other, 'Event') === event && tag(other, 'Round') === round);
    if (matches.length) {
        const extra = ['ECO', 'Opening', 'Date', 'Site']
            .map((key) => {
                const value = tag(header, key);
                return value && matches.every((other) => tag(other, key) !== value)
                    ? value
                    : undefined;
            })
            .find(Boolean);
        detail.push(extra || fallbackLabel);
    } else if (!detail.length) {
        detail.push(tag(header, 'Site'), tag(header, 'Date'));
    }
    return detail.filter(Boolean).join(' · ') || fallbackLabel;
}

export function modeException(item: StudyItem, defaultMode?: string) {
    if (item.kind === 'own') return;
    // Older courses use the reader’s position-dependent default until an author sets a mode.
    const normal =
        ITEM_MODES.find((mode) => mode === defaultMode) ??
        resolvePlan(item.pgn.replace(/^\[StudyMode\s+"[^"]*"\][ \t]*\r?\n?/im, ''), {}).mode;
    return item.plan.mode !== normal ? item.plan.mode : undefined;
}
