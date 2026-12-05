import { EventType as AnalyticsEvent, trackEvent } from '@/analytics/events';
import { ApiContextType, useApi } from '@/api/Api';
import { useRequirements } from '@/api/cache/requirements';
import { isGame } from '@/api/gameApi';
import { Request, useRequest } from '@/api/Request';
import { AuthStatus, useAuth } from '@/auth/Auth';
import { BoardApi } from '@/board/Board';
import { GameContextType } from '@/context/useGame';
import { canExportCourse, Course } from '@/database/course';
import { Game, GameKey } from '@/database/game';
import {
    CustomTask,
    getCurrentCount,
    isRequirement,
    Requirement,
    TaskMaterial,
} from '@/database/requirement';
import { TimelineEntry } from '@/database/timeline';
import { ALL_COHORTS, isFree, User } from '@/database/user';
import { useNextSearchParams } from '@/hooks/useNextSearchParams';
import { Chess, Event, EventType } from '@jackstenglein/chess';
import { GameImportTypes } from '@jackstenglein/chess-dojo-common/src/database/game';
import { isAxiosError } from 'axios';
import { DateTime } from 'luxon';
import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    availableStudyModes,
    CanonicalItem,
    chapterOf,
    concatBooks,
    courseBook,
    directoryBook,
    itemsOf,
    sliceBook,
    StudyBook,
    StudyItem,
    studyModeSlot,
} from './book';
import { copyHeaders, exportAllowed, findCopies, studyStamp } from './copies';
import { courseStore, ItemView, resolvePlan } from './courseEditor';
import {
    bookMapping,
    BookMapping,
    chooseCurrent,
    cohortSlice,
    countsItems,
    dayEntry,
    doneKeys,
    editDayEntry,
    planMode,
    pointerDone,
    resolveMode,
    studyEntry,
    StudyEntry,
    StudyMode,
    taskCohort,
    taskTitle,
} from './selectors';
import { Session } from './timerSession';
import { useTimerSession } from './useTimerSession';

export type { StudyMode } from './selectors';

export type StudyTask = Requirement | CustomTask;

/**
 * A task with study material or a standalone course. An explicit cohort opens the task's
 * material in browse mode, without a progress session.
 */
export type StudySource =
    | { kind: 'task'; taskId: string; cohort?: string }
    | { kind: 'course'; courseType: string; courseId: string };

type StudyCourse = Pick<
    Course,
    'type' | 'id' | 'name' | 'owner' | 'description' | 'defaultMode' | 'kind' | 'about' | 'coverUrl'
>;

export type StudyState =
    | { status: 'loading' }
    | { status: 'error'; error: unknown }
    | { status: 'no-material'; task: StudyTask }
    | { status: 'blocked'; course: Course }
    | { status: 'empty'; book: StudyBook; courses: StudyCourse[] }
    | StudyReady;

/** Task progress and completion controls. Absent in browse mode. */
export interface StudySessionState {
    task: StudyTask;
    cohort: string;
    currentCount: number;
    totalCount: number;
    minutesSpent: number;
    lastStudy?: { at: string; itemKey?: string };
    /** Maps book items to progress counts and supplies the displayed unit. */
    mapping: BookMapping;
    done: Set<string>;
    historyStatus: 'loading' | 'complete' | 'failed';
    /** The reader's hold on the work timer. */
    timer: Session;
    /** The automatic timer popover has already opened during this reader visit. */
    timerNoticeShown: boolean;
    /**
     * Posts the item as done with the timer's minutes. The count rises by one when the item is
     * the unit and stays where it is otherwise. The day's first mark creates the entry and later
     * marks grow it, so a sitting is one card in the feed. With `stop`, as from the Done button,
     * the clock stops with the remainder until another game of the task opens. A solve the board
     * marks leaves it running.
     */
    markItemDone: (item: StudyItem, opts?: { stop?: boolean }) => Promise<void>;
    /**
     * Reverts the last mark when it is the given item's, by taking the item out of its entry
     * and counting the progress back down. The minutes stay logged, and a clock that Done
     * stopped starts again. Does nothing once a later mark has replaced it.
     */
    undoMark: (itemKey: string) => Promise<void>;
    /** True while the last mark belongs to the current item. */
    canUndo: boolean;
    /**
     * Logs the whole minutes a clock on another task holds on that task, as time only, growing
     * the day's reader entry when there is one, then moves the clock here at zero. Under one
     * minute nothing is logged. Runs through the mark queue.
     */
    switchTimer: () => Promise<void>;
    onTimerNoticeShown: () => void;
    /** Takes the session back from the tab that took it. */
    takeOverTimer: () => Promise<void>;
}

export interface StudyReady {
    status: 'ready';
    session?: StudySessionState;
    taskDescription?: string;
    /** Includes stored parts outside this cohort's share and any empty parts. */
    courses: StudyCourse[];
    setStudyBoardMounted: (mounted: boolean) => void;
    book: StudyBook;
    current: StudyItem;
    /** Returns false while the current item has unsaved edits. */
    select: (item: StudyItem) => boolean;
    canLeaveBoard: () => boolean;
    /** Selected before a saved copy loads, so chapter navigation can keep Book in fullscreen. */
    bookMode: boolean;
    /** Book applies to this course. Read and practice apply to the selected item. */
    setMode: (item: StudyItem, kind: StudyMode['kind']) => boolean;
    /** Returns from the course editor to the saved chapter in the reader. */
    showSavedChapter: (item?: ItemView) => void;
    workedOn: Set<string>;
    /** True from the first edit of a canonical game until its copy holds every edit. */
    pendingEdits: boolean;
    /** The board reports its own unsaved edits here; selecting another item waits for them. */
    onBoardUnsaved: (unsaved: boolean) => void;
    copyRequest: Request;
    board?: StudyBoard;
    onBoardInitialize: (board: BoardApi, chess: Chess) => void;
}

/** Board props for the selected item. The context updates when a copy is saved. */
export interface StudyBoard {
    /** Changes with the item and with its mode, so the board remounts on either. */
    key: string;
    /** The item's PGN as loaded. */
    pgn: string;
    /**
     * The PGN for a board that mounts now. It is the game on the item's last read board, with
     * every edit since the load, or pgn when no read board has mounted for the item yet. A board
     * reloads whenever its PGN changes, so a pane reads this once, when it mounts.
     */
    latestPgn: () => string;
    mode: StudyMode;
    /** A lesson keeps the Read / Lesson switch when the reader selects Read. */
    isLesson: boolean;
    orientation: 'white' | 'black';
    context: GameContextType;
    disableExport: boolean;
}

type CopyPhase = 'canonical' | 'creating' | 'reconciling' | 'copyPending' | 'copy';

interface CopyMachine {
    phase: CopyPhase;
    dirty: boolean;
    /** Identifies the item whose version ref this copy updates. */
    key?: string;
    game?: Game;
    updatedAt?: string;
    lastWritten?: string;
}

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

function sameGame(a: Game, b: Game): boolean {
    return a.cohort === b.cohort && a.id === b.id;
}

function canUndoMark(entry: StudyEntry | undefined, key: string, count: number) {
    return (
        entry?.newCount === count &&
        (entry.studyInfo.lastMark === 'counted' || entry.studyInfo.lastMark === 'uncounted') &&
        entry.studyInfo.items.at(-1)?.key === key
    );
}

async function* timelinePages(api: Pick<ApiContextType, 'listUserTimeline'>, username: string) {
    let startKey: string | undefined;
    do {
        const page = await api.listUserTimeline(username, startKey);
        yield page;
        startKey = page.lastEvaluatedKey || undefined;
    } while (startKey);
}

/** One material entry, loaded. */
type BookPart =
    | { kind: 'unavailable'; error: unknown }
    | { kind: 'blocked'; course: Course }
    | { kind: 'course'; book: StudyBook; course: StudyCourse }
    | { kind: 'folder'; book: StudyBook };

type BookState =
    | { status: 'loading' }
    | { status: 'error'; error: unknown }
    | { status: 'no-material' }
    | { status: 'blocked'; course: Course }
    | { status: 'ready'; book: StudyBook; courses: StudyCourse[] };

export function useStudy(
    source: StudySource,
    urlItemKey: string | null,
    editorDirty = false,
    view: 'reader' | 'contents' = 'reader',
): StudyState {
    const api = useApi();
    const { user, status: authStatus, updateUser } = useAuth();
    const { requirements, request: requirementsRequest } = useRequirements(ALL_COHORTS, false);
    const { updateSearchParams } = useNextSearchParams();
    const copyRequest = useRequest();

    const taskId = source.kind === 'task' ? source.taskId : undefined;
    // An explicit cohort disables timeline loading and the progress session.
    const sessionTaskId = source.kind === 'task' && !source.cohort ? source.taskId : undefined;
    const task = useMemo<StudyTask | undefined>(
        () =>
            taskId
                ? (user?.customTasks?.find((t) => t.id === taskId) ??
                  requirements.find((r) => r.id === taskId))
                : undefined,
        [user?.customTasks, requirements, taskId],
    );
    // The key is the material's content, so a refreshed user record does not rebuild the book
    // or remount the board.
    const materialKey = JSON.stringify(
        source.kind === 'course'
            ? [{ kind: 'COURSE', courseType: source.courseType, courseId: source.courseId }]
            : (task?.material ?? []),
    );
    const materials = useMemo(() => JSON.parse(materialKey) as TaskMaterial[], [materialKey]);
    const cohort =
        task && user ? (source.kind === 'task' && source.cohort) || taskCohort(task, user) : '';
    const bookTitle = task ? taskTitle(task, cohort) : undefined;
    const hasSource = source.kind === 'course' || !!task;

    const [bookState, setBookState] = useState<BookState>({ status: 'loading' });
    const [refreshedBook, setRefreshedBook] = useState<BookState>();
    // Counts the newer course versions the store reported, so the book is built again.
    const [courseVersion, setCourseVersion] = useState(0);
    const [copies, setCopies] = useState<Map<string, GameKey>>();
    const [entries, setEntries] = useState<TimelineEntry[]>([]);
    const completeHistory = useRef<TimelineEntry[] | undefined>(undefined);
    const [historyStatus, setHistoryStatus] =
        useState<StudySessionState['historyStatus']>('loading');
    const [current, setCurrent] = useState<StudyItem>();
    const [loadedGame, setLoadedGame] = useState<{ key: string; game: Game }>();
    const [copyGame, setCopyGame] = useState<Game>();
    // Keep a newly created copy on the current board until the item is reselected.
    const [sessionCopyKey, setSessionCopyKey] = useState<string>();
    const [pendingEdits, setPendingEdits] = useState(false);
    const [bookCourses, setBookCourses] = useState(() => new Set<string>());
    const [overrides, setOverrides] = useState(
        () => new Map<string, Exclude<StudyMode['kind'], 'book'>>(),
    );
    const pendingEditsRef = useRef(false);
    pendingEditsRef.current = pendingEdits;
    // Edits the board holds for a saved game, pending its auto-save or left over from a failed one.
    const boardUnsavedRef = useRef(false);
    const [boardUnsaved, setBoardUnsaved] = useState(false);
    const onBoardUnsaved = useCallback((unsaved: boolean) => {
        boardUnsavedRef.current = unsaved;
        setBoardUnsaved(unsaved);
    }, []);
    const canLeaveBoard = useCallback(
        () => !pendingEditsRef.current && !boardUnsavedRef.current,
        [],
    );
    const hasLocalWork = pendingEdits || boardUnsaved || editorDirty;
    // Timer and progress updates rebuild the API object. Read it through a ref so those
    // updates do not reload the book.
    const apiRef = useRef(api);
    apiRef.current = api;
    // Keep a version ref for each item so a late save response updates the correct game.
    const versionRefs = useRef(new Map<string, MutableRefObject<string | undefined>>());
    const versionRef = useCallback((key: string) => {
        let ref = versionRefs.current.get(key);
        if (!ref) {
            ref = { current: undefined };
            versionRefs.current.set(key, ref);
        }
        return ref;
    }, []);

    const username = user?.username;

    useEffect(() => {
        const unsubscribe = materials.flatMap((material) =>
            material.kind === 'COURSE'
                ? [
                      courseStore.subscribe(
                          { type: material.courseType, id: material.courseId },
                          () => setCourseVersion((version) => version + 1),
                      ),
                  ]
                : [],
        );
        return () => unsubscribe.forEach((stop) => stop());
    }, [materials]);

    // Load and combine material entries in their configured order. A newer course version
    // builds the book in place. A transient rebuild failure keeps the last readable book.
    const bookInputs = `${materialKey}|${bookTitle}|${username}`;
    const builtFor = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (!hasSource || !username) {
            return;
        }
        if (materials.length === 0) {
            setBookState({ status: 'no-material' });
            return;
        }
        let cancelled = false;
        const rebuild = builtFor.current === bookInputs;
        builtFor.current = bookInputs;
        const receive = rebuild ? setRefreshedBook : setBookState;
        if (!rebuild) {
            setRefreshedBook(undefined);
            setBookState({ status: 'loading' });
        }
        const load = async () => {
            const parts = await Promise.all(
                materials.map(async (material): Promise<BookPart> => {
                    if (material.kind === 'COURSE') {
                        try {
                            const data = await courseStore.load(apiRef.current, {
                                type: material.courseType,
                                id: material.courseId,
                            });
                            if (data.isBlocked || !data.course) {
                                return { kind: 'blocked', course: data.course };
                            }
                            const {
                                type,
                                id,
                                name,
                                owner,
                                description,
                                defaultMode,
                                kind,
                                about,
                                coverUrl,
                            } = data.course;
                            return {
                                kind: 'course',
                                book: courseBook(data.course),
                                course: {
                                    type,
                                    id,
                                    name,
                                    owner,
                                    description,
                                    defaultMode,
                                    kind,
                                    about,
                                    coverUrl,
                                },
                            };
                        } catch (error) {
                            // A held course loads from the store. A failed load after a drop cannot
                            // fall back to a book built from the evicted course.
                            return { kind: 'unavailable', error };
                        }
                    }
                    const resp = await apiRef.current.getDirectory(
                        material.owner,
                        material.directoryId,
                    );
                    return {
                        kind: 'folder',
                        book: await directoryBook(resp.data.directory, username),
                    };
                }),
            );
            if (cancelled) return;
            const books: StudyBook[] = [];
            const courses: StudyCourse[] = [];
            for (const part of parts) {
                if (part.kind === 'unavailable') {
                    receive({ status: 'error', error: part.error });
                    return;
                }
                if (part.kind === 'blocked') {
                    receive({ status: 'blocked', course: part.course });
                    return;
                }
                books.push(part.book);
                if (part.kind === 'course') courses.push(part.course);
            }
            receive({
                status: 'ready',
                book: concatBooks(bookTitle ?? books[0].title, books),
                courses,
            });
        };
        load().catch((error: unknown) => {
            if (cancelled) return;
            setBookState((prev) =>
                rebuild && prev.status === 'ready' ? prev : { status: 'error', error },
            );
        });
        return () => {
            cancelled = true;
        };
    }, [hasSource, materials, bookTitle, username, bookInputs, courseVersion]);

    if (refreshedBook) {
        // The book supplies the editor's course identity. Removing its chapter unmounts the draft.
        let canReplaceBook = !hasLocalWork || !current;
        if (!canReplaceBook && refreshedBook.status === 'ready') {
            const all = itemsOf(refreshedBook.book);
            const visible = task
                ? cohortSlice(all, task, cohort, bookMapping(task, all.length))
                : all;
            canReplaceBook = visible.some((item) => item.key === current?.key);
        }
        if (canReplaceBook) {
            setBookState(refreshedBook);
            setRefreshedBook(undefined);
        }
    }

    // Search all pages of the student's games for working copies. A rebuilt book has the same
    // keys, so it keeps the copies already found.
    const needsCopies = bookState.status === 'ready' ? bookState.courses.length > 0 : undefined;
    useEffect(() => {
        if (needsCopies === undefined || !username) {
            return;
        }
        if (!needsCopies) {
            setCopies(new Map());
            return;
        }
        let cancelled = false;
        const load = async () => {
            const games = [];
            let startKey: string | undefined;
            do {
                const resp = await apiRef.current.listGamesByOwner(username, startKey);
                games.push(...resp.data.games);
                startKey = resp.data.lastEvaluatedKey;
            } while (startKey && !cancelled);
            if (!cancelled) setCopies(findCopies(games));
        };
        load().catch((error: unknown) => {
            if (!cancelled) setBookState({ status: 'error', error });
        });
        return () => {
            cancelled = true;
        };
    }, [needsCopies, username]);

    useEffect(() => {
        if (historyStatus === 'complete') completeHistory.current = entries;
    }, [entries, historyStatus]);

    // Load timeline pages in the background to collect completion marks. Skip this in browse mode.
    useEffect(() => {
        if (!username || !sessionTaskId) {
            return;
        }
        let cancelled = false;
        completeHistory.current = undefined;
        setEntries([]);
        setHistoryStatus('loading');
        const load = async () => {
            for await (const page of timelinePages(apiRef.current, username)) {
                if (cancelled) return;
                setEntries((prev) => [...prev, ...page.entries]);
            }
            setHistoryStatus('complete');
        };
        // When the load fails, stop waiting and use the marks read so far; the page must still open.
        load().catch(() => {
            if (!cancelled) setHistoryStatus('failed');
        });
        return () => {
            cancelled = true;
        };
    }, [username, sessionTaskId]);

    const allItems = useMemo(
        () => (bookState.status === 'ready' ? itemsOf(bookState.book) : []),
        [bookState],
    );
    const mapping = useMemo(
        () =>
            task ? bookMapping(task, allItems.length) : { mapped: false, startCount: 0, unit: '' },
        [task, allItems.length],
    );
    // In task mode the reader shows the cohort's share of the book and nothing past its target.
    const items = useMemo(
        () => (task ? cohortSlice(allItems, task, cohort, mapping) : allItems),
        [allItems, task, cohort, mapping],
    );
    const book = useMemo(
        () => (bookState.status === 'ready' ? sliceBook(bookState.book, items) : undefined),
        [bookState, items],
    );
    const progress = task && user ? user.progress[task.id] : undefined;
    const currentCount = useMemo(
        () =>
            task ? getCurrentCount({ cohort, requirement: task, progress, timeline: entries }) : 0,
        [task, cohort, progress, entries],
    );
    const lastStudy = useMemo(() => {
        let latest: StudySessionState['lastStudy'];
        for (const entry of entries) {
            if (entry.requirementId !== sessionTaskId || entry.cohort !== cohort) continue;
            const marked = studyEntry(entry)?.studyInfo.items.at(-1);
            const at =
                marked?.at ||
                (entry.minutesSpent > 0 || entry.newCount > entry.previousCount
                    ? entry.date || entry.createdAt
                    : undefined);
            if (at && Date.parse(at) > (latest ? Date.parse(latest.at) : -Infinity)) {
                latest = { at, itemKey: marked?.key };
            }
        }
        return latest;
    }, [entries, sessionTaskId, cohort]);
    const marks = useMemo(() => doneKeys(entries, sessionTaskId ?? ''), [entries, sessionTaskId]);
    // The count covers items the marks do not explain, and the earliest unmarked items stand
    // in for them.
    const passed = useMemo(
        () => pointerDone(items, currentCount, mapping, marks),
        [items, currentCount, mapping, marks],
    );
    const done = useMemo(() => new Set([...marks, ...passed]), [marks, passed]);

    // Choose the initial item once the book, the copies and, in a session, the done marks have
    // loaded. Keep its key so that Back to a URL without an item returns to it.
    const initialKeyRef = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (
            current ||
            items.length === 0 ||
            !copies ||
            (sessionTaskId && historyStatus === 'loading')
        ) {
            return;
        }
        const chosen = chooseCurrent(items, urlItemKey, copies, done);
        initialKeyRef.current = chosen?.key;
        setCurrent(chosen);
    }, [current, items, copies, urlItemKey, done, sessionTaskId, historyStatus]);

    // The saved game behind an own item or a canonical item with a copy.
    const savedKey = useMemo(() => {
        if (!current) return undefined;
        if (current.kind === 'own') return current.game;
        if (current.key === sessionCopyKey) return undefined;
        return copies?.get(current.key);
    }, [current, copies, sessionCopyKey]);

    useEffect(() => {
        if (view === 'contents' || !current || !savedKey || loadedGame?.key === current.key) {
            return;
        }
        let cancelled = false;
        const key = current.key;
        apiRef.current
            .getGame(savedKey.cohort, savedKey.id)
            .then((resp) => {
                if (cancelled) return;
                versionRef(key).current = resp.data.updatedAt;
                setLoadedGame({ key, game: resp.data });
            })
            .catch((error: unknown) => {
                if (!cancelled) setBookState({ status: 'error', error });
            });
        return () => {
            cancelled = true;
        };
    }, [view, current, savedKey, loadedGame?.key, versionRef]);

    const [studyBoardMounted, setStudyBoardMounted] = useState(false);
    const {
        session: timer,
        peek,
        commit,
        reopen,
        foreign,
        switchHere,
        takeOver,
    } = useTimerSession(sessionTaskId, studyBoardMounted && bookState.status === 'ready' && !!task);
    // Chapter and mode switches remount the footer, but continue the same task visit.
    const [noticeVisit, setNoticeVisit] = useState({ taskId: sessionTaskId, shown: false });
    if (noticeVisit.taskId !== sessionTaskId) {
        setNoticeVisit({ taskId: sessionTaskId, shown: false });
    }
    const onTimerNoticeShown = useCallback(
        () => setNoticeVisit({ taskId: sessionTaskId, shown: true }),
        [sessionTaskId],
    );

    // Track copy creation and follow-up saves for the selected canonical item.
    const machine = useRef<CopyMachine>({ phase: 'canonical', dirty: false });
    const chessRef = useRef<Chess>(null);
    const currentRef = useRef<StudyItem>(undefined);
    currentRef.current = current;
    // Let the board save copies loaded from the server.
    const savedKeyRef = useRef<GameKey | undefined>(undefined);
    savedKeyRef.current = savedKey;
    const stampRef = useRef<Promise<string>>(null);

    const reconcile = useCallback(
        async (chess: Chess) => {
            const m = machine.current;
            if (!m.game) return;
            m.phase = 'reconciling';
            try {
                do {
                    m.dirty = false;
                    const pgn = chess.renderPgn();
                    if (pgn !== m.lastWritten) {
                        const resp = await apiRef.current.updateGame(m.game.cohort, m.game.id, {
                            type: GameImportTypes.editor,
                            pgnText: pgn,
                            updatedAt: m.updatedAt,
                        });
                        m.updatedAt = resp.data.updatedAt;
                        m.lastWritten = pgn;
                        m.game = resp.data;
                    }
                } while (m.dirty);
                // All copy writes have finished. The board can now autosave subsequent edits.
                if (m.key) versionRef(m.key).current = m.updatedAt;
                m.phase = 'copy';
                setCopyGame({ ...m.game, pgn: m.lastWritten ?? m.game.pgn });
                setPendingEdits(false);
                copyRequest.onSuccess();
            } catch (error) {
                m.phase = 'copyPending';
                copyRequest.onFailure(error);
            }
        },
        [copyRequest, versionRef],
    );

    const createCopy = useCallback(
        async (item: CanonicalItem, chess: Chess) => {
            const m = machine.current;
            m.phase = 'creating';
            m.dirty = false;
            m.key = item.key;
            setPendingEdits(true);
            try {
                stampRef.current ??= studyStamp(username ?? '');
                const stamp = await stampRef.current;
                for (const [name, value] of Object.entries(copyHeaders(item, stamp))) {
                    chess.setHeader(name, value);
                }
                const snapshot = chess.renderPgn();
                const resp = await apiRef.current.createGame({
                    type: GameImportTypes.clone,
                    pgnText: snapshot,
                    orientation: item.plan.side,
                });
                if (!isGame(resp.data)) {
                    throw new Error('Unexpected response when creating the working copy');
                }
                m.game = resp.data;
                m.updatedAt = resp.data.updatedAt;
                m.lastWritten = snapshot;
                const key = { cohort: resp.data.cohort, id: resp.data.id };
                setSessionCopyKey(item.key);
                setCopies((prev) => new Map(prev).set(item.key, key));
            } catch (error) {
                m.phase = 'canonical';
                stampRef.current = null;
                copyRequest.onFailure(error);
                return;
            }
            await reconcile(chess);
        },
        [copyRequest, reconcile, username],
    );

    const onEdit = useCallback(() => {
        const chess = chessRef.current;
        const item = currentRef.current;
        if (!chess || item?.kind !== 'canonical' || savedKeyRef.current) {
            return;
        }
        const m = machine.current;
        switch (m.phase) {
            case 'canonical':
                void createCopy(item, chess);
                break;
            case 'creating':
            case 'reconciling':
                m.dirty = true;
                break;
            case 'copyPending':
                void reconcile(chess);
                break;
            case 'copy':
                break;
        }
    }, [createCopy, reconcile]);

    const onBoardInitialize = useCallback(
        (_board: BoardApi, chess: Chess) => {
            chessRef.current = chess;
            const observer = { types: EDIT_EVENTS, handler: (_event: Event) => onEdit() };
            chess.addObserver(observer);
        },
        [onEdit],
    );

    // Marks, undos and the clock starts that follow them run one after another. Marks post
    // absolute counts, so each waits for the one requested before it, and a start waits for the
    // stop of a Done still posting.
    const markQueue = useRef<Promise<unknown>>(Promise.resolve());
    const enqueue = useCallback((step: () => Promise<void>) => {
        const run = markQueue.current.then(step, step);
        markQueue.current = run;
        return run;
    }, []);

    const applySelection = useCallback(
        (item: StudyItem) => {
            machine.current = { phase: 'canonical', dirty: false };
            chessRef.current = null;
            boardUnsavedRef.current = false;
            setCopyGame(undefined);
            setSessionCopyKey(undefined);
            setLoadedGame(undefined);
            setPendingEdits(false);
            setCurrent(item);
            // Opening any game of the task is working on the task again, so a stop from Done lifts.
            void enqueue(reopen);
        },
        [enqueue, reopen],
    );

    useEffect(() => {
        const open = currentRef.current;
        if (hasLocalWork || !open || !items.length) return;
        const refreshed = items.find((item) => item.key === open.key);
        if (refreshed) setCurrent(refreshed);
        else applySelection(items[0]);
    }, [items, hasLocalWork, applySelection]);

    const select = useCallback(
        (item: StudyItem) => {
            if (item.key === currentRef.current?.key) {
                return true;
            }
            if (!canLeaveBoard()) {
                return false;
            }
            applySelection(item);
            updateSearchParams({ item: item.key });
            return true;
        },
        [applySelection, updateSearchParams, canLeaveBoard],
    );

    // Follow browser history changes unless edits are pending. Selection updates state before
    // the URL, so ignore URL values this hook has already processed.
    const seenUrlKey = useRef(urlItemKey);
    useEffect(() => {
        if (urlItemKey === seenUrlKey.current) return;
        seenUrlKey.current = urlItemKey;
        const targetKey = urlItemKey ?? initialKeyRef.current;
        if (
            !current ||
            !targetKey ||
            targetKey === current.key ||
            pendingEditsRef.current ||
            boardUnsavedRef.current ||
            editorDirty
        ) {
            return;
        }
        const item = items.find((i) => i.key === targetKey);
        if (item) applySelection(item);
    }, [urlItemKey, current, items, applySelection, editorDirty]);

    const totalCount = task ? (task.counts[cohort] ?? task.counts[ALL_COHORTS] ?? 0) : 0;
    // The progress endpoint replaces both the entry and the task's absolute counts and minutes.
    const readProgress = useCallback(
        async (target: StudyTask, targetCohort: string, marking = false) => {
            if (!user) throw new Error('No user to update');
            const now = DateTime.now();
            // IDs sort by UTC date, with UUIDs in arbitrary order within that date.
            const firstDate = now.startOf('day').toUTC().toISODate();
            const timeline: TimelineEntry[] = [];
            for await (const page of timelinePages(apiRef.current, user.username)) {
                timeline.push(...page.entries);
                const lastId = page.entries.at(-1)?.id;
                if (!page.lastEvaluatedKey || !lastId || lastId >= firstDate) continue;
                if (!completeHistory.current) continue;

                for (const entry of completeHistory.current) {
                    if (entry.id >= lastId) continue;
                    if (!dayEntry([entry], target.id, now)) {
                        timeline.push(entry);
                        continue;
                    }
                    // History can move an old entry onto today without changing its ID.
                    try {
                        timeline.push(
                            (await apiRef.current.getNewsfeedItem(user.username, entry.id)).data,
                        );
                    } catch (error) {
                        if (!isAxiosError(error) || error.response?.status !== 404) throw error;
                    }
                }
                break;
            }
            completeHistory.current = timeline;
            setEntries(timeline);
            setHistoryStatus('complete');
            const today = dayEntry(timeline, target.id, now);
            let freshUser: User | undefined;
            try {
                freshUser = (await apiRef.current.getUser()).data;
                updateUser(freshUser);
            } catch (error) {
                // The first Done can use the tab's count when there is no day entry to overwrite.
                if (!marking || today) throw error;
            }
            const progress = (freshUser ?? user).progress[target.id];
            const count = getCurrentCount({
                cohort: targetCohort,
                requirement: target,
                progress,
                timeline,
            });
            return { today, now, progress, count, freshUser, timeline };
        },
        [user, updateUser],
    );

    const postMark = useCallback(
        async (item: StudyItem, stop: boolean) => {
            if (!task) throw new Error('No task to mark');
            const {
                today,
                now,
                progress: fresh,
                count,
                freshUser,
                timeline,
            } = await readProgress(task, cohort, true);
            if (doneKeys(timeline, task.id).has(item.key)) return;
            // The count rises by one when the item is the unit, never past the target. A book
            // counted in pages records the mark and leaves the count to the member.
            const newCount = countsItems(task, mapping) && count < totalCount ? count + 1 : count;
            // The fetched record carries a pause or a task switch made on another device.
            const minutes = peek(freshUser);
            const at = now.toUTC().toISO();
            const mark = { key: item.key, name: item.name, minutes, at };
            const studyInfo: StudyEntry['studyInfo'] = {
                items: [...(today?.studyInfo.items ?? []), mark],
                lastMark: newCount !== count ? 'counted' : 'uncounted',
            };
            if (today) {
                const edit = editDayEntry(today, {
                    studyInfo,
                    newCount,
                    minutes,
                    task,
                    cohort,
                    progress: fresh,
                    at,
                });
                await apiRef.current.updateUserTimeline({
                    requirementId: task.id,
                    progress: edit.progress,
                    updated: [edit.entry],
                    deleted: [],
                });
                setEntries((prev) => prev.map((e) => (e.id === edit.entry.id ? edit.entry : e)));
            } else {
                const resp = await apiRef.current.updateUserProgress({
                    cohort,
                    requirementId: task.id,
                    previousCount: count,
                    newCount,
                    incrementalMinutesSpent: minutes,
                    date: now,
                    notes: '',
                    studyInfo,
                });
                // A backend without the study field answers without it. The hook keeps the mark either way.
                const created = { ...resp.data.timelineEntry, studyInfo };
                setEntries((prev) => [created, ...prev]);
            }
            trackEvent(AnalyticsEvent.UpdateProgress, {
                requirement_id: task.id,
                requirement_name: task.name,
                is_custom_requirement: !isRequirement(task),
                dojo_cohort: cohort,
                previous_count: count,
                new_count: newCount,
                incremental_minutes: minutes,
            });
            // The next mark refreshes the record, and it must read the clock after this deduction.
            await commit(minutes, { stop });
        },
        [task, cohort, mapping, totalCount, readProgress, peek, commit],
    );

    // One post per item. A second request while the first is queued or posting shares its result.
    const pendingMarks = useRef(new Map<string, Promise<void>>());
    const doneRef = useRef(done);
    doneRef.current = done;
    const markItemDone = useCallback(
        (item: StudyItem, { stop = false }: { stop?: boolean } = {}) => {
            if (doneRef.current.has(item.key)) return Promise.resolve();
            const pending = pendingMarks.current.get(item.key);
            if (pending) return pending;
            const mark = enqueue(() => postMark(item, stop)).finally(() =>
                pendingMarks.current.delete(item.key),
            );
            pendingMarks.current.set(item.key, mark);
            return mark;
        },
        [enqueue, postMark],
    );

    const undoMark = useCallback(
        (itemKey: string) =>
            enqueue(async () => {
                // A mark queued behind the click may have become the last one by now.
                if (!task) return;
                const { today: entry, progress: fresh, count } = await readProgress(task, cohort);
                if (!entry || !canUndoMark(entry, itemKey, count)) return;
                const { items, lastMark } = entry.studyInfo;
                const edit = editDayEntry(entry, {
                    studyInfo: { items: items.slice(0, -1), lastMark: 'undone' },
                    newCount: lastMark === 'counted' ? count - 1 : count,
                    minutes: 0,
                    task,
                    cohort,
                    progress: fresh,
                    at: DateTime.now().toUTC().toISO(),
                });
                await apiRef.current.updateUserTimeline({
                    requirementId: task.id,
                    progress: edit.progress,
                    updated: [edit.entry],
                    deleted: [],
                });
                setEntries((prev) => prev.map((e) => (e.id === edit.entry.id ? edit.entry : e)));
                await reopen();
            }),
        [enqueue, task, cohort, readProgress, reopen],
    );

    // The other task's minutes go on that task as a record without a mark, and its count stays
    // where it is. The clock moves here only once that post has landed.
    const switchTimer = useCallback(() => {
        // The member agreed to move the clock from the task the banner named. A mark ahead in
        // the queue may add a minute before the post runs, and that minute is logged too.
        const agreed = foreign();
        if (!agreed) return Promise.resolve();
        return enqueue(async () => {
            const other = foreign();
            if (other?.taskId !== agreed.taskId) return;
            if (other.minutes > 0) {
                const otherTask =
                    user?.customTasks?.find((t) => t.id === other.taskId) ??
                    requirements.find((r) => r.id === other.taskId);
                if (!user || !otherTask) throw new Error('Task not found');
                const otherCohort = taskCohort(otherTask, user);
                const {
                    today,
                    now,
                    progress: otherProgress,
                    count,
                } = await readProgress(otherTask, otherCohort);
                if (today) {
                    const edit = editDayEntry(today, {
                        studyInfo: today.studyInfo,
                        newCount: count,
                        minutes: other.minutes,
                        task: otherTask,
                        cohort: otherCohort,
                        progress: otherProgress,
                        at: now.toUTC().toISO(),
                    });
                    await apiRef.current.updateUserTimeline({
                        requirementId: otherTask.id,
                        progress: edit.progress,
                        updated: [edit.entry],
                        deleted: [],
                    });
                    setEntries((prev) =>
                        prev.map((e) => (e.id === edit.entry.id ? edit.entry : e)),
                    );
                } else {
                    const resp = await apiRef.current.updateUserProgress({
                        cohort: otherCohort,
                        requirementId: otherTask.id,
                        previousCount: count,
                        newCount: count,
                        incrementalMinutesSpent: other.minutes,
                        date: now,
                        notes: '',
                    });
                    setEntries((prev) => [resp.data.timelineEntry, ...prev]);
                }
                trackEvent(AnalyticsEvent.UpdateProgress, {
                    requirement_id: otherTask.id,
                    requirement_name: otherTask.name,
                    is_custom_requirement: !isRequirement(otherTask),
                    dojo_cohort: otherCohort,
                    previous_count: count,
                    new_count: count,
                    incremental_minutes: other.minutes,
                });
            }
            await switchHere(agreed.taskId);
        });
    }, [enqueue, foreign, switchHere, user, requirements, readProgress]);

    const clearItemMode = useCallback((key: string) => {
        setOverrides((previous) => {
            if (!previous.has(key)) return previous;
            const next = new Map(previous);
            next.delete(key);
            return next;
        });
    }, []);

    const setMode = useCallback(
        (item: StudyItem, kind: StudyMode['kind']) => {
            if (!canLeaveBoard()) {
                return false;
            }
            const slot = studyModeSlot[kind];
            const ownMode = item.kind === 'canonical' && slot === studyModeSlot[item.plan.mode];
            const course = book && chapterOf(book, item)?.course;
            if (course && item.kind === 'canonical') {
                const key = `${course.type}/${course.id}`;
                const choseBook =
                    kind === 'book' && !ownMode && item.offeredModes?.includes('book');
                setBookCourses((previous) => {
                    const selected = new Set(previous);
                    if (choseBook) selected.add(key);
                    else selected.delete(key);
                    return selected;
                });
            }
            if (ownMode || !availableStudyModes(item).includes(slot)) clearItemMode(item.key);
            else if (kind !== 'book')
                setOverrides((previous) => new Map(previous).set(item.key, kind));
            return true;
        },
        [book, canLeaveBoard, clearItemMode],
    );

    const showSavedChapter = (item?: ItemView) => {
        if (current?.kind !== 'canonical' || (item && current.key !== item.key)) return;
        let chapter = current;
        if (item) {
            // A personal copy keeps its own annotations across an editor visit.
            if (!copyGame && !savedKey) chessRef.current = null;
            chapter = { ...current, name: item.title, pgn: item.pgn, plan: item.plan };
            setCurrent(chapter);
        }
        // Preview an authored Book without changing how the member reads other chapters.
        if (chapter.plan.mode === 'book') clearItemMode(chapter.key);
        else setMode(chapter, 'read');
    };

    const workedOn = useMemo(() => new Set(copies?.keys() ?? []), [copies]);

    const loadedGameRef = useRef(loadedGame);
    loadedGameRef.current = loadedGame;
    const copyGameRef = useRef(copyGame);
    copyGameRef.current = copyGame;
    // Match save responses to the loaded game before applying them. Update its version ref
    // here because settings saves do not update that ref.
    const onUpdateGame = useCallback(
        (g: Game) => {
            const loaded = loadedGameRef.current;
            if (loaded && sameGame(loaded.game, g)) {
                versionRef(loaded.key).current = g.updatedAt;
                setLoadedGame({ ...loaded, game: { ...g, pgn: loaded.game.pgn } });
            }
            const copy = copyGameRef.current;
            if (copy && sameGame(copy, g)) {
                const key = machine.current.key;
                if (key) versionRef(key).current = g.updatedAt;
                machine.current.updatedAt = g.updatedAt;
                setCopyGame({ ...g, pgn: copy.pgn });
            }
        },
        [versionRef],
    );

    const sourceCourse = useMemo(
        () => book && current && chapterOf(book, current)?.course,
        [book, current],
    );
    const mayExportCourse = sourceCourse && canExportCourse(user, sourceCourse);
    const choice =
        sourceCourse && bookCourses.has(`${sourceCourse.type}/${sourceCourse.id}`)
            ? 'book'
            : current && overrides.get(current.key);
    const override =
        current && choice && availableStudyModes(current).includes(studyModeSlot[choice])
            ? choice
            : undefined;
    const plan = useMemo(() => {
        if (current?.kind === 'canonical') return current.plan;
        if (current && loadedGame?.key === current.key) {
            const { game } = loadedGame;
            return resolvePlan(game.pgn, { orientation: game.orientation ?? 'white' });
        }
    }, [current, loadedGame]);
    const mode = plan && resolveMode(planMode(plan), override);
    const board = useMemo<StudyBoard | undefined>(() => {
        if (view === 'contents' || !current || !plan || !mode) return undefined;
        // applySelection clears chessRef when the item changes, so chessRef holds this item's game.
        const latest = (pgn: string) => () => chessRef.current?.renderPgn() ?? pgn;
        if (savedKey) {
            if (loadedGame?.key !== current.key) return undefined;
            const game = loadedGame.game;
            return {
                key: `${current.key}:${mode.kind}`,
                pgn: game.pgn,
                latestPgn: latest(game.pgn),
                mode,
                isLesson: plan.mode === 'lesson',
                orientation: plan.side,
                context: {
                    game,
                    onUpdateGame,
                    isOwner: true,
                    updatedAtRef: versionRef(current.key),
                    setHasUnsavedGameChanges: onBoardUnsaved,
                },
                disableExport:
                    current.kind === 'canonical' ? !mayExportCourse : !exportAllowed(game.headers),
            };
        }
        if (current.kind !== 'canonical') return undefined;
        const context: GameContextType = copyGame
            ? {
                  game: copyGame,
                  onUpdateGame,
                  isOwner: true,
                  updatedAtRef: versionRef(current.key),
                  setHasUnsavedGameChanges: onBoardUnsaved,
              }
            : { isOwner: true, unsaved: true, silentUnsaved: true };
        return {
            key: `${current.key}:${mode.kind}`,
            pgn: current.pgn,
            latestPgn: latest(current.pgn),
            mode,
            isLesson: plan.mode === 'lesson',
            orientation: plan.side,
            context,
            disableExport: !mayExportCourse,
        };
    }, [
        view,
        current,
        savedKey,
        loadedGame,
        copyGame,
        mode,
        plan,
        mayExportCourse,
        onUpdateGame,
        onBoardUnsaved,
        versionRef,
    ]);

    if (authStatus === AuthStatus.Loading || !user) {
        return { status: 'loading' };
    }
    if (source.kind === 'task' && !task) {
        if (requirementsRequest.isSent() && !requirementsRequest.isLoading()) {
            return { status: 'error', error: new Error('Task not found') };
        }
        return { status: 'loading' };
    }
    if (bookState.status === 'loading') return { status: 'loading' };
    if (bookState.status === 'error') return { status: 'error', error: bookState.error };
    if (bookState.status === 'no-material') {
        if (!task) return { status: 'error', error: new Error('Course not found') };
        return { status: 'no-material', task };
    }
    if (bookState.status === 'blocked') return { status: 'blocked', course: bookState.course };
    if (items.length === 0 || !book)
        return { status: 'empty', book: bookState.book, courses: bookState.courses };
    if (!current) return { status: 'loading' };

    let session: StudySessionState | undefined;
    if (task && sessionTaskId && timer) {
        session = {
            task,
            cohort,
            currentCount,
            totalCount,
            minutesSpent: progress?.minutesSpent?.[cohort] ?? 0,
            lastStudy,
            mapping,
            done,
            historyStatus,
            timer,
            timerNoticeShown: noticeVisit.shown,
            markItemDone,
            undoMark,
            canUndo: canUndoMark(
                dayEntry(entries, task.id, DateTime.now()),
                current.key,
                currentCount,
            ),
            switchTimer,
            onTimerNoticeShown,
            takeOverTimer: takeOver,
        };
    }
    return {
        status: 'ready',
        session,
        setStudyBoardMounted,
        courses: bookState.courses,
        taskDescription: (task && isRequirement(task) && isFree(user)
            ? task.freeDescription || task.description
            : task?.description
        )?.replaceAll('{{count}}', String(totalCount)),
        book,
        current,
        select,
        canLeaveBoard,
        bookMode: mode?.kind === 'book',
        setMode,
        showSavedChapter,
        workedOn,
        pendingEdits,
        onBoardUnsaved,
        copyRequest,
        board,
        onBoardInitialize,
    };
}
