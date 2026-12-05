/**
 * The editing session for one course. It is the only stateful part of the editor.
 *
 * It holds `base`, the course as the server last confirmed it, `pending`, the ops made since,
 * and `doc`, which is always `pending` applied to `base`. A UI never edits the doc. It calls
 * `apply`, or it edits the open item on its board and the session takes the board's PGN.
 *
 * Saving, the size guard, conflicts and telling open readers all happen in here. A caller
 * applies ops and reads `getState()`.
 */
import { Course } from '@/database/course';
import { User } from '@/database/user';
import { Chess, EventType, Move, Observer } from '@jackstenglein/chess';
import { v4 as uuidv4 } from 'uuid';
import {
    adopt,
    AdoptedCourse,
    applyOp,
    COURSE_BYTE_LIMIT,
    ImportPart,
    largestItems,
    LoggedOp,
    PendingOp,
    planImport,
    readCourse,
    rebase,
    replayOp,
    sealOp,
    storedBytes,
} from './courseDoc';
import { sessionCourseStore, WritableCourseStore } from './courseStore';
import { continuationOf, FAMILIES, familyOf } from './families';
import {
    courseApiOf,
    CourseGateway,
    EditorCourseApi,
    httpCourseGateway,
    ListResult,
    WriteResult,
} from './gateway';
import {
    checkSnapshot,
    ITEM_TAGS,
    readItemFacts,
    TagPatch,
    writeIntro,
    writeMoveTexts,
    writeTags,
} from './itemPgn';
import {
    ApplyResult,
    CourseFamily,
    CourseOutline,
    CourseRef,
    CourseSummary,
    EditOp,
    ImportOptions,
    ImportPlanError,
    ImportPreview,
    ImportResult,
    ImportSection,
    ItemId,
    MEMBER_COURSE_LIMIT,
    MoveTexts,
    RebaseReport,
    SaveBlock,
    SaveState,
    TextResult,
    TooLarge,
} from './model';

/** What a UI hands the editor: the course API it already has from `useApi`, and the user. */
export interface EditorDeps {
    api: EditorCourseApi;
    user: User;
    /** Milliseconds of quiet before an automatic save. Default 2000. */
    autosaveMs?: number;
}

export interface EditorState {
    outline: CourseOutline;
    save: SaveState;
    /**
     * Whether the server holds the course: it was opened from the server, or a save went
     * through. False before the first save and after the server confirms it is gone.
     */
    stored: boolean;
    /**
     * Rises when the server's version replaced the moves of the bound item, or when the board's
     * unsaved edits were discarded. A board keyed on it remounts with the draft's PGN and binds
     * again. The old board's edits no longer reach the draft.
     */
    epoch: number;
    /**
     * What rebases and replays skipped or overwrote, including what a resolved conflict
     * applied, until the caller calls `dismissReport`.
     */
    report: RebaseReport;
}

/** The open item's board, tied to the session. */
export interface BoundBoard {
    /**
     * Writes the texts of a move on the board's game. The comment belongs to the move it
     * follows. The hint and the wrong-move text belong to the move the student has to find:
     * pass that move, which `readLesson(...).step` and `.after` name as `expected`.
     *
     * A comment with `{`, `}` or `[%` is refused and nothing is written.
     */
    setTexts(move: Move, patch: Partial<MoveTexts>): TextResult;

    /** Writes the text before the first move. Refused like a comment. */
    setIntro(text: string): TextResult;

    /**
     * Takes the board's last state into the draft and stops listening. Call it on unmount.
     * Returns false when the board's last content did not read back and the draft lacks it.
     * The save state then stays `blocked` with `unreadableItem` until `discardBoardEdits`, or
     * until a board bound to the item again reads back.
     */
    release(): boolean;
}

export interface CourseEditor {
    readonly ref: CourseRef;

    /** A stable snapshot. It changes identity only when something changed, for useSyncExternalStore. */
    getState(): EditorState;
    subscribe(listener: () => void): () => void;

    /**
     * Makes one edit. It either changes the draft and schedules a save, or changes nothing and
     * says why. An op that would take the course over the size limit is refused here.
     */
    apply(op: EditOp): ApplyResult;

    /** Fetches the catalogue in which continuations of this course will appear. */
    listImportCourses(): Promise<ListResult>;

    /** Prepares ordered, size-checked parts without changing or saving any course. */
    previewImport(
        sections: ImportSection[],
        options: ImportOptions,
        untitled: string,
        courses?: CourseSummary[],
    ): ImportPreview | { ok: false; error: ImportPlanError };

    /**
     * Ties the board of the open item to the draft. While bound, the board's `Chess` owns that
     * item's moves, comments, arrows and lesson texts. The item's title, mode and side stay
     * with the draft. One item is bound at a time. Binding another releases the first. The
     * binding survives a reload of that item's PGN. Loading a game without its StudyKey
     * ends the binding.
     */
    bindBoard(item: ItemId, chess: Chess): BoundBoard;

    /** Saves now and resolves when the draft is saved or cannot be for now. */
    flush(): Promise<SaveState>;

    /** Flushes ordinary edits first, then serializes the cover update with later course saves. */
    setCover(image: string | null): Promise<WriteResult['kind'] | 'unsaved'>;

    /**
     * Ends a `conflict`. `keepMine` saves my edits on top of the other editor's version, and
     * mine win for the boards and chapter fields the report lists as overwritten. When edits
     * made since the conflict would skip an op or overwrite more than it named, it stays a
     * conflict with the new report. `takeTheirs` drops my unsaved edits.
     */
    resolveConflict(choice: 'keepMine' | 'takeTheirs'): Promise<SaveState>;

    /** Empties `report` once the caller has shown it. */
    dismissReport(): void;

    /**
     * Drops what the item's board holds that the draft lacks, an unreadable snapshot included,
     * and ends the `unreadableItem` block. A bound board is released and `epoch` rises.
     */
    discardBoardEdits(item: ItemId): void;

    /** Releases the board and flushes. */
    close(): Promise<SaveState>;
}

export type OpenResult =
    | { ok: true; editor: CourseEditor }
    | { ok: false; error: 'notFound' | 'blocked' | 'forbidden' | 'unavailable' };

export type NewResult = { ok: true; editor: CourseEditor } | { ok: false; error: 'forbidden' };

/** Where the session's ids come from. Tests pass a counter, so they can name the ids they expect. */
export interface Mint {
    itemId(): ItemId;
    moduleId(): string;
    /** The random part of a new course id: 8 to 40 of `A-Z a-z 0-9 _ -`. */
    courseSuffix(): string;
}

/** What a session talks to. `openCourse` and `newCourse` build the browser's. */
export interface SessionEnv {
    gateway: CourseGateway;
    store: Pick<WritableCourseStore, 'mark' | 'put' | 'drop'>;
    mint: Mint;
}

export type SessionOptions = Omit<EditorDeps, 'api'>;

/**
 * Opens a stored course for editing. Dojo courses and personal courses come through here
 * alike. It reads from the server, not from the course store, and adopts the course in memory.
 */
export function openCourse(deps: EditorDeps, ref: CourseRef): Promise<OpenResult> {
    return openCourseVia(browserEnv(deps), deps, ref);
}

/**
 * Starts a course that does not exist yet. Nothing is sent until the first edit. The id is
 * chosen here, so the caller can route to the course at once, and a repeated first save
 * creates one course.
 */
export function newCourse(
    deps: EditorDeps,
    options: { family: CourseFamily; name: string },
): NewResult {
    return newCourseVia(browserEnv(deps), deps, options);
}

/** Member courses for the overview, drafts included: the caller's, or a member's for an admin. */
export async function listMyCourses(
    deps: EditorDeps,
    owner?: string,
): Promise<{ ok: true; courses: CourseSummary[] } | { ok: false; error: 'unavailable' }> {
    const list = await browserEnv(deps).gateway.listMember(owner);
    return list.kind === 'ok'
        ? { ok: true, courses: list.courses }
        : { ok: false, error: list.kind };
}

type DeleteResult =
    { ok: true } | { ok: false; error: 'notFound' | 'invalid' | 'forbidden' | 'unavailable' };

/** Deletes a member course. Only its owner or an admin may. Open readers lose the course. */
export function deleteCourse(deps: EditorDeps, ref: CourseRef): Promise<DeleteResult> {
    return deleteCourseVia(browserEnv(deps), ref);
}

/** `deleteCourse` with its environment passed in. index.ts does not export it. */
export async function deleteCourseVia(
    env: Pick<SessionEnv, 'gateway' | 'store'>,
    ref: CourseRef,
): Promise<DeleteResult> {
    const mark = env.store.mark();
    const result = await env.gateway.remove(ref);
    if (result.kind === 'deleted' || result.kind === 'notFound') env.store.drop(ref, mark);
    return result.kind === 'deleted' ? { ok: true } : { ok: false, error: result.kind };
}

/** `openCourse` with its environment passed in. index.ts does not export it. */
export async function openCourseVia(
    env: SessionEnv,
    options: SessionOptions,
    ref: CourseRef,
): Promise<OpenResult> {
    const read = await env.gateway.read(ref);
    switch (read.kind) {
        case 'ok':
            break;
        case 'blocked':
        case 'notFound':
        case 'unavailable':
            return { ok: false, error: read.kind };
        default:
            return unreachable(read);
    }
    if (!FAMILIES[familyOf(read.course.type)].canEdit(options.user, read.course)) {
        return { ok: false, error: 'forbidden' };
    }
    return { ok: true, editor: createSession(env, options, read.course, true) };
}

/** `newCourse` with its environment passed in. index.ts does not export it. */
export function newCourseVia(
    env: SessionEnv,
    options: SessionOptions,
    course: { family: CourseFamily; name: string },
): NewResult {
    const rules = FAMILIES[course.family];
    if (!rules.canCreate(options.user)) {
        return { ok: false, error: 'forbidden' };
    }
    const id = rules.newId(options.user, env.mint.courseSuffix());
    return {
        ok: true,
        editor: createSession(env, options, rules.blank(options.user, id, course.name), false),
    };
}

function browserEnv(deps: EditorDeps): SessionEnv {
    return {
        gateway: httpCourseGateway(courseApiOf(deps.api)),
        store: sessionCourseStore,
        mint: randomMint(),
    };
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomMint(): Mint {
    return {
        itemId: () =>
            Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => ID_ALPHABET[n % 36]).join(
                '',
            ) as ItemId,
        moduleId: () => uuidv4(),
        courseSuffix: () => uuidv4(),
    };
}

/** The board events after which its PGN may differ, as the reader's copy machine listens. */
const EDIT_EVENTS = [
    EventType.NewVariation,
    EventType.UpdateComment,
    EventType.UpdateCommand,
    EventType.UpdateNags,
    EventType.UpdateDrawables,
    EventType.DeleteMove,
    EventType.DeleteBeforeMove,
    EventType.PromoteVariation,
    EventType.UpdateHeader,
];

/** Quiet time after a board event before its PGN reaches the draft, so typing a comment is one op. */
const BOARD_QUIET_MS = 300;

/** Waits before repeating a request that got no answer. The last one repeats until it gets one. */
const RETRY_MS = [2000, 8000, 30_000];

const NO_REPORT: RebaseReport = { skipped: [], overwritten: [] };

/** A body that went out. Until a 2xx or a 4xx answers it, it is repeated unchanged. */
interface Outbox {
    body: Course;
    /** How many ops of `pending` the body holds. */
    sent: number;
    /** The course store's sequence when the body last went out. */
    mark: number;
    /** Whether a body built on `base` may have been stored without an answer that said so. */
    doubt: boolean;
}

/**
 * Where the draft stands against the server. The public `SaveState` is derived from it and from
 * the board.
 *
 * - idle: nothing in flight. Saved when `pending` is empty, unsaved otherwise.
 * - sending: one request in flight.
 * - waiting: the request got no answer, or a 5xx. The same body goes out again at `timer`.
 * - conflict: the other editor's version, and what replaying my ops on it would skip or
 *   overwrite. `uncertain` when a body of mine may be stored under theirs.
 * - blocked: the server or the guard refuses the draft as it is. The next edit tries again.
 *
 * `doubt` in idle and blocked carries an unanswered body's uncertainty to the next request.
 */
type Phase =
    | { kind: 'cover' }
    | { kind: 'idle'; doubt: boolean }
    | { kind: 'sending'; outbox: Outbox; attempt: number }
    | {
          kind: 'waiting';
          outbox: Outbox;
          error: unknown;
          attempt: number;
          timer: ReturnType<typeof setTimeout>;
      }
    | { kind: 'conflict'; theirs: Course; mark: number; report: RebaseReport; uncertain: boolean }
    | { kind: 'blocked'; reason: Exclude<SaveBlock, { kind: 'unreadableItem' }>; doubt: boolean };

/**
 * The bound board's latest snapshot against the draft.
 *
 * - held: the draft holds it.
 * - waiting: it reads back, and reaches the draft after the quiet time or the next pull.
 * - unreadable: it does not read back, or it is another item's game. The draft keeps the last
 *   good one.
 */
type Snapshot =
    | { kind: 'held' }
    | { kind: 'waiting'; pgn: string; timer: ReturnType<typeof setTimeout> }
    | { kind: 'unreadable'; detail: string };

interface Binding {
    item: ItemId;
    chess: Chess;
    observer: Observer;
    /** The board's PGN at the latest snapshot. */
    latest: string;
    /** The board's PGN the draft last took from this binding. */
    taken: string;
    snapshot: Snapshot;
}

const UNTAGGED: TagPatch = Object.fromEntries(Object.values(ITEM_TAGS).map((tag) => [tag, null]));

function createSession(
    env: SessionEnv,
    options: SessionOptions,
    initial: Course,
    initiallyStored: boolean,
    imported?: ImportPart,
): CourseEditor {
    const ref = { type: initial.type, id: initial.id };
    const rules = FAMILIES[familyOf(initial.type)];
    const autosaveMs = options.autosaveMs ?? 2000;

    let base = initial;
    let stored = initiallyStored;
    let pending: PendingOp[] = imported?.effects.slice() ?? [];
    let doc: AdoptedCourse = imported?.course ?? adopt(base);
    let phase: Phase = { kind: 'idle', doubt: false };
    let epoch = 0;
    let report = NO_REPORT;
    let bound: Binding | undefined;
    /** Items whose board ended on a snapshot that did not read back. Each blocks until resolved. */
    const stranded = new Map<ItemId, string>();
    let autosave: ReturnType<typeof setTimeout> | undefined;
    const listeners = new Set<() => void>();
    const waiters: ((state: SaveState) => void)[] = [];

    let outlineOf: { doc: AdoptedCourse; outline: CourseOutline } = {
        doc,
        outline: readCourse(saveBody(doc)),
    };
    let snapshot: EditorState = {
        outline: outlineOf.outline,
        save: saveState(),
        stored,
        epoch,
        report,
    };

    function saveBody(course: Course): Course {
        return { ...rules.completed(course), revision: base.revision };
    }

    function outline(): CourseOutline {
        if (outlineOf.doc !== doc) outlineOf = { doc, outline: readCourse(saveBody(doc)) };
        return outlineOf.outline;
    }

    function boardBlock(): SaveBlock | undefined {
        if (bound?.snapshot.kind === 'unreadable') {
            return { kind: 'unreadableItem', item: bound.item, detail: bound.snapshot.detail };
        }
        for (const [item, detail] of stranded) return { kind: 'unreadableItem', item, detail };
        return undefined;
    }

    function saveState(): SaveState {
        if (phase.kind === 'conflict') {
            return { status: 'conflict', report: phase.report, uncertain: phase.uncertain };
        }
        // The draft keeps saving under it: the block names board content the draft lacks.
        const board = boardBlock();
        if (board) return { status: 'blocked', reason: board };
        switch (phase.kind) {
            case 'idle':
                return pending.length || bound?.snapshot.kind === 'waiting'
                    ? { status: 'unsaved' }
                    : { status: 'saved' };
            case 'cover':
            case 'sending':
                return { status: 'saving' };
            case 'waiting':
                return { status: 'failed', error: phase.error, retrying: true };
            case 'blocked':
                return { status: 'blocked', reason: phase.reason };
            default:
                return unreachable(phase);
        }
    }

    function notify() {
        snapshot = { outline: outline(), save: saveState(), stored, epoch, report };
        for (const listener of listeners) listener();
    }

    /** Resolves every `flush` waiting for the draft to settle. */
    function settle() {
        const state = saveState();
        for (const resolve of waiters.splice(0)) resolve(state);
    }

    /** Adds what a rebase or a replay skipped or overwrote to what the caller has not dismissed. */
    function addReport(next: RebaseReport) {
        const added = reportDifference(next, report);
        if (!hasEntries(added)) return;
        report = {
            ...report,
            skipped: [...report.skipped, ...added.skipped],
            overwritten: [...report.overwritten, ...added.overwritten],
        };
        if (added.overwrittenAbout?.length) {
            report.overwrittenAbout = [
                ...(report.overwrittenAbout ?? []),
                ...added.overwrittenAbout,
            ];
        }
        if (added.overwrittenMilestones?.length) {
            report.overwrittenMilestones = [
                ...(report.overwrittenMilestones ?? []),
                ...added.overwrittenMilestones,
            ];
        }
        if (added.overwrittenFields?.length) {
            report.overwrittenFields = [
                ...(report.overwrittenFields ?? []),
                ...added.overwrittenFields,
            ];
        }
    }

    function tooLarge(course: Course): TooLarge {
        return {
            kind: 'tooLarge',
            bytes: storedBytes(course),
            limit: COURSE_BYTE_LIMIT,
            largest: largestItems(course, 3),
        };
    }

    /** The ops of `pending` that a request still outstanding holds. Only later ops may change. */
    function sentCount(): number {
        if (phase.kind === 'sending' || phase.kind === 'waiting') return phase.outbox.sent;
        return 0;
    }

    function edited() {
        if (phase.kind === 'blocked') phase = { kind: 'idle', doubt: phase.doubt };
        if (phase.kind === 'idle') {
            clearTimeout(autosave);
            autosave = setTimeout(() => trySave(), autosaveMs);
        }
        notify();
    }

    /** The bound item's moves and comments in the draft, without its item tags. */
    function boundBody(): string | undefined {
        if (!bound) return undefined;
        const item = bound.item;
        const view = outline()
            .sections.flatMap((s) => s.items)
            .find((v) => v.id === item);
        return view && writeTags(view.pgn, UNTAGGED);
    }

    /**
     * After the server's version replaced the draft: when the bound item's moves changed, the
     * board shows a stale game. Its edits must not reach the draft, or they would write the old
     * moves back over the new ones.
     */
    function remountIfChanged(before: string | undefined) {
        if (bound && boundBody() !== before) {
            detach(bound);
            epoch++;
        }
    }

    /** Why the board's PGN must not reach the draft, or undefined when it may. */
    function boardProblem(binding: Binding, pgn: string): string | undefined {
        const check = checkSnapshot(binding.chess, pgn);
        if (!check.ok) return check.detail;
        const shown = readItemFacts(pgn).id;
        const items = outline().sections.flatMap((s) => s.items);
        if (shown && shown !== binding.item && items.some((view) => view.id === shown)) {
            return `The board shows the game of item ${shown}.`;
        }
        return undefined;
    }

    /**
     * Records the board's PGN while the board holds the bound item's game. Board.tsx loads the
     * next item into the same Chess, so this runs on every edit event, not only after the quiet
     * time: what the board held before a load is known without reading the board afterwards.
     */
    function takeSnapshot(binding: Binding) {
        const pgn = binding.chess.renderPgn();
        if (pgn === binding.latest) return;
        binding.latest = pgn;
        const problem = boardProblem(binding, pgn);
        if (problem) {
            take(binding);
            binding.snapshot = { kind: 'unreadable', detail: problem };
            notify();
            return;
        }
        const before = binding.snapshot.kind;
        const unstranded = stranded.delete(binding.item);
        if (binding.snapshot.kind === 'waiting') clearTimeout(binding.snapshot.timer);
        binding.snapshot =
            pgn === binding.taken
                ? { kind: 'held' }
                : { kind: 'waiting', pgn, timer: setTimeout(() => take(binding), BOARD_QUIET_MS) };
        if (unstranded || binding.snapshot.kind !== before) notify();
    }

    /** Puts a waiting snapshot into the draft. */
    function take(binding: Binding) {
        if (binding.snapshot.kind !== 'waiting') return;
        const { pgn, timer } = binding.snapshot;
        clearTimeout(timer);
        binding.snapshot = { kind: 'held' };
        binding.taken = pgn;

        // A board edit is never refused for its size: the text is already on the board. The
        // save reports the size instead.
        const op: LoggedOp = { type: 'boardEdit', item: binding.item, pgn };
        const result = applyOp(doc, op);
        if (!result.ok) {
            addReport({
                skipped: [{ op: { type: 'boardEdit', item: binding.item }, error: result.error }],
                overwritten: [],
            });
            notify();
            return;
        }
        const last = pending.length - 1;
        const previous = pending[last];
        if (
            last >= sentCount() &&
            previous?.type === 'boardEdit' &&
            previous.item === binding.item
        ) {
            pending[last] = op;
        } else {
            pending.push(op);
        }
        doc = result.course;
        edited();
    }

    /** Takes the bound board's last state into the draft. */
    function pullBoard() {
        const binding = bound;
        if (!binding) return;
        takeSnapshot(binding);
        take(binding);
    }

    /** Stops listening to a board. What it holds that the draft lacks is dropped. */
    function detach(binding: Binding) {
        if (binding.snapshot.kind === 'waiting') {
            clearTimeout(binding.snapshot.timer);
            binding.snapshot = { kind: 'held' };
        }
        if (binding.snapshot.kind === 'unreadable') {
            stranded.set(binding.item, binding.snapshot.detail);
        }
        binding.chess.removeObserver(binding.observer);
        if (bound === binding) bound = undefined;
    }

    /**
     * Ends a binding with what the board held for its item. `pull` reads the board first, which
     * only a board that still holds the item's game may do.
     */
    function endBinding(binding: Binding, pull: boolean) {
        if (pull) takeSnapshot(binding);
        take(binding);
        detach(binding);
    }

    /**
     * Sends the draft unless a request is out, a choice is pending or the draft is refused. A
     * refused draft goes out again only after an edit, so a timer left from before the refusal
     * sends nothing. A body without an answer goes out again unchanged.
     */
    function trySave(retryWaiting = false) {
        pullBoard();
        clearTimeout(autosave);
        switch (phase.kind) {
            case 'cover':
            case 'sending':
                return;
            case 'conflict':
            case 'blocked':
                settle();
                return;
            case 'waiting':
                if (!retryWaiting) {
                    settle();
                    return;
                }
                clearTimeout(phase.timer);
                void send(phase.outbox, phase.attempt);
                return;
            case 'idle':
                break;
            default:
                unreachable(phase);
        }

        if (!pending.length) {
            settle();
            return;
        }
        const doubt = phase.doubt;
        const body = saveBody(doc);
        const refusals = rules.problems(body);
        if (refusals.length) {
            block({ kind: 'invalid', message: refusals.join(' ') }, doubt);
        } else if (storedBytes(body) > COURSE_BYTE_LIMIT) {
            block(tooLarge(body), doubt);
        } else {
            void send({ body, sent: pending.length, mark: 0, doubt }, 0);
        }
    }

    async function send(outbox: Outbox, attempt: number) {
        const out = { ...outbox, mark: env.store.mark() };
        phase = { kind: 'sending', outbox: out, attempt };
        notify();
        receive(await env.gateway.write(out.body), out, attempt);
    }

    function receive(result: WriteResult, outbox: Outbox, attempt: number) {
        if (bound) take(bound);
        switch (result.kind) {
            case 'saved': {
                base = result.course;
                stored = true;
                pending = pending.slice(outbox.sent);
                const replayed = replay(adopt(base), pending);
                pending = replayed.kept;
                doc = replayed.course;
                addReport(replayed.report);
                phase = { kind: 'idle', doubt: false };
                env.store.put(base, outbox.mark);
                notify();
                trySave();
                return;
            }
            case 'conflict':
                return merge(result.current, outbox);
            case 'tooLarge':
                return refuse(tooLarge(outbox.body), outbox);
            case 'forbidden':
                return block({ kind: 'forbidden' }, outbox.doubt);
            case 'invalid':
                return refuse({ kind: 'invalid', message: result.message }, outbox);
            case 'notFound':
                stored = false;
                env.store.drop(ref, outbox.mark);
                return block({ kind: 'notFound' }, outbox.doubt);
            case 'unavailable': {
                const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
                phase = {
                    kind: 'waiting',
                    outbox: { ...outbox, doubt: true },
                    error: result.error,
                    attempt: attempt + 1,
                    timer: setTimeout(() => trySave(true), wait),
                };
                notify();
                trySave();
                return;
            }
            default:
                unreachable(result);
        }
    }

    function block(reason: Extract<Phase, { kind: 'blocked' }>['reason'], doubt: boolean) {
        phase = { kind: 'blocked', reason, doubt };
        notify();
        trySave();
    }

    /**
     * A refusal of the content. Edits made during the request may correct it, and no later edit
     * comes to send them, so the newer draft goes out once.
     */
    function refuse(reason: Extract<Phase, { kind: 'blocked' }>['reason'], outbox: Outbox) {
        if (pending.length === outbox.sent) {
            block(reason, outbox.doubt);
            return;
        }
        phase = { kind: 'idle', doubt: outbox.doubt };
        trySave();
    }

    /**
     * A 409: replay my ops on the other editor's version. It stops for a choice when the
     * replay skips or overwrites anything, and when a body of mine without an answer may be
     * stored: then the other version may already hold my edits, or have removed them on
     * purpose, and replaying could undo the other editor's work.
     */
    function merge(theirs: Course, outbox: Outbox) {
        pullBoard();
        const before = boundBody();
        const merged = rebase(base, theirs, pending);
        if (outbox.doubt || hasEntries(merged.report)) {
            phase = {
                kind: 'conflict',
                theirs,
                mark: outbox.mark,
                report: merged.report,
                uncertain: outbox.doubt,
            };
            notify();
            trySave();
            return;
        }
        base = theirs;
        pending = merged.kept;
        doc = merged.course;
        if (!pending.length) {
            stored = true;
            env.store.put(theirs, outbox.mark);
        }
        remountIfChanged(before);
        phase = { kind: 'idle', doubt: false };
        notify();
        trySave();
    }

    const editor: CourseEditor = {
        ref,

        getState: () => snapshot,

        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },

        apply(op) {
            pullBoard();
            const sealed = sealOp(op, env.mint, doc);
            const result = applyOp(doc, sealed);
            if (!result.ok) return result;
            const body = saveBody(result.course);
            const bytes = storedBytes(body);
            if (bytes > COURSE_BYTE_LIMIT && bytes > outline().size.bytes) {
                return { ok: false, error: tooLarge(body) };
            }
            pending.push(...result.effects);
            doc = result.course;
            edited();
            return { ok: true, created: result.created };
        },

        listImportCourses: () => env.gateway.listImportCourses(doc.type, doc.owner),

        previewImport(sections, importOptions, untitled, courses) {
            const original = doc;
            const source = { ...doc, ...rules.completed(doc) };
            const continuation = courses && continuationOf(source, courses);
            const plan = planImport(
                source,
                sections,
                importOptions,
                untitled,
                env.mint,
                continuation && ((number) => adopt(continuation(number, env.mint.courseSuffix()))),
            );
            if (!plan.ok) return plan;
            const first = plan.parts[0];
            const parts = plan.parts.filter((part) => part.effects.length > 0);
            const split = parts.some((part) => part !== first);
            if (split) {
                if (courses && familyOf(source.type) === 'personal' && !options.user.isAdmin) {
                    const listed = courses.some((course) => course.ref.id === source.id);
                    const owned = courses.length + (stored && !listed ? 1 : 0);
                    const creating = parts.filter(
                        (part) => part !== first || (!stored && !listed),
                    ).length;
                    if (owned + creating > MEMBER_COURSE_LIMIT)
                        return {
                            ok: false,
                            error: {
                                kind: 'courseLimit',
                                owned,
                                creating,
                                limit: MEMBER_COURSE_LIMIT,
                            },
                        };
                }
                for (const part of parts) {
                    const problems = rules.problems(part.course);
                    if (problems.length) {
                        return {
                            ok: false,
                            error: { kind: 'invalid', message: problems.join(' ') },
                        };
                    }
                }
            }

            const canImport = parts.length > 0;
            let applied = false;
            let next = 0;
            let uncertain = false;
            let sibling: CourseEditor | undefined;
            let inFlight: Promise<ImportResult> | undefined;
            const success = { ok: true as const, items: first.items };

            function applyFirst(): ImportResult {
                if (applied) return success;
                pullBoard();
                if (doc !== original) return { ok: false, kind: 'stale' };
                applied = true;
                if (first.effects.length) {
                    pending.push(...first.effects);
                    doc = first.course;
                    edited();
                }
                return success;
            }

            const saveParts = async (): Promise<ImportResult> => {
                const result = applyFirst();
                if (!result.ok) return result;
                while (next < parts.length) {
                    const part = parts[next];
                    if (part !== first && !sibling) {
                        sibling = createSession(env, options, part.base, false, part);
                    }
                    const save = await (sibling ?? editor).flush();
                    if (save.status !== 'saved') {
                        // A 4xx has ended that session's attempts. Retrying uses the original ID and edits.
                        if (sibling && save.status === 'blocked') sibling = undefined;
                        uncertain ||=
                            save.status === 'failed' ||
                            (save.status === 'conflict' && save.uncertain);
                        return {
                            ok: false,
                            kind: 'save',
                            part: part.course.name,
                            partIndex: next,
                            uncertain,
                            save,
                        };
                    }
                    next++;
                    uncertain = false;
                    sibling = undefined;
                }
                return success;
            };

            return {
                ok: true,
                canImport,
                skipped: plan.skipped,
                parts: parts.map(({ course, items }) => ({
                    ref: { type: course.type, id: course.id },
                    name: course.name,
                    count: items.length,
                })),
                confirm() {
                    if (!split) return applyFirst();
                    inFlight ??= Promise.resolve()
                        .then(saveParts)
                        .finally(() => {
                            inFlight = undefined;
                        });
                    return inFlight;
                },
            };
        },

        bindBoard(item, chess) {
            if (bound) endBinding(bound, true);
            const rendered = chess.renderPgn();
            const binding: Binding = {
                item,
                chess,
                latest: rendered,
                taken: rendered,
                snapshot: { kind: 'held' },
                observer: {
                    types: [...EDIT_EVENTS, EventType.Initialized],
                    handler: (event) => {
                        if (bound !== binding) return;
                        if (
                            event.type === EventType.Initialized &&
                            readItemFacts(event.pgn ?? '').id !== item
                        ) {
                            endBinding(binding, false);
                            notify();
                            return;
                        }
                        takeSnapshot(binding);
                    },
                },
            };
            chess.addObserver(binding.observer);
            bound = binding;
            const released: TextResult = { ok: false, error: { kind: 'released' } };
            return {
                setTexts: (move, patch) =>
                    bound === binding ? writeMoveTexts(chess, move, patch) : released,
                setIntro: (text) => (bound === binding ? writeIntro(chess, text) : released),
                release() {
                    if (bound === binding) {
                        endBinding(binding, true);
                        notify();
                    }
                    return binding.snapshot.kind !== 'unreadable';
                },
            };
        },

        flush() {
            return new Promise((resolve) => {
                waiters.push(resolve);
                trySave(true);
            });
        },

        async setCover(image) {
            const flushed = await editor.flush();
            if (flushed.status !== 'saved' || phase.kind !== 'idle' || !stored) return 'unsaved';
            const outbox = { body: base, mark: env.store.mark(), sent: 0, doubt: false };
            phase = { kind: 'cover' };
            notify();
            const result = await env.gateway.writeCover(base, image);
            if (
                result.kind === 'saved' ||
                result.kind === 'conflict' ||
                result.kind === 'notFound'
            ) {
                receive(result, outbox, 0);
            } else {
                phase = { kind: 'idle', doubt: false };
                notify();
                trySave();
            }
            return result.kind;
        },

        resolveConflict(choice) {
            if (phase.kind !== 'conflict') return editor.flush();
            const conflict = phase;
            pullBoard();
            const before = boundBody();
            if (choice === 'keepMine') {
                const merged = rebase(base, conflict.theirs, pending);
                if (hasEntries(reportDifference(merged.report, conflict.report))) {
                    phase = { ...conflict, report: merged.report };
                    notify();
                    return editor.flush();
                }
                pending = merged.kept;
                doc = merged.course;
                addReport(merged.report);
            } else {
                pending = [];
                doc = adopt(conflict.theirs);
            }
            base = conflict.theirs;
            stored = true;
            env.store.put(conflict.theirs, conflict.mark);
            remountIfChanged(before);
            phase = { kind: 'idle', doubt: false };
            notify();
            return editor.flush();
        },

        dismissReport() {
            report = NO_REPORT;
            notify();
        },

        discardBoardEdits(item) {
            if (bound?.item === item) {
                detach(bound);
                epoch++;
            }
            stranded.delete(item);
            notify();
        },

        close() {
            if (bound) endBinding(bound, true);
            return editor.flush();
        },
    };
    return editor;
}

function hasEntries(report: RebaseReport): boolean {
    return !!(
        report.skipped.length ||
        report.overwritten.length ||
        report.overwrittenFields?.length ||
        report.overwrittenAbout?.length ||
        report.overwrittenMilestones?.length
    );
}

function reportDifference(next: RebaseReport, shown: RebaseReport): RebaseReport {
    function added<T>(entries: T[], previous: T[]) {
        const seen = new Set(previous.map((entry) => JSON.stringify(entry)));
        return entries.filter((entry) => !seen.has(JSON.stringify(entry)));
    }
    return {
        skipped: added(next.skipped, shown.skipped),
        overwritten: next.overwritten.filter((item) => !shown.overwritten.includes(item)),
        overwrittenAbout: added(next.overwrittenAbout ?? [], shown.overwrittenAbout ?? []),
        overwrittenMilestones: added(
            next.overwrittenMilestones ?? [],
            shown.overwrittenMilestones ?? [],
        ),
        overwrittenFields: added(next.overwrittenFields ?? [], shown.overwrittenFields ?? []),
    };
}

/** The ops applied in order. What of an op did not apply is reported, see `replayOp`. */
function replay(
    course: AdoptedCourse,
    ops: PendingOp[],
): { course: AdoptedCourse; kept: PendingOp[]; report: RebaseReport } {
    const report: RebaseReport = { skipped: [], overwritten: [] };
    const kept: PendingOp[] = [];
    for (const op of ops) {
        const result = replayOp(course, op);
        kept.push(...result.kept);
        course = result.course;
        report.skipped.push(...result.skipped);
    }
    return { course, kept, report };
}

function unreachable(value: never): never {
    throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}
