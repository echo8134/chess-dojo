/**
 * Everything that knows how a course is stored: chapters, modules and PGN lists.
 *
 * The stored course is the document. There is no second model to keep in step with it.
 * `readCourse` projects it to the outline both UIs and the reader show, and `applyOp` returns a
 * changed copy. Fields this file does not name stay as loaded, so videos, sparring positions,
 * purchase options and whatever the admin form writes next pass through untouched.
 *
 * All functions here are pure. The clock, the network and the random ids live in the session.
 */
import {
    Chapter,
    Coach,
    countCourseMilestones,
    Course,
    CourseModule,
    CourseModuleType,
    CourseStatus,
    isNonblankCourseText,
} from '@/database/course';
import {
    defaultCourseAbout,
    invalidCourseAboutField,
    normalizeCourseAbout,
    type CourseAbout,
    type CourseAboutKey,
} from '@jackstenglein/chess-dojo-common/src/database/course';
import deepEqual from 'deep-equal';
import { placementChanged, possiblyMovedChapters } from './chapterPlacement';
import { familyOf } from './families';
import {
    ITEM_TAGS,
    itemTagPatch,
    milestoneTagPatch,
    PlanDefaults,
    readItemFacts,
    readTags,
    resolvePlan,
    TagPatch,
    takeBoardPgn,
    writeTags,
} from './itemPgn';
import {
    ApplyResult,
    COURSE_KINDS,
    CourseOutline,
    CourseRef,
    EditError,
    EditOp,
    ImportOptions,
    ImportPlanError,
    ImportPreview,
    ImportSection,
    ITEM_MODES,
    ItemId,
    ItemMode,
    ItemSettings,
    ItemView,
    MILESTONE_TEXT_LIMIT,
    MilestoneText,
    NewGame,
    OFFERED_MODES,
    Placement,
    RebaseReport,
    SectionId,
    Side,
    TooLarge,
} from './model';

declare const adopted: unique symbol;

/**
 * A stored course in which every item states its own id, title and, where it matters, side in
 * its PGN, and every chapter has a module with an id. Position carries no meaning in it. Only
 * `adopt` makes one, and `applyOp` takes nothing else, so no op can run while an item's identity
 * still depends on where it sits.
 */
export type AdoptedCourse = Course & { readonly [adopted]: true };

/**
 * The limit on `storedBytes`. DynamoDB refuses an item above 400 KB (409,600 bytes). The guard
 * stops 2 percent earlier because `storedBytes` is an estimate. The server stays the authority
 * and answers 413.
 */
export const COURSE_BYTE_LIMIT = 400_000;

/** The modules the admin form offers a PGN list for. */
const PGN_MODULE_TYPES: readonly string[] = [
    CourseModuleType.PgnViewer,
    CourseModuleType.ModelGames,
    CourseModuleType.Exercises,
];

/** The reader's key for an item. The format is today's, so existing marks and copies match. */
export function itemKey(ref: CourseRef, id: ItemId): string {
    return `course:${ref.type}/${ref.id}/${id}`;
}

/** One item where it is stored, with what the walk resolved for it. */
interface Located {
    chapter: number;
    module: number;
    /** Index in `module.pgns`. */
    index: number;
    pgn: string;
    id: ItemId;
    title: string;
    settings: ItemSettings;
    milestone?: MilestoneText;
    /**
     * The course's default mode, and the module's board orientation only while the item is not
     * self-describing. An adopted item gets no orientation, so its side cannot follow a module.
     */
    defaults: PlanDefaults;
    /**
     * True when the id is the item's own StudyKey. False when position or text decided id,
     * title and side, and adoption still has to write them.
     */
    selfDescribing: boolean;
}

/**
 * The one walk over a stored course. The reader's book, the outline and adoption all use it,
 * so they cannot disagree about an item's id or title.
 *
 * Ids. moduleKey is `module.id`, or `c{chapter}-m{module}` when the module has no id. A
 * module's items are its PGNs that are strings and not blank, in order. A chapter or module
 * that is null, and an entry of `pgns` that is not a string, hold no item.
 * 1. An item with a valid StudyKey that no earlier item claimed has that id, in every course.
 * 2. Any other item, in a course whose `itemsKeyed` is not true, has `{moduleKey}/{n}` with n
 *    its index among all the module's items. This is today's key, character for character.
 * 3. Any other item, in a course whose `itemsKeyed` is true, has `{moduleKey}/x{fnv1a(pgn)}`.
 *    Adoption stamped every item, so such an item was typed into the admin form later, or is a
 *    pasted duplicate of a StudyKey. Position never decides this id, so it cannot take over the
 *    marks of an item that sat there before.
 * 4. A rule 2 or rule 3 id that is already taken gets `~2`, `~3` and so on.
 * Rule 1 ids are collected for the whole course before rules 2 to 4 run.
 *
 * Accepted: two modules with the same id in one course make the section ids positional
 * (`dup`, `dup~2`), so a section op on them can land on another chapter after a section move.
 *
 * Titles. StudyTitle. An item that is not self-describing falls back on today's rule:
 * `module.name || chapter.name`, with the item's number appended when the module has more than
 * one item. A self-describing item without StudyTitle has an empty title. That is an item whose
 * title was empty when it was adopted, and its position must not give it one later.
 */
function walk(course: Course): Located[] {
    const defaultMode = parseMode(course.defaultMode);
    const keyed = course.itemsKeyed === true;
    const found = (course.chapters ?? []).flatMap((chapter, c) =>
        (chapter?.modules ?? []).flatMap((module, m) => {
            if (!module) return [];
            const entries = (module.pgns ?? []).flatMap((pgn, index) =>
                isNonblankCourseText(pgn) ? [{ pgn, index, facts: readItemFacts(pgn) }] : [],
            );
            const base = module.name || chapter.name;
            const orientation: Side = module.boardOrientation === 'black' ? 'black' : 'white';
            return entries.map((entry, n) => ({
                ...entry,
                chapter: c,
                module: m,
                n,
                moduleKey: module.id || `c${c}-m${m}`,
                orientation,
                positionalTitle: entries.length > 1 ? `${base} ${n + 1}` : base,
            }));
        }),
    );

    const taken = new Set<string>();
    const owners = found.map(({ facts }) => {
        if (facts.id === undefined || taken.has(facts.id)) return false;
        taken.add(facts.id);
        return true;
    });
    return found.map((entry, i): Located => {
        let id = entry.facts.id;
        const selfDescribing = owners[i];
        if (!selfDescribing || id === undefined) {
            const wanted = keyed
                ? `${entry.moduleKey}/x${fnv1a(entry.pgn)}`
                : `${entry.moduleKey}/${entry.n}`;
            let candidate = wanted;
            for (let k = 2; taken.has(candidate); k++) candidate = `${wanted}~${k}`;
            taken.add(candidate);
            id = candidate as ItemId;
        }
        return {
            chapter: entry.chapter,
            module: entry.module,
            index: entry.index,
            pgn: entry.pgn,
            id,
            title: entry.facts.title ?? (selfDescribing ? '' : entry.positionalTitle),
            settings: { mode: entry.facts.mode, side: entry.facts.side },
            milestone: entry.facts.milestone,
            defaults: selfDescribing
                ? { mode: defaultMode }
                : { mode: defaultMode, orientation: entry.orientation },
            selfDescribing,
        };
    });
}

/**
 * Writes every positional fact into the course, once, so reorder, move, insert and delete can
 * never change it afterwards.
 *
 * For each item the walk marked as not self-describing it sets, with `writeTags`:
 * - StudyKey to the id the walk resolved. For an item from before the editor that is its
 *   positional key, so its done marks and working copies still match.
 * - StudyTitle to the title the walk resolved.
 * - StudySide to what `freezeLegacySide` returns, when it returns a side.
 * It sets `itemsKeyed`, so an untagged PGN typed in later gets an id from its text.
 * It drops blank PGN strings, which were never items, except in an EXERCISES module: the old
 * course viewer stores exercise progress by index in `pgns`, so no entry there moves. Entries
 * that are null or not strings stay where they are. A chapter without any module id gets one on
 * its first module, or on an empty PGN module added when it has none, so its section id is
 * stored.
 * A Dojo course without a status gets PUBLISHED, which is how the server and the admin form
 * read it. The server stores a write without a status as a draft.
 *
 * Adopting an adopted course returns an equal course. The editor adopts in memory when it
 * opens a course and after it takes the server's version. The tags reach the server with the
 * first real edit. Opening a course and leaving writes nothing.
 */
export function adopt(course: Course): AdoptedCourse {
    const next = structuredClone(course);
    if (next.about) next.about = normalizeCourseAbout(next.about);
    next.itemsKeyed = true;
    if (!next.status && familyOf(next.type) === 'dojo') next.status = CourseStatus.Published;
    for (const item of walk(course)) {
        if (item.selfDescribing) continue;
        const pgns = next.chapters?.[item.chapter]?.modules[item.module]?.pgns;
        if (pgns) pgns[item.index] = adoptedPgn(item);
    }

    const chapters = (next.chapters ?? []).flatMap((chapter) => (chapter ? [chapter] : []));
    const moduleIds = new Set(
        chapters.flatMap((chapter) => (chapter.modules ?? []).flatMap((m) => m?.id || [])),
    );
    let unnamed = 0;
    for (const chapter of chapters) {
        for (const held of chapter.modules ?? []) {
            if (held?.type !== CourseModuleType.Exercises && held?.pgns?.some(isBlank)) {
                held.pgns = held.pgns.filter((pgn) => !isBlank(pgn));
            }
        }
        if ((chapter.modules ?? []).some((m) => m?.id)) continue;
        // From the chapter's place among chapters without a module id and its name, not its
        // content, so the section id survives a PGN changed in another version of the course,
        // as a rebase adopts it.
        const wanted = `c${unnamed++}-${fnv1a(chapter.name ?? '')}`;
        let stamp = wanted;
        for (let k = 2; moduleIds.has(stamp); k++) stamp = `${wanted}~${k}`;
        moduleIds.add(stamp);
        const first = chapter.modules?.find((m) => m);
        if (first) first.id = stamp;
        else chapter.modules = [...(chapter.modules ?? []), pgnModule(stamp, '')];
    }
    return next as AdoptedCourse;
}

function adoptedPgn(item: Located): string {
    if (item.selfDescribing) return item.pgn;
    const patch = itemTagPatch({ id: item.id, title: item.title });
    if (item.settings.side === 'auto') {
        const side = freezeLegacySide(
            resolvePlan(item.pgn, item.defaults).mode,
            item.defaults.orientation,
            sideToMove(item.pgn),
        );
        Object.assign(patch, itemTagPatch(side ? { side } : {}));
    }
    return writeTags(item.pgn, patch);
}

/** A PGN string that holds nothing. Null and other non-strings are not blank: they stay. */
function isBlank(pgn: unknown): boolean {
    return typeof pgn === 'string' && pgn.trim() === '';
}

/**
 * The side adoption has to write so that an item shows as it does today wherever it is moved
 * afterwards. Today the board orientation of a read item is its module's `boardOrientation`,
 * white when unset. After adoption `resolvePlan` no longer sees the module, and a read item
 * without StudySide follows the side to move at the start.
 *
 *   read/book the module's orientation, when it differs from the side to move at the start.
 *   solve     nothing. The student plays the side to move, today and afterwards.
 *   lesson    nothing. The student plays the side to move, today and afterwards.
 *   memorize  nothing. `resolvePlan` answers white for the mode itself, as today's board does.
 *
 * @param legacyMode The mode today's reader gives the item, the course's default mode included.
 */
function freezeLegacySide(
    legacyMode: ItemMode,
    moduleOrientation: Side | undefined,
    sideToMove: Side,
): Side | undefined {
    const orientation = moduleOrientation ?? 'white';
    return (legacyMode === 'read' || legacyMode === 'book') && orientation !== sideToMove
        ? orientation
        : undefined;
}

function sideToMove(pgn: string): Side {
    return readTags(pgn).get('FEN')?.split(' ')[1] === 'b' ? 'black' : 'white';
}

function sectionMilestone(chapter: Chapter): MilestoneText | undefined {
    if (!chapter.milestoneDescription && !chapter.milestoneTasks) return undefined;
    return { description: chapter.milestoneDescription ?? '', tasks: chapter.milestoneTasks ?? '' };
}

function milestoneMode(course: Course) {
    return course.milestoneMode === 'section' || course.milestoneMode === 'chapter'
        ? course.milestoneMode
        : undefined;
}

function parseMode(value: unknown): ItemMode | undefined {
    return ITEM_MODES.find((mode) => mode === value);
}

/**
 * The outline of any stored course, adopted or not. `courseBook` in book.ts becomes a map over
 * this result, so the reader and the editor show the same ids, titles and plans.
 *
 * Settings come from existing fields: name, allowExport, and audience from `status` (DRAFT is
 * `editors`, anything else is `members`, as `isCoursePublished` reads it). `defaultMode` and
 * `kind` are parsed here, and an unknown value reads as absent.
 */
export function readCourse(stored: Course): CourseOutline {
    const ref = { type: stored.type, id: stored.id };
    const offeredModes = stored.offeredModes;
    const located = walk(stored);
    const ids = sectionIds(stored);
    const view = (item: Located): ItemView => ({
        id: item.id,
        key: itemKey(ref, item.id),
        milestone: item.milestone,
        title: item.title,
        settings: item.settings,
        plan: resolvePlan(item.pgn, item.defaults),
        pgn: item.pgn,
    });
    return {
        ref,
        family: familyOf(stored.type),
        owner: stored.owner,
        coverUrl: stored.coverUrl,
        settings: {
            about: normalizeCourseAbout(stored.about),
            name: stored.name,
            kind: COURSE_KINDS.find((kind) => kind === stored.kind),
            defaultMode: parseMode(stored.defaultMode),
            offeredModes: Array.isArray(offeredModes)
                ? OFFERED_MODES.filter((mode) => offeredModes.includes(mode))
                : undefined,
            milestoneMode: milestoneMode(stored),
            audience: stored.status === CourseStatus.Draft ? 'editors' : 'members',
            allowExport: stored.allowExport ?? false,
        },
        sections: (stored.chapters ?? []).flatMap((chapter, c) =>
            chapter
                ? [
                      {
                          id: ids[c],
                          name: chapter.name,
                          items: located.filter((item) => item.chapter === c).map(view),
                          locked: isLocked(chapter),
                          milestone: sectionMilestone(chapter),
                      },
                  ]
                : [],
        ),
        size: { bytes: storedBytes(stored), limit: COURSE_BYTE_LIMIT },
    };
}

/**
 * Whether deleting the chapter would delete content the editor does not show: a module without
 * PGNs that holds videos, positions or text, or an exercises module.
 */
function isLocked(chapter: Chapter): boolean {
    return (
        holdsExercises(chapter) ||
        (chapter.modules ?? []).some(
            (module) =>
                !!module &&
                !(module.pgns ?? []).some(isNonblankCourseText) &&
                ((module.videoUrls ?? []).some(isNonblankCourseText) ||
                    (module.positions?.length ?? 0) > 0 ||
                    !!module.description?.trim() ||
                    !!module.postscript?.trim()),
        )
    );
}

/**
 * The old course viewer stores exercise progress by the index in `pgns` of an EXERCISES module,
 * so no op may add, move or delete an item in such a chapter.
 */
function holdsExercises(chapter: Chapter): boolean {
    return (chapter.modules ?? []).some((module) => module?.type === CourseModuleType.Exercises);
}

/**
 * The section id of every chapter: the id of its first module that has one, or `c{index}` when
 * none has. Only a course that was never adopted has the second kind. A repeated id gets `~2`.
 */
function sectionIds(course: Course): SectionId[] {
    const taken = new Set<string>();
    return (course.chapters ?? []).map((chapter, c) => {
        const wanted = (chapter?.modules ?? []).find((m) => m?.id)?.id ?? `c${c}`;
        let id = wanted;
        for (let k = 2; taken.has(id); k++) id = `${wanted}~${k}`;
        taken.add(id);
        return id as SectionId;
    });
}

type MoveItems = Extract<EditOp, { type: 'moveItems' }> & { moduleId: string };

/**
 * An edit with its storage IDs assigned. Every id the op creates is already chosen, so applying the op
 * to a newer version of the course gives the same result. `boardEdit` is the open item's PGN
 * as the board rendered it. No UI can construct it. Only the session's board binding does.
 */
export type LoggedOp =
    | Exclude<EditOp, { type: 'addSection' | 'addItems' | 'moveItems' | 'deleteSection' }>
    | (Extract<EditOp, { type: 'addSection' }> & { moduleId: string })
    | (Extract<EditOp, { type: 'addItems' }> & { ids: ItemId[]; moduleId: string })
    | MoveItems
    | (Extract<EditOp, { type: 'deleteSection' }> & { expected: Chapter | undefined })
    | { type: 'boardEdit'; item: ItemId; pgn: string };

// The targets resolve independently, but one placement moves them together between modules.
export type PendingOp =
    | Exclude<LoggedOp, { type: 'deleteItems' }>
    | { type: 'deleteItem'; item: ItemId; expected: string }
    | { type: 'moveGroup'; moves: MoveItems[] };

/**
 * Chooses the ids an op needs. A new item id is ten characters of a-z and 0-9. It never holds
 * a `/`, so it cannot equal a positional key. `moduleId` is the mint's module id as it is, and
 * becomes the new section's id for `addSection`. For `addItems` and `moveItems` it is used only
 * when the target section has no module that takes PGNs yet.
 *
 * A section delete keeps the whole chapter from the immutable draft the author saw.
 */
export function sealOp(
    op: EditOp,
    mint: { itemId(): ItemId; moduleId(): string },
    course: Course,
): LoggedOp {
    switch (op.type) {
        case 'addSection':
        case 'moveItems':
            return { ...op, moduleId: mint.moduleId() };
        case 'addItems':
            return { ...op, ids: op.games.map(() => mint.itemId()), moduleId: mint.moduleId() };
        case 'deleteSection':
            return { ...op, expected: chapterAt(course, op.section) };
        default:
            return op;
    }
}

function chapterAt(course: Course, section: SectionId): Chapter | undefined {
    return course.chapters?.[sectionIds(course).indexOf(section)];
}

function sameChapter(a: Chapter | undefined, b: Chapter | undefined): boolean {
    return deepEqual(a, b, { strict: true });
}

type Skipped = RebaseReport['skipped'][number];
interface Replay {
    course: AdoptedCourse;
    kept: PendingOp[];
    skipped: Skipped[];
}

/** A section delete needs the exact chapter the author saw. */
function replayOne(course: AdoptedCourse, op: LoggedOp, shown: LoggedOp): Replay {
    const listed = listedOp(shown);
    const skipped = (error: Skipped['error']) => ({
        course,
        kept: [],
        skipped: [{ op: listed, error }],
    });
    if (op.type === 'deleteSection') {
        const chapter = chapterAt(course, op.section);
        if (!chapter) return skipped({ kind: 'missingSection', section: op.section });
        if (!sameChapter(chapter, op.expected))
            return skipped({ kind: 'sectionChanged', section: op.section });
    }
    const result = applyOp(course, op);
    if (!result.ok) return skipped(result.error);
    return { course: result.course, kept: result.effects, skipped: [] };
}

type Identify = (id: ItemId, current: Map<ItemId, Located>) => ItemId | undefined;
type ChangedDelete = (id: ItemId, target: Located, expected: string) => Located | undefined;
type FieldOverwrite = NonNullable<RebaseReport['overwrittenFields']>[number];

function overwrittenTags(mine: Located, latest: Located, merged: Located): FieldOverwrite[] {
    if (mine.pgn === latest.pgn || latest.pgn === merged.pgn) return [];
    // The first editor stamps a legacy game's inferred title and side into its PGN.
    const original = readItemFacts(latest.selfDescribing ? adoptedPgn(mine) : mine.pgn);
    const stored = readItemFacts(latest.pgn);
    const saved = latest.selfDescribing ? stored : readItemFacts(adoptedPgn(latest));
    const result = readItemFacts(merged.pgn);
    return (['title', 'mode', 'side'] as const)
        .filter((field) => original[field] !== stored[field] && saved[field] !== result[field])
        .map((field) => ({ item: latest.id, field, title: latest.title }));
}

/** Resolves each target against this version and keeps only effects that actually applied. */
export function replayOp(
    course: AdoptedCourse,
    op: PendingOp,
    identify: Identify = (id) => id,
    changedDelete?: ChangedDelete,
): Replay {
    const current = new Map(walk(course).map((item) => [item.id, item]));
    const skipped: Skipped[] = [];
    function resolve<T extends LoggedOp>(entry: T): T | undefined {
        const ids = new Map<ItemId, ItemId>();
        for (const id of namedItems(entry)) {
            const matched = identify(id, current);
            if (matched === undefined) {
                skipped.push({
                    op: listedOp(entry),
                    error: { kind: 'unidentifiedItem', item: id },
                });
                return undefined;
            }
            if (matched !== id) ids.set(id, matched);
        }
        return ids.size ? renameItems(entry, ids) : entry;
    }
    if (op.type === 'deleteItem') {
        const shown = { type: 'deleteItems', items: [op.item] } satisfies EditOp;
        const resolved = resolve(shown);
        if (!resolved) return { course, kept: [], skipped };
        const target = current.get(resolved.items[0]);
        if (!target) return { course, kept: [], skipped };
        const changed = changedDelete?.(op.item, target, op.expected);
        if (changed) {
            skipped.push({
                op: shown,
                error: { kind: 'itemChanged', item: target.id, title: changed.title },
            });
            return { course, kept: [], skipped };
        }
        return replayOne(course, resolved, shown);
    }
    if (op.type !== 'moveGroup') {
        const resolved = resolve(op);
        return resolved ? replayOne(course, resolved, op) : { course, kept: [], skipped };
    }
    const moves: MoveItems[] = [];
    const chapters = course.chapters ?? [];
    const sections = sectionIds(course);
    for (const move of op.moves) {
        const resolved = resolve(move);
        if (!resolved) continue;
        const target = current.get(resolved.items[0]);
        if (!target) {
            skipped.push({
                op: listedOp(move),
                error: { kind: 'missingItem', item: move.items[0] },
            });
        } else if (holdsExercises(chapters[target.chapter])) {
            skipped.push({
                op: listedOp(move),
                error: { kind: 'sectionLocked', section: sections[target.chapter] },
            });
        } else {
            moves.push(resolved);
        }
    }
    if (!moves.length) return { course, kept: [], skipped };
    const result = applyOp(course, { ...moves[0], items: moves.map((move) => move.items[0]) });
    if (!result.ok) {
        for (const move of moves) skipped.push({ op: listedOp(move), error: result.error });
        return { course, kept: [], skipped };
    }
    return { course: result.course, kept: result.effects, skipped };
}

/** The op as a report shows it: without the board's PGN or a delete's seal. */
function listedOp(op: LoggedOp): Skipped['op'] {
    switch (op.type) {
        case 'boardEdit':
            return { type: op.type, item: op.item };
        case 'deleteSection':
            return { type: op.type, section: op.section };
        default:
            return op;
    }
}

type Created = Extract<ApplyResult, { ok: true }>['created'];
type Edit = { ok: true; created: Created; effects: PendingOp[] } | { ok: false; error: EditError };

function applied(op: PendingOp, created: Created = { items: [] }): Edit {
    return { ok: true, created, effects: [op] };
}

/**
 * Applies one op and returns the changed course. The input is never mutated.
 *
 * Where an item goes in storage. The outline is flat per section, storage is modules of PGNs.
 * - With `before`, the item goes into that item's module, at its index.
 * - Without it, the item goes after the section's last item, in that item's module.
 * - A section without items takes it in its first PGN_VIEWER, MODEL_GAMES or EXERCISES module.
 *   Without such a module the op adds a PGN_VIEWER module with the sealed `moduleId`.
 * A `before` that is gone, or in another section, is missing. `addItems` then adds at the end.
 * `moveItems` leaves a named item that is already in the section where it is, and adds the
 * others at the end, so replaying a move whose anchor the other editor deleted moves nothing
 * that is already in place. Modules are never removed. A module emptied of PGNs stays, so the
 * admin form still finds it and the section keeps its id.
 *
 * A section that holds an EXERCISES module refuses addItems, moveItems into or out of it and
 * deleteItems with `sectionLocked`, because the old course viewer stores exercise progress by
 * index. renameItem and setItemSettings keep the index and stay allowed.
 *
 * Per op:
 * - setCourseSettings writes name, allowExport, status, defaultMode, offeredModes and kind. A key present
 *   with `undefined` removes defaultMode, offeredModes or kind.
 * - addSection adds a chapter with one empty PGN_VIEWER module whose id is `moduleId`.
 * - deleteSection removes the chapter with its items. A locked section is an error.
 * - addItems writes StudyKey, StudyTitle and the settings into each game with `writeTags`.
 *   A game's own settings win over `defaults`. A game without a title gets `untitled` and its
 *   number in the section.
 * - moveItems removes the items and inserts them at the placement in their reading order.
 *   When `before` is one of the moved items, the next item that stays takes its place.
 * - renameItem and setItemSettings apply `itemTagPatch` with `writeTags`.
 * - boardEdit replaces the item's PGN with `takeBoardPgn(stored, op.pgn)`: the board's moves and
 *   comments under the item tags the draft already holds. The board never decides a tag.
 *
 * Missing targets. An op that names several items ignores the ids that no longer exist. An op
 * whose every item is gone, or whose section is gone, is a `missingItem` or `missingSection`
 * error. Deleting what is already gone succeeds, for items and sections alike.
 *
 * Every op is safe to repeat: setters and deletes converge, a move to the same placement moves
 * nothing, and `addItems` or `addSection` with ids that already exist changes nothing.
 */
export function applyOp(
    course: AdoptedCourse,
    op: LoggedOp,
):
    | { ok: true; course: AdoptedCourse; created: Created; effects: PendingOp[] }
    | { ok: false; error: EditError } {
    const draft = structuredClone(course) as Course;
    const result = edit(draft, op);
    return result.ok ? { ...result, course: draft as AdoptedCourse } : result;
}

function aboutFields(course: Course) {
    return normalizeCourseAbout(course.about) ?? defaultCourseAbout();
}

/** Applies `op` to `draft` in place. */
function edit(draft: Course, op: LoggedOp): Edit {
    const tooLong = (text?: Partial<MilestoneText>) =>
        (text?.description?.length ?? 0) > MILESTONE_TEXT_LIMIT ||
        (text?.tasks?.length ?? 0) > MILESTONE_TEXT_LIMIT;
    if (
        ('milestone' in op && tooLong(op.milestone)) ||
        (op.type === 'addItems' && op.games.some((game) => tooLong(game.milestone)))
    ) {
        return {
            ok: false,
            error: {
                kind: 'invalid',
                message: `Milestone text can have at most ${MILESTONE_TEXT_LIMIT} characters per field.`,
            },
        };
    }
    const chapters = draft.chapters ?? [];
    const ids = sectionIds(draft);
    const chapterOf = (section: SectionId): Chapter | undefined =>
        chapters[ids.indexOf(section)] ?? undefined;
    const located = new Map(walk(draft).map((item) => [item.id as string, item]));
    const present = (items: ItemId[]) =>
        [...new Set(items)].flatMap((item) => located.get(item) ?? []);
    const pgnsAt = (item: Located) => chapters[item.chapter].modules[item.module].pgns ?? [];
    const lockedBy = (held: Located[]): Edit | undefined => {
        const c = held.find((item) => holdsExercises(chapters[item.chapter]))?.chapter;
        return c === undefined ? undefined : sectionLocked(ids[c]);
    };

    switch (op.type) {
        case 'setCourseSettings': {
            const { settings } = op;
            if (settings.name !== undefined) draft.name = settings.name;
            if (settings.allowExport !== undefined) draft.allowExport = settings.allowExport;
            if (settings.audience === 'editors') draft.status = CourseStatus.Draft;
            if (settings.audience === 'members' && draft.status === CourseStatus.Draft) {
                draft.status = CourseStatus.Published;
            }
            if ('milestoneMode' in settings) {
                if (settings.milestoneMode && settings.milestoneMode !== 'off')
                    draft.milestoneMode = settings.milestoneMode;
                else delete draft.milestoneMode;
            }
            if ('defaultMode' in settings) {
                if (settings.defaultMode) draft.defaultMode = settings.defaultMode;
                else delete draft.defaultMode;
            }
            if ('offeredModes' in settings) {
                if (settings.offeredModes) draft.offeredModes = [...settings.offeredModes];
                else delete draft.offeredModes;
            }
            if ('kind' in settings) {
                if (settings.kind) draft.kind = settings.kind;
                else delete draft.kind;
            }
            return applied(op);
        }
        case 'setCourseAboutField':
        case 'setCourseAboutOrder': {
            const fields = aboutFields(draft);
            const next =
                op.type === 'setCourseAboutField'
                    ? fields.map((field) => (field.key === op.field.key ? op.field : field))
                    : op.keys.flatMap((key) => fields.find((field) => field.key === key) ?? []);
            const invalid =
                next.length !== fields.length ? 'fields' : invalidCourseAboutField(next);
            if (invalid) {
                return {
                    ok: false,
                    error: { kind: 'invalid', message: `Invalid course guide field: ${invalid}` },
                };
            }
            // An empty array clears the guide on PUT. An omitted guide preserves it.
            draft.about = normalizeCourseAbout(next) ?? [];
            return applied(op);
        }
        case 'addSection': {
            const section = op.moduleId as SectionId;
            if (!chapters.some((chapter) => chapter.modules?.some((m) => m.id === op.moduleId))) {
                const before = op.before ? chapterOf(op.before) : undefined;
                const at = before ? chapters.indexOf(before) : chapters.length;
                chapters.splice(at, 0, { name: op.name, modules: [pgnModule(op.moduleId, '')] });
                draft.chapters = chapters;
            }
            return applied(op, { section, items: [] });
        }
        case 'setSectionMilestone': {
            const chapter = chapterOf(op.section);
            if (!chapter) return missingSection(op.section);
            if (op.milestone.description !== undefined)
                chapter.milestoneDescription = op.milestone.description;
            if (op.milestone.tasks !== undefined) chapter.milestoneTasks = op.milestone.tasks;
            return applied(op);
        }
        case 'renameSection': {
            const chapter = chapterOf(op.section);
            if (!chapter) return missingSection(op.section);
            chapter.name = op.name;
            return applied(op);
        }
        case 'moveSection': {
            const chapter = chapterOf(op.section);
            if (!chapter) return missingSection(op.section);
            const before = op.before ? chapterOf(op.before) : undefined;
            if (before === chapter) return applied(op);
            chapters.splice(chapters.indexOf(chapter), 1);
            chapters.splice(before ? chapters.indexOf(before) : chapters.length, 0, chapter);
            return applied(op);
        }
        case 'deleteSection': {
            const chapter = chapterOf(op.section);
            if (!chapter) return applied(op);
            if (isLocked(chapter)) return sectionLocked(op.section);
            chapters.splice(chapters.indexOf(chapter), 1);
            return applied(op);
        }
        case 'addItems': {
            if (op.ids.length !== op.games.length) {
                return {
                    ok: false,
                    error: { kind: 'invalid', message: 'Every game needs one id.' },
                };
            }
            const created = { items: op.ids };
            const fresh = op.games.flatMap((game, i) =>
                located.has(op.ids[i]) ? [] : [{ game, id: op.ids[i] }],
            );
            if (fresh.length === 0) return applied(op, created);
            const c = ids.indexOf(op.to.section);
            if (!chapters[c]) return missingSection(op.to.section);
            if (holdsExercises(chapters[c])) return sectionLocked(op.to.section);
            const inSection = [...located.values()].filter((item) => item.chapter === c);
            const anchor = inSection.find((item) => item.id === op.to.before);
            const first = anchor ? inSection.indexOf(anchor) : inSection.length;
            const pgns = fresh.map(({ game, id }, i) =>
                importedPgn(game, id, game.title || `${op.untitled} ${first + i + 1}`, op.defaults),
            );
            insert(draft, c, op.to.before, pgns, op.moduleId);
            return applied(op, created);
        }
        case 'moveItems': {
            const moving = present(op.items);
            if (moving.length === 0) return missingItems(op.items);
            const c = ids.indexOf(op.to.section);
            if (!chapters[c]) return missingSection(op.to.section);
            if (holdsExercises(chapters[c])) return sectionLocked(op.to.section);
            const refused = lockedBy(moving);
            if (refused) return refused;
            const moved = new Set<string>(moving.map((item) => item.id));
            const order = [...located.values()];
            const inSection = order.filter((item) => item.chapter === c);
            const from = inSection.findIndex((item) => item.id === op.to.before);
            let before = op.to.before;
            let carried = order.filter((item) => moved.has(item.id));
            if (before !== undefined && from < 0) {
                before = undefined;
                carried = carried.filter((item) => item.chapter !== c);
            } else if (before && moved.has(before)) {
                before = inSection.slice(from + 1).find((item) => !moved.has(item.id))?.id;
            }
            if (carried.length === 0) return { ok: true, created: { items: [] }, effects: [] };
            remove(draft, carried);
            insert(
                draft,
                c,
                before,
                carried.map((item) => item.pgn),
                op.moduleId,
            );
            return {
                ok: true,
                created: { items: [] },
                effects: [
                    {
                        type: 'moveGroup',
                        moves: carried.map(({ id }) => ({
                            ...op,
                            items: [id],
                            to: {
                                section: op.to.section,
                                before: from < 0 ? op.to.before : before,
                            },
                        })),
                    },
                ],
            };
        }
        case 'deleteItems': {
            const gone = present(op.items);
            const refused = lockedBy(gone);
            if (refused) return refused;
            remove(draft, gone);
            return {
                ok: true,
                created: { items: [] },
                effects: gone.map(({ id, pgn }) => ({
                    type: 'deleteItem',
                    item: id,
                    expected: pgn,
                })),
            };
        }
        case 'setItemMilestone': {
            const item = located.get(op.item);
            if (!item) return missingItems([op.item]);
            pgnsAt(item)[item.index] = writeTags(item.pgn, milestoneTagPatch(op.milestone));
            return applied(op);
        }
        case 'renameItem': {
            const item = located.get(op.item);
            if (!item) return missingItems([op.item]);
            pgnsAt(item)[item.index] = writeTags(item.pgn, itemTagPatch({ title: op.title }));
            return applied(op);
        }
        case 'setItemSettings': {
            const targets = present(op.items);
            if (targets.length === 0) return missingItems(op.items);
            for (const item of targets) {
                pgnsAt(item)[item.index] = writeTags(item.pgn, itemTagPatch(op.settings));
            }
            return {
                ok: true,
                created: { items: [] },
                effects: targets.map(({ id }) => ({ ...op, items: [id] })),
            };
        }
        case 'boardEdit': {
            const item = located.get(op.item);
            if (!item) return missingItems([op.item]);
            pgnsAt(item)[item.index] = takeBoardPgn(item.pgn, op.pgn);
            return applied(op);
        }
        default: {
            const unknown: never = op;
            throw new Error(`Unknown op ${JSON.stringify(unknown)}`);
        }
    }
}

function missingSection(section: SectionId): Edit {
    return { ok: false, error: { kind: 'missingSection', section } };
}

function sectionLocked(section: SectionId): Edit {
    return { ok: false, error: { kind: 'sectionLocked', section } };
}

function missingItems(items: ItemId[]): Edit {
    return items.length
        ? { ok: false, error: { kind: 'missingItem', item: items[0] } }
        : { ok: false, error: { kind: 'invalid', message: 'The op names no item.' } };
}

/** Removes the PGNs of the given items from their modules. */
function remove(draft: Course, items: Located[]) {
    const byModule = new Map<CourseModule, Set<number>>();
    for (const item of items) {
        const holder = draft.chapters?.[item.chapter].modules[item.module];
        if (!holder) continue;
        const indexes = byModule.get(holder) ?? new Set<number>();
        byModule.set(holder, indexes.add(item.index));
    }
    for (const [holder, indexes] of byModule) {
        holder.pgns = (holder.pgns ?? []).filter((_, index) => !indexes.has(index));
    }
}

/** Inserts PGNs into chapter `c` by the placement rules on `applyOp`. */
function insert(
    draft: Course,
    c: number,
    before: ItemId | undefined,
    pgns: string[],
    moduleId: string,
) {
    const chapter = (draft.chapters ?? [])[c];
    const inSection = walk(draft).filter((item) => item.chapter === c);
    const anchor = inSection.find((item) => item.id === before);
    const last = inSection.at(-1);
    if (anchor) {
        chapter.modules[anchor.module].pgns?.splice(anchor.index, 0, ...pgns);
        return;
    }
    if (last) {
        chapter.modules[last.module].pgns?.splice(last.index + 1, 0, ...pgns);
        return;
    }
    chapter.modules ??= [];
    let target = chapter.modules.find((m) => m && PGN_MODULE_TYPES.includes(m.type));
    if (!target) {
        target = pgnModule(moduleId, '');
        chapter.modules.push(target);
    }
    target.pgns = [...(target.pgns ?? []), ...pgns];
}

/**
 * Replays my unsaved ops on the version another editor saved. No op is ever applied to another
 * item than the one I saw.
 *
 * Every item an op names, as a target or as `before`, is found in `theirs` first:
 * - An item `base` keyed with its own StudyKey is the item of `theirs` that owns that StudyKey.
 *   When none does, the item is gone.
 * - An item whose id `base` gave from its position or its text is found by its PGN without the
 *   item tags. Candidates are the items of `theirs` with that text that own no StudyKey, or own
 *   the same id because an adoption stamped it there. With exactly one candidate, and no other
 *   item of that text in `base`, the op is rewritten to the candidate's id. Otherwise the op is
 *   skipped as `unidentifiedItem`. A key another editor stamped after the admin form moved the
 *   items does not count when the text differs, because it can name another item.
 * - An item one of my earlier ops added keeps its id.
 * An id that names no item is left to `applyOp`, which reports a missing target, unless the
 * adopted `theirs` gives that id to another item, which is `unidentifiedItem`.
 *
 * Then:
 * - An op whose target is gone is skipped and listed, except a delete of an already gone game.
 * - A delete keeps a game whose stored PGN changed, even if an earlier local edit masks the change.
 * - A `boardEdit` for an item whose PGN, outside its item tags, differs between `base` and
 *   `theirs` is applied and the item is listed as overwritten. A rename or settings change by
 *   the other editor is not a conflict, because the board edit keeps the item tags it lands on.
 *   The caller decides whether that result may be saved.
 * - A title, mode, side or placement changed on the server is listed if the replayed course
 *   would replace that change. Tag patches land on their movetext, so a new comment survives.
 *
 * `kept` holds the ops as applied, with the ids of `theirs`, so they replay on it again.
 *
 * @param base The server's version my ops were made on.
 * @param theirs The server's current version. It arrives in the body of the 409, so a rebase
 *     costs no second request.
 */
export function rebase(
    base: Course,
    theirs: Course,
    pending: PendingOp[],
): { course: AdoptedCourse; kept: PendingOp[]; report: RebaseReport } {
    const untagged: TagPatch = {};
    for (const tag of Object.values(ITEM_TAGS)) untagged[tag] = null;
    const body = (item: Located) => writeTags(item.pgn, untagged);
    const before = walk(base);
    const seen = new Map(before.map((item) => [item.id as string, item]));
    const found = walk(theirs);
    const theirItems = new Map(found.map((item) => [item.id, item]));
    const theirText = new Map(found.map((item) => [item.id as string, body(item)]));
    const legacy = new Map<string, { count: number; matches: Located[] }>();
    for (const item of before) {
        if (item.selfDescribing) continue;
        const text = body(item);
        const group = legacy.get(text);
        if (group) group.count++;
        else legacy.set(text, { count: 1, matches: [] });
    }
    for (const item of found) {
        const text = theirText.get(item.id);
        if (text !== undefined) legacy.get(text)?.matches.push(item);
    }
    const added = new Set<string>();

    const changedDelete: ChangedDelete = (id, target, expected) => {
        const mine = seen.get(id);
        const latest = theirItems.get(target.id);
        if (!latest) return undefined;
        // A lost save response can leave a local addition on the server and absent from base.
        if (!mine) return target.pgn === expected ? undefined : latest;
        // Compare the stored versions before a local edit or adoption can hide a difference.
        return mine.pgn === latest.pgn || adoptedPgn(mine) === latest.pgn ? undefined : latest;
    };

    /** The id in adopted `theirs` of the item `itemId` named in `base`, or undefined. */
    const identify = (itemId: ItemId, current: Map<ItemId, Located>): ItemId | undefined => {
        if (added.has(itemId)) return itemId;
        const mine = seen.get(itemId);
        if (!mine || (mine.selfDescribing && !theirItems.get(itemId)?.selfDescribing)) {
            return current.has(itemId) ? undefined : itemId;
        }
        if (mine.selfDescribing) return itemId;
        const group = legacy.get(body(mine));
        if (group?.count !== 1) return undefined;
        const matches = group.matches.filter((item) => !item.selfDescribing || item.id === itemId);
        return matches.length === 1 ? matches[0].id : undefined;
    };

    let course = adopt(theirs);
    const theirSections = sectionIds(course);
    const baseSections = pending.some((op) => op.type === 'deleteSection')
        ? sectionIds(adopt(base))
        : [];
    const kept: PendingOp[] = [];
    const report: RebaseReport = { skipped: [], overwritten: [] };
    const edited = new Set<ItemId>();
    const moved = new Set<ItemId>();
    const milestoneItems = new Set<ItemId>();
    const milestoneSections = new Set<SectionId>();
    const aboutEdits = new Set<CourseAboutKey | 'order'>();
    let modeEdited = false;
    for (const op of pending) {
        if (op.type === 'deleteSection') {
            // Adoption can drop a blank PGN slot or stamp a missing key in two different
            // stored chapters. Compare the originals before replaying against the local draft.
            const original = base.chapters?.[baseSections.indexOf(op.section)];
            const latest = theirs.chapters?.[theirSections.indexOf(op.section)];
            if (latest && !sameChapter(original, latest)) {
                report.skipped.push({
                    op: listedOp(op),
                    error: { kind: 'sectionChanged', section: op.section },
                });
                continue;
            }
        }
        const result = replayOp(course, op, identify, changedDelete);
        report.skipped.push(...result.skipped);
        const applied = result.kept[0];
        if (!applied) continue;
        if (op.type === 'boardEdit' && applied.type === 'boardEdit') {
            const mine = seen.get(op.item);
            const target = applied.item;
            const changed = mine && body(mine) !== theirText.get(target);
            if (changed && theirText.has(target) && !report.overwritten.includes(target)) {
                report.overwritten.push(target);
            }
        }
        if (applied.type === 'addItems') for (const itemId of applied.ids) added.add(itemId);
        if (applied.type === 'setCourseAboutField') aboutEdits.add(applied.field.key);
        if (applied.type === 'setCourseAboutOrder') aboutEdits.add('order');
        if (applied.type === 'setItemMilestone') milestoneItems.add(applied.item);
        if (applied.type === 'setSectionMilestone') milestoneSections.add(applied.section);
        if (applied.type === 'setCourseSettings' && 'milestoneMode' in applied.settings)
            modeEdited = true;
        if (applied.type === 'renameItem') edited.add(applied.item);
        if (applied.type === 'setItemSettings') {
            for (const id of applied.items) edited.add(id);
        }
        if (applied.type === 'moveGroup') {
            for (const move of applied.moves) moved.add(move.items[0]);
        }
        course = result.course;
        kept.push(...result.kept);
    }

    type Overwrite = NonNullable<RebaseReport['overwrittenMilestones']>[number];
    const milestones: Overwrite[] = [];
    function compareText(
        target: Overwrite['target'],
        title: string,
        original?: MilestoneText,
        saved?: MilestoneText,
        merged?: MilestoneText,
    ) {
        for (const field of ['description', 'tasks'] as const) {
            const latest = saved?.[field] ?? '';
            if ((original?.[field] ?? '') !== latest && (merged?.[field] ?? '') !== latest)
                milestones.push({ target, title, field });
        }
    }
    if (
        modeEdited &&
        milestoneMode(base) !== milestoneMode(theirs) &&
        milestoneMode(theirs) !== milestoneMode(course)
    ) {
        milestones.push({ target: { kind: 'course' }, title: theirs.name, field: 'mode' });
    }
    if (milestoneSections.size) {
        const original = adopt(base);
        for (const section of milestoneSections) {
            const before = chapterAt(original, section);
            const latest = theirs.chapters?.[theirSections.indexOf(section)];
            const final = chapterAt(course, section);
            if (before && latest && final)
                compareText(
                    { kind: 'section', section },
                    latest.name,
                    sectionMilestone(before),
                    sectionMilestone(latest),
                    sectionMilestone(final),
                );
        }
    }
    if (edited.size || moved.size || milestoneItems.size) {
        const final = walk(course);
        const finalItems = new Map(final.map((item) => [item.id, item]));
        const origins = before.flatMap((item) => {
            const id = identify(item.id, theirItems);
            return id === undefined ? [] : [{ id, item }];
        });
        const fields: FieldOverwrite[] = [];
        for (const { id, item } of origins) {
            const latest = theirItems.get(id);
            const merged = finalItems.get(id);
            if (!latest || !merged) continue;
            if (edited.has(id)) fields.push(...overwrittenTags(item, latest, merged));
            if (milestoneItems.has(id))
                compareText(
                    { kind: 'item', item: id },
                    latest.title,
                    item.milestone,
                    latest.milestone,
                    merged.milestone,
                );
        }
        if (moved.size) {
            const originalSections = sectionIds(adopt(base));
            const originalOrder = origins.map(({ id, item }) => ({
                id,
                section: originalSections[item.chapter],
            }));
            const order = (items: Located[], sections: SectionId[]) =>
                items.map((item) => ({ id: item.id, section: sections[item.chapter] }));
            const savedOrder = order(found, theirSections);
            const finalOrder = order(final, sectionIds(course));
            const movedOnServer = possiblyMovedChapters(originalOrder, savedOrder);
            for (const id of moved) {
                const latest = theirItems.get(id);
                if (
                    latest &&
                    movedOnServer.has(id) &&
                    placementChanged(id, savedOrder, finalOrder)
                ) {
                    fields.push({ item: id, field: 'placement', title: latest.title });
                }
            }
        }
        if (fields.length) report.overwrittenFields = fields;
    }
    if (aboutEdits.size) {
        const original = aboutFields(base);
        const saved = aboutFields(theirs);
        const merged = aboutFields(course);
        const value = (fields: CourseAbout, key: CourseAboutKey | 'order') =>
            key === 'order' ? fields.map((f) => f.key) : fields.find((f) => f.key === key);
        const overwritten = [...aboutEdits].filter((key) => {
            const latest = value(saved, key);
            return (
                !deepEqual(value(original, key), latest, { strict: true }) &&
                !deepEqual(value(merged, key), latest, { strict: true })
            );
        });
        if (overwritten.length) report.overwrittenAbout = overwritten;
    }
    if (milestones.length) report.overwrittenMilestones = milestones;
    return { course, kept, report };
}

/** Every item an op names, its targets first, then `before`. */
function namedItems(op: LoggedOp): ItemId[] {
    switch (op.type) {
        case 'addItems':
            return op.to.before ? [op.to.before] : [];
        case 'moveItems':
            return op.to.before ? [...op.items, op.to.before] : op.items;
        case 'deleteItems':
        case 'setItemSettings':
            return op.items;
        case 'renameItem':
        case 'setItemMilestone':
        case 'boardEdit':
            return [op.item];
        default:
            return [];
    }
}

/** The op with each item id replaced by its entry in `ids`. */
function renameItems<T extends LoggedOp>(op: T, ids: Map<ItemId, ItemId>): T {
    const to = (itemId: ItemId) => ids.get(itemId) ?? itemId;
    const placed = (placement: Placement) =>
        placement.before ? { ...placement, before: to(placement.before) } : placement;
    switch (op.type) {
        case 'addItems':
            return { ...op, to: placed(op.to) };
        case 'moveItems':
            return { ...op, items: op.items.map(to), to: placed(op.to) };
        case 'deleteItems':
        case 'setItemSettings':
            return { ...op, items: op.items.map(to) };
        case 'renameItem':
        case 'setItemMilestone':
        case 'boardEdit':
            return { ...op, item: to(op.item) };
        default:
            return op;
    }
}

/**
 * How the Go struct writes each attribute. `omitEmpty` fields are left out when empty or false.
 * Other fields are always written, an empty string or nil as null. Fields not listed here are
 * dropped by the server and cost nothing.
 */
type Shape = 'string' | 'number' | 'bool' | { list: Shape } | { fields: Fields };
type Fields = Record<string, { shape: Shape; omitEmpty?: true; omitNil?: true }>;

const str = { shape: 'string' } as const;
const num = { shape: 'number' } as const;
const bool = { shape: 'bool' } as const;
const strings = { shape: { list: 'string' } } as const;
const omit = <T extends { shape: Shape }>(field: T) => ({ ...field, omitEmpty: true as const });

/** backend/database/course.go and requirement.go, plus the four fields of the server delta. */
const COURSE_FIELDS: Fields = {
    type: str,
    id: str,
    owner: str,
    ownerDisplayName: str,
    stripeId: str,
    name: str,
    description: str,
    whatsIncluded: strings,
    color: str,
    cohorts: strings,
    cohortRange: str,
    includedWithSubscription: bool,
    availableForFreeUsers: bool,
    purchaseOptions: {
        shape: {
            list: {
                fields: {
                    name: str,
                    fullPrice: num,
                    currentPrice: num,
                    sellingPoints: omit({
                        shape: { list: { fields: { description: str, included: bool } } },
                    }),
                    courseIds: omit(strings),
                },
            },
        },
    },
    chapters: {
        shape: {
            list: {
                fields: {
                    name: str,
                    thumbnailFen: str,
                    thumbnailOrientation: str,
                    milestoneDescription: omit(str),
                    milestoneTasks: omit(str),
                    modules: {
                        shape: {
                            list: {
                                fields: {
                                    id: str,
                                    name: str,
                                    type: str,
                                    description: str,
                                    postscript: str,
                                    videoUrls: strings,
                                    pgns: strings,
                                    coach: str,
                                    positions: {
                                        shape: {
                                            list: {
                                                fields: {
                                                    title: str,
                                                    fen: str,
                                                    limitSeconds: num,
                                                    incrementSeconds: num,
                                                    result: str,
                                                    videoUrl: omit(str),
                                                },
                                            },
                                        },
                                    },
                                    boardOrientation: str,
                                },
                            },
                        },
                    },
                },
            },
        },
    },
    imageUrl: omit(str),
    coverUrl: omit(str),
    about: omit({
        shape: {
            list: {
                fields: {
                    key: str,
                    title: omit(str),
                    hidden: omit(bool),
                    text: omit(str),
                    steps: omit(strings),
                    outcomes: omit(strings),
                    references: omit({
                        shape: { list: { fields: { label: str, url: omit(str) } } },
                    }),
                },
            },
        },
    }),
    videoUrl: omit(str),
    status: omit(str),
    hideChapterIndices: omit(bool),
    hideModuleIndices: omit(bool),
    allowExport: omit(bool),
    revision: omit(str),
    defaultMode: omit(str),
    offeredModes: { ...strings, omitNil: true },
    kind: omit(str),
    itemsKeyed: omit(bool),
    milestoneMode: omit(str),
    milestoneCount: omit(num),
};

const encoder = new TextEncoder();

function utf8Bytes(text: string): number {
    return encoder.encode(text).length;
}

function isEmpty(value: unknown): boolean {
    return (
        value === undefined ||
        value === null ||
        value === '' ||
        value === false ||
        value === 0 ||
        (Array.isArray(value) && value.length === 0)
    );
}

/**
 * The size of a value by DynamoDB's rules. Null, and a string, list or map of the wrong type,
 * cost 1 byte. A missing number is written as 0, and counted as the explicit 0.
 */
function valueBytes(value: unknown, shape: Shape): number {
    if (shape === 'string') return typeof value === 'string' && value ? utf8Bytes(value) : 1;
    if (shape === 'bool') return 1;
    if (shape === 'number') {
        const digits = Math.abs(typeof value === 'number' ? value : 0)
            .toString()
            .replace(/[.e].*$/, '')
            .replace(/^0+/, '');
        return Math.ceil(Math.max(digits.length, 1) / 2) + 1;
    }
    if ('list' in shape) {
        if (!Array.isArray(value)) return 1;
        return value.reduce<number>(
            (total, element) => total + 1 + valueBytes(element, shape.list),
            3,
        );
    }
    if (typeof value !== 'object' || value === null) return 1;
    return 3 + fieldsBytes(value as Record<string, unknown>, shape.fields, 1);
}

function fieldsBytes(value: Record<string, unknown>, fields: Fields, perField: number): number {
    let total = 0;
    for (const [name, { shape, omitEmpty, omitNil }] of Object.entries(fields)) {
        if ((omitNil && value[name] == null) || (omitEmpty && isEmpty(value[name]))) continue;
        total += perField + utf8Bytes(name) + valueBytes(value[name], shape);
    }
    return total;
}

/**
 * The size DynamoDB counts for the course, estimated with its documented rules: each attribute
 * costs its name plus its value, a string its UTF-8 bytes, a boolean or null 1 byte, a number
 * 1 byte per two significant digits plus 1, a list or map 3 bytes plus 1 per element. The Go
 * struct decides the attributes: it writes an empty string or nil as null, leaves out empty
 * `omitempty` fields, and drops fields it does not know.
 *
 * `JSON.stringify(course).length` is not used. On a 1000 item course it came out 12 to 22
 * percent above this estimate, which would refuse courses the server accepts.
 */
export function storedBytes(course: Course): number {
    return fieldsBytes(
        {
            ...course,
            about: normalizeCourseAbout(course.about),
            milestoneCount: countCourseMilestones(course),
        },
        COURSE_FIELDS,
        0,
    );
}

/**
 * The `count` items with the largest stored PGN, biggest first, for the too-large message.
 * A course over the limit is almost always a few long annotated games, and naming them tells
 * the author what to shorten or move to another course.
 */
export function largestItems(course: Course, count: number): TooLarge['largest'] {
    return walk(course)
        .map((item) => ({ item: item.id, title: item.title, bytes: utf8Bytes(item.pgn) }))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, count);
}

function importedPgn(game: NewGame, id: ItemId, title: string, defaults?: Partial<ItemSettings>) {
    return writeTags(game.pgn, {
        ...milestoneTagPatch(game.milestone ?? {}),
        ...itemTagPatch({
            id,
            title,
            mode: game.settings.mode ?? defaults?.mode,
            side: game.settings.side ?? defaults?.side,
        }),
    });
}

export interface ImportPart {
    base: AdoptedCourse;
    course: AdoptedCourse;
    effects: PendingOp[];
    items: ItemId[];
    bytes: number;
}

function importBytes(course: Course) {
    // The server assigns even a first save a 16-character revision.
    return storedBytes({ ...course, revision: course.revision || '0'.repeat(16) });
}

/** Uses the same sealed ops, tags and size calculation for preview and confirmation. */
export function planImport(
    source: AdoptedCourse,
    sections: ImportSection[],
    { emptyPagesAsBook, ...defaults }: ImportOptions,
    untitled: string,
    mint: Parameters<typeof sealOp>[1],
    continuation?: (number: number) => AdoptedCourse,
):
    | { ok: true; parts: ImportPart[]; skipped: ImportPreview['skipped'] }
    | { ok: false; error: ImportPlanError } {
    const part = (base: AdoptedCourse): ImportPart => ({
        base,
        course: base,
        effects: [],
        items: [],
        bytes: importBytes(base),
    });
    const parts = [part(source)];
    const skipped: ImportPreview['skipped'] = [];
    let current = parts[0];

    for (const group of sections) {
        const targetIndex = group.section ? sectionIds(source).indexOf(group.section) : -1;
        const offset =
            targetIndex >= 0
                ? walk(source).filter((item) => item.chapter === targetIndex).length
                : 0;
        const entries = group.games.flatMap((game, i) => {
            const title = game.title || `${untitled} ${offset + i + 1}`;
            const id = mint.itemId();
            const chapter = { ...game, title };
            if (emptyPagesAsBook && game.emptyPage) {
                chapter.settings = { ...game.settings, mode: 'book' };
            }
            const bytes = utf8Bytes(importedPgn(chapter, id, title, defaults));
            if (bytes >= COURSE_BYTE_LIMIT) {
                skipped.push({ title, bytes });
                return [];
            }
            return [{ game: chapter, id, bytes }];
        });
        if (group.games.length && !entries.length) continue;
        const moduleId = mint.moduleId();
        const sectionId = moduleId as SectionId;

        // A section crossing a part boundary keeps its title. Its module ID is scoped to the course.
        function stage(base: ImportPart, included: typeof entries) {
            const existing = base === parts[0] && group.section;
            const section = existing || sectionId;
            const header = existing
                ? { ok: true as const, course: base.course, effects: [] }
                : applyOp(base.course, { type: 'addSection', name: group.name, moduleId });
            if (!header.ok) return header;
            const added = included.length
                ? applyOp(header.course, {
                      type: 'addItems',
                      to: { section },
                      games: included.map((e) => e.game),
                      ids: included.map((e) => e.id),
                      defaults,
                      untitled,
                      moduleId,
                  })
                : { ok: true as const, course: header.course, effects: [], created: { items: [] } };
            if (!added.ok) return added;
            return {
                ok: true as const,
                part: {
                    ...base,
                    course: added.course,
                    bytes: importBytes(added.course),
                    effects: [...base.effects, ...header.effects, ...added.effects],
                    items: [...base.items, ...added.created.items],
                },
            };
        }

        function accept(next: ImportPart) {
            if (next.base === current.base) parts[parts.length - 1] = next;
            else parts.push(next);
            current = next;
        }

        const here = stage(current, entries);
        if (!here.ok) return here;
        if (here.part.bytes <= COURSE_BYTE_LIMIT) {
            accept(here.part);
            continue;
        }

        if (!continuation) return { ok: false, error: { kind: 'catalogueRequired' } };
        let fresh = part(continuation(parts.length + 1));
        const together = stage(fresh, entries);
        if (!together.ok) return together;
        if (together.part.bytes <= COURSE_BYTE_LIMIT) {
            accept(together.part);
            continue;
        }
        const emptySection = stage(fresh, []);
        if (!emptySection.ok) return emptySection;
        if (emptySection.part.bytes > COURSE_BYTE_LIMIT) {
            return {
                ok: false,
                error: {
                    kind: 'tooLarge',
                    bytes: together.part.bytes,
                    limit: COURSE_BYTE_LIMIT,
                    largest: largestItems(together.part.course, 3),
                },
            };
        }

        // Remove irreducible chapters first: the surviving section may fit intact.
        const usable: typeof entries = [];
        for (const entry of entries) {
            const single = stage(fresh, [entry]);
            if (!single.ok) return single;
            if (single.part.bytes > COURSE_BYTE_LIMIT) {
                const inSource = stage(current, [entry]);
                if (!inSource.ok) return inSource;
                if (inSource.part.bytes > COURSE_BYTE_LIMIT) {
                    skipped.push({ title: entry.game.title, bytes: entry.bytes });
                    continue;
                }
            }
            usable.push(entry);
        }
        if (!usable.length) continue;
        if (usable.length < entries.length) {
            const keptHere = stage(current, usable);
            if (!keptHere.ok) return keptHere;
            if (keptHere.part.bytes <= COURSE_BYTE_LIMIT) {
                accept(keptHere.part);
                continue;
            }
            const keptTogether = stage(fresh, usable);
            if (!keptTogether.ok) return keptTogether;
            if (keptTogether.part.bytes <= COURSE_BYTE_LIMIT) {
                accept(keptTogether.part);
                continue;
            }
        }

        let start = 0;
        let destination = current;
        while (start < usable.length) {
            let low = start;
            let high = usable.length;
            let best: ImportPart | undefined;
            while (low < high) {
                const end = Math.ceil((low + high) / 2);
                const candidate = stage(destination, usable.slice(start, end));
                if (!candidate.ok) return candidate;
                if (candidate.part.bytes > COURSE_BYTE_LIMIT) high = end - 1;
                else {
                    best = candidate.part;
                    low = end;
                }
            }
            if (best) {
                accept(best);
                start = low;
            } else if (destination === fresh) {
                // A longer part number can leave one chapter just over this part's limit.
                const entry = usable[start++];
                skipped.push({ title: entry.game.title, bytes: entry.bytes });
                continue;
            }
            if (start < usable.length) {
                if (destination === fresh) fresh = part(continuation(parts.length + 1));
                destination = fresh;
            }
        }
    }
    if (skipped.length && parts.every((p) => !p.items.length)) {
        return { ok: true, parts: [part(source)], skipped };
    }
    return { ok: true, parts, skipped };
}

/** A new empty module for a section, as the admin form's `emptyModule` builds it, typed PGN_VIEWER. */
function pgnModule(id: string, name: string): CourseModule {
    return {
        id,
        name,
        type: CourseModuleType.PgnViewer,
        description: '',
        postscript: '',
        videoUrls: [''],
        pgns: [],
        coach: Coach.Jesse,
        positions: [],
        boardOrientation: 'white',
    };
}

/** 32-bit FNV-1a over the UTF-8 bytes, as 8 hex digits. */
function fnv1a(text: string): string {
    let hash = 0x811c9dc5;
    for (const byte of encoder.encode(text)) {
        hash = Math.imul(hash ^ byte, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}
