import { Request, RequestStatus } from '@/api/Request';
import { Link } from '@/components/navigation/Link';
import { CanonicalItem, courseBook, StudyItem } from '@/components/profile/trainingPlan/study/book';
import {
    courseStore,
    ItemId,
    ItemView,
    readCourse,
} from '@/components/profile/trainingPlan/study/courseEditor';
import { allowSubscriberCourses } from '@/components/profile/trainingPlan/study/courseEditor/testing/memberCourses';
import { polgarPart1 } from '@/components/profile/trainingPlan/study/overviewFixtures';
import { BookMapping, resolveMode } from '@/components/profile/trainingPlan/study/selectors';
import type { SolveStatus } from '@/components/profile/trainingPlan/study/SolveBoard';
import { StudyMode, StudySessionState } from '@/components/profile/trainingPlan/study/useStudy';
import { Timer, TimerContext, TimerControlsContext } from '@/components/timer/TimerContext';
import { Course, CourseType } from '@/database/course';
import { SubscriptionStatus } from '@/database/user';
import { renderWithIntl } from '@/i18n/intl.test';
import { Chess } from '@jackstenglein/chess';
import { Chessground } from '@lichess-org/chessground';
import { Key } from '@lichess-org/chessground/types';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DetachedWindowAPI } from 'happy-dom';
import { ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { StudyPage } from './StudyPage';

declare const happyDOM: DetachedWindowAPI;

beforeEach(allowSubscriberCourses);

const mocks = vi.hoisted(() => ({
    searchParams: new URLSearchParams(),
    useStudy: vi.fn(),
    user: {
        username: 'student',
        dojoCohort: '1500-1600',
        isAdmin: false,
        subscriptionStatus: 'SUBSCRIBED',
    },
    setStudyBoardMounted: vi.fn(),
    board: vi.fn(),
    boardPgn: vi.fn(),
    solvePgn: vi.fn(),
    getCourse: vi.fn(),
    setCourse: vi.fn<(course: Course) => Promise<{ data: Course }>>(),
    guard: vi.fn(),
    router: { push: vi.fn(), replace: vi.fn() },
    showSavedChapter: vi.fn<(item: ItemView) => void>(),
}));

vi.mock('@lichess-org/chessground', { spy: true });

vi.mock('@/auth/Auth', () => ({
    AuthStatus: { Loading: 'Loading', Authenticated: 'Authenticated' },
    useAuth: () => ({ user: mocks.user, status: 'Authenticated' }),
    useFreeTier: () => false,
}));
vi.mock('@/hooks/useNextSearchParams', () => ({
    useNextSearchParams: () => ({ searchParams: mocks.searchParams, setSearchParams: vi.fn() }),
}));
vi.mock('@/components/profile/trainingPlan/study/CourseOverview', () => ({
    CourseOverview: ({ readerHref }: { readerHref: (key: string) => string }) => (
        <a data-testid='course-overview' href={readerHref('key/1')}>
            Open chapter
        </a>
    ),
}));
vi.mock('@/components/profile/trainingPlan/study/useStudy', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/profile/trainingPlan/study/useStudy')>()),
    useStudy: mocks.useStudy,
}));
vi.mock('@/api/Api', () => ({
    useApi: () => ({
        getCourse: mocks.getCourse,
        setCourse: mocks.setCourse,
        listGamesByOwner: () => Promise.resolve({ data: { games: [] } }),
    }),
}));
vi.mock('@/i18n/navigation', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/i18n/navigation')>()),
    usePathname: () => '/study',
    useRouter: () => mocks.router,
}));
vi.mock('@/api/cache/requirements', () => ({
    useRequirements: () => ({
        requirements: [],
        request: { isSent: () => true, isLoading: () => false },
    }),
}));
vi.mock('@/loading/LoadingPage', () => ({ default: () => <div data-testid='loading' /> }));
// Render the panel and actions so tests can use Done and toggle the engine. Record the engine
// settings and PGN. Parse the PGN first so invalid games fail as they do on the board.
vi.mock('@/board/pgn/PgnBoard', async () => {
    const { Chess } = await import('@jackstenglein/chess');
    const { createContext, useContext } = await import('react');
    const { EngineControlContext } = await import('@/board/pgn/pgnText/engine/EngineControl');
    const chess = new Chess();
    function PgnBoardMock({
        pgn,
        rightTabs,
        slots,
        disableEngine,
        onInitialize,
    }: {
        pgn: string;
        rightTabs: { element: ReactNode }[];
        slots?: { boardButtons?: ReactNode };
        disableEngine?: boolean;
        onInitialize?: (board: unknown, chess: Chess) => void;
    }) {
        mocks.board({ enabled: useContext(EngineControlContext)?.enabled, disableEngine });
        mocks.boardPgn(pgn);
        const [initialize] = useState(() => {
            const game = new Chess({ pgn });
            return () => onInitialize?.({}, game);
        });
        useEffect(initialize, [initialize]);

        return (
            <>
                {slots?.boardButtons}
                {rightTabs[0].element}
            </>
        );
    }
    const ChessContext = createContext({ chess });
    return {
        BlockBoardKeyboardShortcuts: 'blockBoardKeyboardShortcuts',
        ChessContext,
        useChess: () => useContext(ChessContext),
        default: PgnBoardMock,
    };
});
// Clicking the button simulates solving the puzzle.
vi.mock('@/components/profile/trainingPlan/study/SolveBoard', () => ({
    SolveBoard: ({
        pgn,
        onComplete,
        onStatus,
    }: {
        pgn: string;
        onComplete: () => void;
        onStatus: (status: SolveStatus) => void;
    }) => {
        mocks.solvePgn(pgn);
        return (
            <button
                data-testid='solve-complete'
                onClick={() => {
                    onStatus({ kind: 'complete' });
                    onComplete();
                }}
            />
        );
    },
}));
vi.mock('@/board/pgn/pgnText/PgnText', () => ({
    UnderboardPgnText: () => <div data-testid='pgn-text' />,
}));
vi.mock(
    '@/app/[locale]/(scoreboard)/courses/[type]/[id]/[chapter]/[module]/PurchaseCoursePage',
    () => ({ default: () => null }),
);
vi.mock('next/navigation', async (importOriginal) => ({
    ...(await importOriginal<typeof import('next/navigation')>()),
    useRouter: () => mocks.router,
}));
vi.mock('next-navigation-guard', () => ({
    useNavigationGuard: ({ enabled }: { enabled: boolean }) => {
        mocks.guard(enabled);
        return { active: false, accept: vi.fn(), reject: vi.fn() };
    },
}));

const TASK = { kind: 'task', taskId: 'task-1' } as const;

describe('StudyPage: the cohort param', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset().mockReturnValue({ status: 'loading' });
    });

    afterEach(() => {
        cleanup();
    });

    it("keeps the session when the cohort param is the member's own", async () => {
        mocks.searchParams = new URLSearchParams({ cohort: '1500-1600', item: 'k1' });
        renderWithIntl(<StudyPage source={TASK} />);
        await screen.findByTestId('loading');
        expect(mocks.useStudy).toHaveBeenCalledWith(TASK, 'k1', false, 'reader');
    });

    it("browses another cohort's share when the cohort param differs", async () => {
        mocks.searchParams = new URLSearchParams({ cohort: '1000-1100' });
        renderWithIntl(<StudyPage source={TASK} />);
        await screen.findByTestId('loading');
        expect(mocks.useStudy).toHaveBeenCalledWith(
            { ...TASK, cohort: '1000-1100' },
            null,
            false,
            'reader',
        );
    });
});

const item = (key: string, name: string): CanonicalItem => ({
    kind: 'canonical',
    key,
    id: key as ItemId,
    name,
    pgn: '',
    plan: { mode: 'read', side: 'white' },
    allowExport: false,
});
const first = item('k1', 'Problem 307');
const second = item('k2', 'Problem 308');
const idle: Request = {
    status: RequestStatus.NotSent,
    onStart: vi.fn(),
    onSuccess: vi.fn(),
    onFailure: vi.fn(),
    reset: vi.fn(),
    isLoading: () => false,
    isSent: () => false,
    isFailure: () => false,
};
const timer: Timer = {
    isRunning: false,
    isPaused: false,
    clock: { kind: 'idle' },
    timerSeconds: 0,
    onStart: vi.fn(),
    onPause: vi.fn(),
    onToggle: vi.fn(),
    onClear: vi.fn(),
    showTask: false,
    setShowTask: vi.fn(),
    getClock: () => ({ kind: 'idle' }),
    setClock: vi.fn().mockResolvedValue(undefined),
    reconcile: vi.fn().mockResolvedValue({ kind: 'idle' }),
    getLabel: () => '0:00',
};
const theme = createTheme({ cssVariables: true, colorSchemes: { light: true, dark: true } });

function readyOn(
    mapping: BookMapping,
    options: {
        course?: Course;
        copyPgn?: string;
        exportAllowed?: boolean;
        mode?: StudyMode;
        lesson?: { pgn: string; side: 'white' | 'black' };
    } = {},
) {
    const { course, copyPgn, lesson } = options;
    const initialMode: StudyMode = options.mode ?? { kind: lesson ? 'lesson' : 'read' };
    const book = course
        ? courseBook(course)
        : {
              title: 'Polgar',
              chapters: [{ name: 'Problems', items: [first, second] }],
              skipped: 0,
          };
    const session = {
        task: { id: 'task-1', name: 'Polgar', counts: { '1500-1600': 10 }, startCount: 0 },
        cohort: '1500-1600',
        currentCount: 0,
        totalCount: 10,
        mapping,
        done: new Set<string>(),
        historyStatus: 'complete' as const,
        timer: { kind: 'attached', pausedBy: 'nobody' },
        markItemDone: vi.fn().mockResolvedValue(undefined),
        undoMark: vi.fn().mockResolvedValue(undefined),
        canUndo: false,
    } as unknown as StudySessionState;
    mocks.useStudy.mockImplementation(() => {
        const [current, setCurrent] = useState(book.chapters[0].items[0]);
        const [mode, setMode] = useState(initialMode);
        return {
            status: 'ready',
            session,
            book,
            current,
            select: (item: StudyItem) => {
                setCurrent(item);
                return true;
            },
            canLeaveBoard: () => true,
            showSavedChapter: mocks.showSavedChapter,
            bookMode: mode.kind === 'book',
            setMode: (_item: StudyItem, next: StudyMode['kind']) => {
                setMode(resolveMode(initialMode, next));
                return true;
            },
            workedOn: new Set(),
            pendingEdits: false,
            onBoardUnsaved: vi.fn(),
            copyRequest: idle,
            board: {
                key: `${current.key}:${mode.kind}`,
                pgn: lesson?.pgn ?? copyPgn ?? '',
                latestPgn: () => lesson?.pgn ?? copyPgn ?? '',
                mode,
                chapterMode:
                    initialMode.kind === 'solve' && initialMode.playBothSides
                        ? 'memorize'
                        : initialMode.kind,
                orientation: lesson?.side ?? 'white',
                context: copyPgn ? { game: { id: 'personal-copy' } } : {},
                disableExport: !options.exportAllowed,
            },
            setStudyBoardMounted: mocks.setStudyBoardMounted,
            onBoardInitialize: vi.fn(),
        };
    });
    renderWithIntl(
        <ThemeProvider theme={theme}>
            <TimerContext.Provider value={timer}>
                <StudyPage source={TASK} />
            </TimerContext.Provider>
        </ThemeProvider>,
    );
    return session;
}

describe('StudyPage: course overview navigation', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset().mockReturnValue({ status: 'ready', current: first });
        mocks.setStudyBoardMounted.mockClear();
    });
    afterEach(cleanup);

    it('passes the card destination to Contents and preserves its cohort on a chapter link', () => {
        mocks.searchParams = new URLSearchParams({
            view: 'contents',
            cohort: '1000-1100',
            resume: 'k2',
        });
        renderWithIntl(<StudyPage source={TASK} />);
        expect(mocks.useStudy).toHaveBeenCalledWith(
            { ...TASK, cohort: '1000-1100' },
            'k2',
            false,
            'contents',
        );
        const overview = screen.getByTestId('course-overview');
        const href = new URL((overview as HTMLAnchorElement).href);
        expect(href.pathname).toBe('/study/task-1');
        expect(Object.fromEntries(href.searchParams)).toEqual({
            cohort: '1000-1100',
            item: 'key/1',
        });
        expect(mocks.setStudyBoardMounted).not.toHaveBeenCalled();
    });

    it('shows the cover, introduction and management link before the owner adds a chapter', () => {
        const empty = {
            type: CourseType.Member,
            id: 'student.empty',
            owner: 'student',
            name: 'My empty course',
            coverUrl: '/example-cover.png',
            about: [{ key: 'introduction', text: 'Count the pawns before you move.' }],
        };
        mocks.useStudy.mockReturnValue({
            status: 'empty',
            book: { title: empty.name, skipped: 0, chapters: [] },
            courses: [empty],
        });
        renderWithIntl(
            <StudyPage source={{ kind: 'course', courseType: empty.type, courseId: empty.id }} />,
        );
        expect(screen.getByText('This course has no chapters yet.')).toBeVisible();
        expect(screen.getByText('Count the pawns before you move.')).toBeVisible();
        expect(screen.getByRole('presentation')).toHaveAttribute('src', '/example-cover.png');
        expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/student.empty/manage',
        );
    });

    it('shows and manages the same assigned part on empty multipart Contents', () => {
        mocks.searchParams = new URLSearchParams({ view: 'contents' });
        const courses = ['first', 'second'].map((id) => ({
            type: CourseType.Member,
            id: 'student.' + id,
            owner: 'student',
            name: id,
            coverUrl: '/' + id + '.png',
            about: [{ key: 'introduction', text: id + ' guide' }],
        }));
        mocks.useStudy.mockReturnValue({
            status: 'empty',
            book: { title: 'Empty assignment', skipped: 0, chapters: [] },
            courses,
        });
        renderWithIntl(<StudyPage source={TASK} />);
        expect(screen.getByText('first guide')).toBeVisible();
        expect(screen.queryByText('second guide')).toBeNull();
        expect(screen.getByRole('presentation')).toHaveAttribute('src', '/first.png');
        expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/student.first/manage?task=task-1',
        );
    });

    it('opens a standalone course at its contents and links directly to its reader', () => {
        renderWithIntl(
            <StudyPage source={{ kind: 'course', courseType: 'MEMBER', courseId: 'personal' }} />,
        );
        const link = screen.getByTestId('course-overview');
        expect(link).toHaveAttribute('href', '/study/course/MEMBER/personal?item=key%2F1');
    });

    it.each([
        { admin: true, done: [], destination: 'part-1' },
        { admin: true, done: [first.key, second.key], destination: 'part-1' },
        { admin: false, done: [], destination: undefined },
    ])(
        'opens the course-wide manager regardless of the next chapter or completion: %o',
        ({ admin, done, destination }) => {
            mocks.searchParams = new URLSearchParams({ view: 'manage', resume: second.key });
            mocks.user.isAdmin = admin;
            mocks.router.replace.mockReset();
            const courses = ['part-1', 'part-2'].map((id) => ({
                type: CourseType.Study,
                id,
                owner: 'staff',
            }));
            mocks.useStudy.mockReturnValue({
                status: 'ready',
                courses,
                current: second,
                book: {
                    chapters: [
                        { course: courses[0], items: [first] },
                        { course: courses[1], items: [second] },
                    ],
                },
                session: { done: new Set(done) },
            });
            renderWithIntl(<StudyPage source={TASK} />);
            if (destination)
                expect(mocks.router.replace).toHaveBeenCalledWith(
                    `/study/course/STUDY/${destination}/manage?task=task-1`,
                );
            else {
                expect(mocks.router.replace).not.toHaveBeenCalled();
                expect(screen.getByTestId('course-overview')).toBeVisible();
            }
        },
    );

    it('links the catalog title back to the course overview in the same cohort', () => {
        mocks.searchParams = new URLSearchParams({
            item: 'k1',
            cohort: '1000-1100',
        });
        readyOn({ mapped: false, startCount: 0, unit: '' });
        const link = screen.getByRole<HTMLAnchorElement>('link', { name: 'Polgar' });
        const href = new URL(link.href);
        expect(href.pathname).toBe('/study/task-1');
        expect(Object.fromEntries(href.searchParams)).toEqual({
            view: 'contents',
            cohort: '1000-1100',
            resume: 'k1',
        });
    });
});

describe('StudyPage: editing a chapter', () => {
    const [section] = polgarPart1.chapters ?? [];
    const dojoCourse = {
        ...polgarPart1,
        owner: 'staff',
        chapters: [{ ...section, modules: section.modules.slice(0, 2) }],
    };
    const memberCourse = {
        ...dojoCourse,
        type: CourseType.Member,
        owner: 'student',
        id: 'student.games',
    };
    const mapping = { mapped: false, startCount: 0, unit: '' };
    const titleField = () => screen.findByRole('textbox', { name: 'Chapter name' });
    const pencil = () => screen.getByRole('button', { name: 'Edit chapter' });
    const done = () => screen.getByRole('button', { name: 'Done' });

    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.user.isAdmin = false;
        mocks.user.subscriptionStatus = SubscriptionStatus.Subscribed;
        mocks.getCourse.mockReset().mockResolvedValue({ data: { course: memberCourse } });
        mocks.setCourse.mockReset().mockImplementation((body) => Promise.resolve({ data: body }));
        mocks.setStudyBoardMounted.mockClear();
        mocks.showSavedChapter.mockClear();
        mocks.guard.mockClear();
        mocks.router.push.mockClear();
    });
    afterEach(cleanup);

    it('toggles in place for an owner without posting progress or navigating', async () => {
        const location = window.location.href;
        const session = readyOn(mapping, { course: memberCourse });
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(true);
        fireEvent.click(pencil());
        expect(await titleField()).toHaveValue('Problem 307');
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(false);
        fireEvent.click(done());
        await screen.findByRole('button', { name: 'Edit chapter' });
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(true);
        expect(window.location.href).toBe(location);
        expect(session.markItemDone).not.toHaveBeenCalled();
    });

    it('shows the saved chapter before reopening the annotated copy', async () => {
        const copyPgn = '1. d4 { My personal note } *';
        readyOn(mapping, { course: memberCourse, copyPgn });
        expect(mocks.boardPgn).toHaveBeenLastCalledWith(copyPgn);
        fireEvent.click(pencil());
        await titleField();
        fireEvent.click(done());
        await screen.findByRole('button', { name: 'Open your copy' });
        const saved = mocks.showSavedChapter.mock.lastCall?.[0];
        expect(saved?.key).toBe(courseBook(memberCourse).chapters[0].items[0].key);
        expect(mocks.boardPgn).toHaveBeenLastCalledWith(saved?.pgn);
        expect(screen.queryByTestId('study-your-copy')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Open your copy' }));
        expect(mocks.boardPgn).toHaveBeenLastCalledWith(copyPgn);
    });

    it('shows the saved Book chapter before reopening the annotated copy', async () => {
        const course = { ...memberCourse, defaultMode: 'book' };
        mocks.getCourse.mockResolvedValue({ data: { course } });
        readyOn(mapping, { course, copyPgn: '1. d4 { My note } *', mode: { kind: 'book' } });
        expect(screen.getByRole('button', { name: '1. d4' })).toBeVisible();
        fireEvent.click(pencil());
        await titleField();
        fireEvent.click(done());
        const openCopy = await screen.findByRole('button', { name: 'Open your copy' });
        expect(screen.queryByRole('button', { name: '1. e4' })).toBeInTheDocument();
        fireEvent.click(openCopy);
        expect(screen.getByRole('button', { name: '1. d4' })).toBeVisible();
    });

    it('waits for the previous chapter to save before editing the chosen chapter', async () => {
        let acknowledge: () => void = () => {
            throw new Error('Save never started');
        };
        mocks.setCourse.mockImplementationOnce(
            (body: Course) =>
                new Promise((resolve) => {
                    acknowledge = () => resolve({ data: body });
                }),
        );
        readyOn(mapping, { course: memberCourse });
        fireEvent.click(pencil());
        const title = await titleField();
        fireEvent.change(title, { target: { value: 'Development' } });
        fireEvent.blur(title);
        fireEvent.click(screen.getAllByTestId('study-item')[1]);
        await waitFor(() => expect(mocks.setCourse).toHaveBeenCalledTimes(1));
        expect(readCourse(mocks.setCourse.mock.calls[0][0]).sections[0].items[0].title).toBe(
            'Development',
        );
        expect(title).toHaveValue('Development');
        act(() => {
            acknowledge();
        });
        await waitFor(() =>
            expect(screen.getByRole('textbox', { name: 'Chapter name' })).toHaveValue(
                'Problem 308',
            ),
        );
        expect(mocks.guard).toHaveBeenLastCalledWith(false);
    });

    async function openMemberReader(id: string, settings: Partial<Course> = {}) {
        mocks.searchParams.set('view', 'read');
        const course = { ...memberCourse, ...settings, id };
        mocks.getCourse.mockResolvedValue({ data: { course } });
        const { useStudy } = await vi.importActual<
            typeof import('@/components/profile/trainingPlan/study/useStudy')
        >('@/components/profile/trainingPlan/study/useStudy');
        mocks.useStudy.mockImplementation(useStudy);
        renderWithIntl(
            <ThemeProvider theme={theme}>
                <TimerControlsContext.Provider value={timer}>
                    <TimerContext.Provider value={timer}>
                        <Link href='/games'>My games</Link>
                        <StudyPage
                            source={{
                                kind: 'course',
                                courseType: course.type,
                                courseId: course.id,
                            }}
                        />
                    </TimerContext.Provider>
                </TimerControlsContext.Provider>
            </ThemeProvider>,
        );
        await screen.findByRole('button', { name: 'Edit chapter' });
        expect(await screen.findByTestId('study-panel')).toBeVisible();
        return course;
    }

    it.each([
        { edit: false, offersRead: true },
        { edit: true, offersRead: true },
        { edit: false, offersRead: false },
        { edit: true, offersRead: false },
    ])(
        'returns to authored Book after the editor (saved $edit, Read offered $offersRead)',
        async ({ edit, offersRead }) => {
            await openMemberReader(`student.book-${edit}-${offersRead}`, {
                defaultMode: 'book',
                offeredModes: offersRead ? ['read'] : [],
            });
            expect(screen.getByRole('button', { name: 'Book settings' })).toBeVisible();
            fireEvent.click(pencil());
            const title = await titleField();
            if (edit) {
                fireEvent.change(title, { target: { value: 'Renamed' } });
                fireEvent.blur(title);
            }
            fireEvent.click(done());
            await screen.findByRole('button', { name: 'Edit chapter' });
            expect(screen.queryByRole('button', { name: 'Book settings' })).toBeInTheDocument();
            expect(mocks.setCourse).toHaveBeenCalledTimes(edit ? 1 : 0);
            if (offersRead) {
                expect(screen.getByTestId('study-mode-book')).toHaveAttribute(
                    'aria-pressed',
                    'true',
                );
            } else {
                expect(screen.queryByTestId('study-mode-switch')).toBeNull();
            }
        },
    );

    it('returns to Read after editing a practice chapter when Read is offered', async () => {
        await openMemberReader('student.lesson-preview', { defaultMode: 'lesson' });
        expect(screen.getByTestId('study-mode-lesson')).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(pencil());
        await titleField();
        fireEvent.click(done());
        await screen.findByRole('button', { name: 'Edit chapter' });
        expect(screen.getByTestId('study-mode-read')).toHaveAttribute('aria-pressed', 'true');
    });

    it('leaves the reader when the store drops its course', async () => {
        const course = await openMemberReader('student.drop-clean');
        const missing = Object.assign(new Error('Course not found'), {
            isAxiosError: true,
            response: { status: 404 },
        });
        mocks.getCourse.mockRejectedValue(missing);
        await act(async () => {
            await expect(courseStore.refresh({ getCourse: mocks.getCourse }, course)).rejects.toBe(
                missing,
            );
        });
        expect(await screen.findByText('Error: Course not found')).toBeVisible();
        expect(screen.queryByTestId('study-catalog')).toBeNull();
    });

    it('warns before navigation and preserves edits when a save reports a deleted course', async () => {
        window.history.replaceState(null, '', '/study/course/MEMBER/student.drop-dirty');
        await openMemberReader('student.drop-dirty');
        fireEvent.click(pencil());
        const title = await titleField();
        const missing = { isAxiosError: true, response: { status: 404 } };
        mocks.getCourse.mockRejectedValue(missing);
        mocks.setCourse.mockRejectedValue(missing);
        fireEvent.change(title, { target: { value: 'Local name' } });
        fireEvent.blur(title);
        fireEvent.click(screen.getAllByTestId('study-item')[1]);
        expect(await screen.findByText('This course no longer exists')).toBeVisible();
        expect(title).toHaveValue('Local name');
        expect(screen.getAllByTestId('study-item')[0]).toHaveClass('Mui-selected');
        expect(mocks.guard).toHaveBeenLastCalledWith(true);
        const gamesLink = screen.getByRole('link', { name: 'My games' });
        const nativeClick = vi.fn((event: MouseEvent) => event.preventDefault());
        gamesLink.addEventListener('click', nativeClick);
        fireEvent.click(gamesLink, { ctrlKey: true });
        fireEvent.click(gamesLink, { button: 1 });
        expect(nativeClick).toHaveBeenCalledTimes(2);
        expect(mocks.router.push).not.toHaveBeenCalled();
        expect(fireEvent.click(gamesLink)).toBe(false);
        expect(mocks.router.push).toHaveBeenCalledWith('/games');
    });

    it('selects the requested chapter while the course is still opening', async () => {
        mocks.getCourse.mockReturnValue(new Promise(() => undefined));
        readyOn(mapping, { course: memberCourse });
        fireEvent.click(pencil());
        expect(screen.getByTestId('loading')).toBeVisible();
        fireEvent.click(screen.getAllByTestId('study-item')[1]);
        await waitFor(() =>
            expect(screen.getAllByTestId('study-item')[1]).toHaveClass('Mui-selected'),
        );
    });

    it('opens a management link directly for a Dojo admin', async () => {
        mocks.user.isAdmin = true;
        mocks.getCourse.mockResolvedValue({ data: { course: dojoCourse } });
        const key = courseBook(dojoCourse).chapters[0].items[0].key;
        mocks.searchParams = new URLSearchParams({ item: key, edit: '1' });
        readyOn(mapping, { course: dojoCourse });
        expect(await titleField()).toHaveValue('Problem 307');
        expect(mocks.setStudyBoardMounted).not.toHaveBeenCalled();
    });

    it('can enter the editor from a running lesson', async () => {
        readyOn(mapping, {
            course: memberCourse,
            lesson: { side: 'white', pgn: '{Start here.} 1. e4 e5 *' },
        });
        fireEvent.click(await screen.findByRole('button', { name: 'Start lesson' }));
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(true);
        fireEvent.click(pencil());
        expect(await titleField()).toHaveValue('Problem 307');
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(false);
    });

    it('leaves other readers in reading mode even with an edit link', () => {
        const key = courseBook(dojoCourse).chapters[0].items[0].key;
        mocks.searchParams = new URLSearchParams({ item: key, edit: '1' });
        readyOn(mapping, { course: dojoCourse });
        expect(screen.getByTestId('study-panel')).toBeVisible();
        expect(screen.queryByRole('button', { name: /edit/i })).toBeNull();
    });

    it('does not edit a fallback chapter for an obsolete management link', () => {
        mocks.searchParams = new URLSearchParams({ item: 'removed', edit: '1' });
        readyOn(mapping, { course: memberCourse });
        expect(screen.getByTestId('study-panel')).toBeVisible();
        expect(pencil()).toBeVisible();
    });
});

describe('StudyPage: a malformed PGN', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it("shows the error in the board's place and lets the member open another item", async () => {
        const bad = { ...first, pgn: '[Event "A"]\n\n1. e4 (1. d4 e5 *' };
        const session = {
            task: { id: 'task-1', name: 'Games', counts: { '1500-1600': 10 }, startCount: 0 },
            cohort: '1500-1600',
            currentCount: 0,
            totalCount: 10,
            mapping: { mapped: false, startCount: 0, unit: '' },
            done: new Set<string>(),
            historyStatus: 'complete' as const,
            timer: { kind: 'attached', pausedBy: 'nobody' },
            markItemDone: vi.fn().mockResolvedValue(undefined),
            undoMark: vi.fn().mockResolvedValue(undefined),
            canUndo: false,
        } as unknown as StudySessionState;
        // Let the test select an item and check which one opens.
        mocks.useStudy.mockImplementation(() => {
            const [current, setCurrent] = useState<CanonicalItem>(bad);
            return {
                status: 'ready',
                setStudyBoardMounted: mocks.setStudyBoardMounted,
                session,
                book: { title: 'Games', chapters: [{ name: 'Games', items: [bad, second] }] },
                current,
                select: (item: CanonicalItem) => {
                    setCurrent(item);
                    return true;
                },
                setMode: () => true,
                workedOn: new Set(),
                pendingEdits: false,
                onBoardUnsaved: vi.fn(),
                copyRequest: idle,
                board: {
                    key: `${current.key}:read`,
                    pgn: current.pgn,
                    latestPgn: () => current.pgn,
                    mode: { kind: 'read' },
                    orientation: 'white',
                    context: {},
                    disableExport: true,
                },
                onBoardInitialize: vi.fn(),
            };
        });
        renderWithIntl(
            <ThemeProvider theme={theme}>
                <TimerContext.Provider value={timer}>
                    <StudyPage source={TASK} />
                </TimerContext.Provider>
            </ThemeProvider>,
        );
        await screen.findByText('Invalid PGN');
        expect(screen.queryByTestId('study-panel')).toBeNull();
        const rows = screen.getAllByTestId('study-item');
        expect(rows).toHaveLength(2);

        fireEvent.click(rows[1]);
        const panel = await screen.findByTestId('study-panel');
        expect(within(panel).getByText('Problem 308')).toBeVisible();
        expect(screen.queryByText('Invalid PGN')).toBeNull();
    });
});

describe('StudyPage: the catalog header', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('counts in the unit only for a workbook whose book maps onto its count', async () => {
        readyOn({ mapped: true, startCount: 0, unit: 'problems' });
        const mapped = await screen.findByTestId('study-catalog-progress');
        expect(mapped.textContent).toBe('0 of 2 problems');
        cleanup();

        readyOn({ mapped: false, startCount: 30, unit: 'pages' });
        const unmapped = await screen.findByTestId('study-catalog-progress');
        expect(unmapped.textContent).toBe('0 of 2 studied');
    });
});

describe('StudyPage: Done in read mode', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('records one mark without a dialog when Done is pressed twice on a book counted in pages', async () => {
        const session = readyOn({ mapped: false, startCount: 30, unit: 'pages' });
        const done = await screen.findByTestId('study-mark-done');
        fireEvent.click(done);
        fireEvent.click(done);
        await waitFor(() => expect(session.markItemDone).toHaveBeenCalledTimes(1));
        expect(vi.mocked(session.markItemDone).mock.calls).toEqual([[first, { stop: true }]]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('StudyPage: a puzzle the board solves', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('marks the item without stopping the clock, once', async () => {
        const session = readyOn(
            { mapped: true, startCount: 0, unit: 'problems' },
            { mode: { kind: 'solve', playBothSides: false } },
        );
        const solved = await screen.findByTestId('solve-complete');
        fireEvent.click(solved);
        fireEvent.click(solved);
        await waitFor(() => expect(session.markItemDone).toHaveBeenCalledTimes(1));
        expect(vi.mocked(session.markItemDone).mock.calls).toEqual([[first, undefined]]);
    });
});

describe('StudyPage: the engine in read mode', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
        mocks.board.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('is off until the row under the board turns it on, through the context alone', async () => {
        readyOn({ mapped: true, startCount: 0, unit: 'problems' });
        const toggle = await screen.findByTestId('study-engine-toggle');
        expect(mocks.board).toHaveBeenLastCalledWith({ enabled: false, disableEngine: undefined });
        expect(toggle).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(toggle);
        await waitFor(() =>
            expect(mocks.board).toHaveBeenLastCalledWith({
                enabled: true,
                disableEngine: undefined,
            }),
        );
        expect(screen.getByTestId('study-engine-toggle')).toHaveAttribute('aria-pressed', 'true');
    });
});

describe('StudyPage: the PGN a board loads', () => {
    beforeEach(() => {
        mocks.searchParams = new URLSearchParams();
        mocks.useStudy.mockReset();
        mocks.boardPgn.mockReset();
        mocks.solvePgn.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it("takes the hook's latest PGN at each mount and keeps it while the board lives", async () => {
        const latestPgn = vi.fn(() => '[Event "A"]\n\n1. e4 *');
        const session = {
            task: { id: 'task-1', name: 'Games', counts: { '1500-1600': 10 }, startCount: 0 },
            cohort: '1500-1600',
            currentCount: 0,
            totalCount: 10,
            mapping: { mapped: false, startCount: 0, unit: '' },
            done: new Set<string>(),
            historyStatus: 'complete' as const,
            timer: { kind: 'attached', pausedBy: 'nobody' },
            markItemDone: vi.fn().mockResolvedValue(undefined),
            undoMark: vi.fn().mockResolvedValue(undefined),
            canUndo: false,
        } as unknown as StudySessionState;
        // Switching modes must remount the board as it does on the page.
        mocks.useStudy.mockImplementation(() => {
            const [kind, setKind] = useState<StudyMode['kind']>('read');
            return {
                status: 'ready',
                setStudyBoardMounted: mocks.setStudyBoardMounted,
                session,
                book: { title: 'Games', chapters: [{ name: 'Games', items: [first, second] }] },
                current: first,
                select: () => true,
                setMode: (_item: StudyItem, next: StudyMode['kind']) => {
                    setKind(next);
                    return true;
                },
                workedOn: new Set(),
                pendingEdits: false,
                onBoardUnsaved: vi.fn(),
                copyRequest: idle,
                board: {
                    key: `k1:${kind}`,
                    pgn: '[Event "A"]\n\n*',
                    latestPgn,
                    mode: kind === 'read' ? { kind } : { kind, playBothSides: false },
                    orientation: 'white',
                    context: {},
                    disableExport: true,
                },
                onBoardInitialize: vi.fn(),
            };
        });
        renderWithIntl(
            <ThemeProvider theme={theme}>
                <TimerContext.Provider value={timer}>
                    <StudyPage source={TASK} />
                </TimerContext.Provider>
            </ThemeProvider>,
        );
        await screen.findByTestId('study-engine-toggle');
        expect(mocks.boardPgn).toHaveBeenLastCalledWith('[Event "A"]\n\n1. e4 *');

        latestPgn.mockReturnValue('[Event "A"]\n\n1. e4 e5 *');
        fireEvent.click(screen.getByTestId('study-engine-toggle'));
        await waitFor(() => expect(mocks.boardPgn).toHaveBeenCalledTimes(2));
        expect(mocks.boardPgn).toHaveBeenLastCalledWith('[Event "A"]\n\n1. e4 *');

        fireEvent.click(screen.getByTestId('study-mode-solve'));
        await waitFor(() =>
            expect(mocks.solvePgn).toHaveBeenLastCalledWith('[Event "A"]\n\n1. e4 e5 *'),
        );

        latestPgn.mockReturnValue('[Event "A"]\n\n1. e4 e5 2. Nf3 *');
        fireEvent.click(screen.getByTestId('study-mode-read'));
        await waitFor(() =>
            expect(mocks.boardPgn).toHaveBeenLastCalledWith('[Event "A"]\n\n1. e4 e5 2. Nf3 *'),
        );
    });

    it('names the side to move at the start of a puzzle before the board reports it', async () => {
        const puzzle =
            '[Event "Mate in one"]\n[FEN "r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1"]\n[SetUp "1"]\n\n1... Ra1# *';
        const session = {
            timer: { kind: 'attached', pausedBy: 'nobody' },
            task: { id: 'task-1', name: 'Puzzles', counts: { '1500-1600': 10 }, startCount: 0 },
            cohort: '1500-1600',
            currentCount: 0,
            totalCount: 10,
            mapping: { mapped: false, startCount: 0, unit: '' },
            done: new Set<string>(),
            historyStatus: 'complete' as const,
            markItemDone: vi.fn().mockResolvedValue(undefined),
            undoMark: vi.fn().mockResolvedValue(undefined),
            canUndo: false,
        } as unknown as StudySessionState;
        mocks.useStudy.mockReturnValue({
            status: 'ready',
            setStudyBoardMounted: mocks.setStudyBoardMounted,
            session,
            book: { title: 'Puzzles', chapters: [{ name: 'Puzzles', items: [first] }] },
            current: first,
            select: () => true,
            setMode: () => true,
            workedOn: new Set(),
            pendingEdits: false,
            onBoardUnsaved: vi.fn(),
            copyRequest: idle,
            board: {
                key: 'k1:solve',
                pgn: puzzle,
                latestPgn: () => puzzle,
                mode: { kind: 'solve', playBothSides: true },
                orientation: 'white',
                context: {},
                disableExport: true,
            },
            onBoardInitialize: vi.fn(),
        });
        renderWithIntl(
            <ThemeProvider theme={theme}>
                <TimerContext.Provider value={timer}>
                    <StudyPage source={TASK} />
                </TimerContext.Provider>
            </ThemeProvider>,
        );
        expect(await screen.findByText('Black to move')).toBeTruthy();
        expect(mocks.solvePgn).toHaveBeenLastCalledWith(puzzle);
    });
});

describe('StudyPage: offered modes', () => {
    afterEach(cleanup);
    const mapping = { mapped: false, startCount: 0, unit: '' };
    const pgn =
        '[Event "Position"]\n[FEN "r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 22"]\n[SetUp "1"]\n\n22... Ra1# *';

    it('reads, marks and leaves a chapter through the same mode switch in Book', async () => {
        const session = readyOn(mapping, {
            course: { ...polgarPart1, defaultMode: 'read', offeredModes: ['solve', 'book'] },
            copyPgn: '1. e4 {Pressure on the centre.} e5 *',
        });
        const book = () => screen.getByRole('button', { name: 'Book' });
        const read = () => screen.getByTestId('study-mode-read');
        const settings = () => screen.queryByRole('button', { name: 'Book settings' });
        expect(settings()).toBeNull();
        fireEvent.click(book());
        expect(settings()).toBeVisible();
        expect(book()).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('Pressure on the centre.')).toBeVisible();
        expect(screen.queryByTestId('pgn-text')).toBeNull();
        fireEvent.click(screen.getByTestId('study-start-timer'));
        expect(timer.onStart).toHaveBeenCalledWith('task-1');
        fireEvent.click(screen.getByTestId('study-mark-done'));
        await waitFor(() => expect(session.markItemDone).toHaveBeenCalledOnce());
        session.canUndo = true;
        fireEvent.click(screen.getByTestId('study-mode-solve'));
        expect(screen.getByTestId('study-solve-card')).toBeVisible();
        expect(settings()).toBeNull();
        fireEvent.click(book());
        fireEvent.click(screen.getByTestId('study-undo-mark'));
        await waitFor(() => expect(session.undoMark).toHaveBeenCalledOnce());
        fireEvent.click(read());
        expect(screen.getByTestId('pgn-text')).toBeVisible();
        expect(read()).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(book());
        fireEvent.click(screen.getByTestId('study-mark-next'));
        expect(within(screen.getByTestId('study-panel')).getByText('Problem 308')).toBeVisible();
    });

    it.each(['native', 'focus'])(
        'keeps the %s fullscreen reader across chapter changes',
        async (screenMode) => {
            const [section] = polgarPart1.chapters ?? [];
            readyOn(mapping, {
                course: {
                    ...polgarPart1,
                    chapters: [{ ...section, modules: section.modules.slice(0, 3) }],
                    offeredModes: ['book'],
                },
                copyPgn: '1. e4 e5 *',
            });
            fireEvent.click(screen.getByTestId('study-mode-book'));
            const toggle = screen.getByRole('button', { name: 'Full screen' });
            const dialog = toggle.closest('dialog');
            const reader = dialog?.firstElementChild;
            if (!dialog || !reader) throw new Error('Missing Book reader');
            if (screenMode === 'native') {
                Object.defineProperty(document, 'fullscreenEnabled', {
                    configurable: true,
                    value: true,
                });
                Object.defineProperty(reader, 'requestFullscreen', {
                    value: () => {
                        Object.defineProperty(document, 'fullscreenElement', {
                            configurable: true,
                            value: reader,
                        });
                        document.dispatchEvent(new Event('fullscreenchange'));
                        return Promise.resolve();
                    },
                });
            } else {
                dialog.close = () => {
                    dialog.open = false;
                };
                dialog.showModal = () => {
                    dialog.open = true;
                };
            }
            try {
                fireEvent.click(toggle);
                await screen.findByRole('button', { name: 'Exit full screen' });
                for (const [control, chapter] of [
                    ['study-next', 'Problem 308'],
                    ['study-prev', 'Problem 307'],
                ]) {
                    fireEvent.click(screen.getByTestId(control));
                    expect(
                        within(screen.getByTestId('study-panel')).getByText(chapter),
                    ).toBeVisible();
                    expect(reader).toContainElement(screen.getByTestId('study-panel'));
                    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
                }
                fireEvent.click(screen.getAllByTestId('study-item')[2]);
                expect(
                    within(screen.getByTestId('study-panel')).getByText('Problem 309'),
                ).toBeVisible();
                expect(reader).toContainElement(
                    screen.getByRole('button', { name: 'Exit full screen' }),
                );
            } finally {
                Reflect.deleteProperty(document, 'fullscreenEnabled');
                Reflect.deleteProperty(document, 'fullscreenElement');
            }
        },
    );

    function openBookSettings() {
        fireEvent.click(screen.getByTestId('study-mode-book'));
        fireEvent.click(screen.getByRole('button', { name: 'Book settings' }));
        return within(screen.getByRole('dialog', { name: 'Book settings' }));
    }

    function resize(width: number) {
        act(() => happyDOM.setViewport({ width }));
    }

    function startBook(width: number) {
        const original = window.innerWidth;
        onTestFinished(() => {
            happyDOM.setViewport({ width: original });
            localStorage.removeItem('study.bookSettings');
        });
        resize(width);
        readyOn(mapping, {
            course: { ...polgarPart1, defaultMode: 'read', offeredModes: ['book'] },
            copyPgn: '1. e4 e5 *',
        });
        return openBookSettings();
    }

    it('adapts Book text size to the viewport even after other settings change', () => {
        const menu = startBook(390);
        const slider = menu.getByRole('slider');
        const article = screen.getByRole('article', { hidden: true });
        expect(slider).toHaveValue('16');
        fireEvent.click(menu.getByText('Compact'));
        fireEvent.click(menu.getByText('Narrow'));
        for (const [width, size] of [
            [768, 18],
            [1536, 18],
            [1920, 20],
            [2560, 24],
            [390, 16],
        ]) {
            resize(width);
            expect(slider).toHaveValue(String(size));
            expect(menu.getByText(`${size} px`)).toBeVisible();
            expect(getComputedStyle(article).fontSize).toBe(`${size}px`);
        }
    });

    it('keeps saved Book sizes including 16 until Reset restores automatic sizing', () => {
        localStorage.setItem(
            'study.bookSettings',
            JSON.stringify({ size: 16, spacing: 'compact', width: 'standard' }),
        );
        const menu = startBook(1920);
        const slider = menu.getByRole('slider', { name: 'Text size' });
        expect(slider).toHaveValue('16');
        expect(slider).toHaveAttribute('min', '12');
        expect(slider).toHaveAttribute('max', '32');
        fireEvent.change(slider, { target: { value: '27' } });
        expect(menu.getByText('27 px')).toBeVisible();
        fireEvent.keyDown(slider, { key: 'Escape' });
        fireEvent.click(screen.getByTestId('study-mode-read'));
        const reopened = openBookSettings();
        resize(2560);
        expect(reopened.getByRole('slider')).toHaveValue('27');
        fireEvent.click(reopened.getByText('Reset'));
        expect(reopened.getByRole('slider')).toHaveValue('24');
        resize(1536);
        expect(reopened.getByRole('slider')).toHaveValue('18');
    });

    it('shows the lesson line and enables Done in Book before practice when Read is off', async () => {
        readyOn(mapping, {
            course: { ...polgarPart1, defaultMode: 'lesson', offeredModes: ['book'] },
            lesson: { side: 'black', pgn: '[Event "Intro"]\n\n{Welcome} 1. e4 *' },
        });
        expect(screen.getByRole('button', { name: 'Start lesson' })).toBeVisible();
        fireEvent.click(screen.getByTestId('study-mode-book'));
        expect(screen.getByRole('button', { name: '1. e4' })).toBeVisible();
        expect(screen.getByTestId('study-mark-done')).toBeEnabled();
        expect(screen.queryByTestId('study-mode-read')).toBeNull();
        fireEvent.click(screen.getByTestId('study-mode-lesson'));
        fireEvent.click(screen.getByRole('button', { name: 'Start lesson' }));
        expect(await screen.findByText('Lesson complete')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Open in Read' })).toBeNull();
    });

    it('offers no mode switch in a read-only game collection', async () => {
        readyOn(mapping, {
            course: { ...polgarPart1, defaultMode: 'read', offeredModes: ['read'] },
        });
        expect(await screen.findByTestId('pgn-text')).toBeVisible();
        expect(screen.queryByTestId('study-mode-switch')).toBeNull();
    });

    it.each([
        { owner: 'student', isAdmin: false },
        { owner: 'author', isAdmin: true },
    ])(
        'lets the creator or admin copy a practice-only chapter before solving (%o)',
        async ({ owner, isAdmin }) => {
            mocks.user.isAdmin = isAdmin;
            const writeText = vi.fn().mockResolvedValue(undefined);
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText },
            });
            try {
                readyOn(mapping, {
                    course: { ...polgarPart1, owner, defaultMode: 'solve', offeredModes: [] },
                    mode: { kind: 'solve', playBothSides: false },
                    copyPgn: pgn,
                    exportAllowed: true,
                });
                fireEvent.click(await screen.findByRole('button', { name: 'Copy PGN' }));
                expect(writeText).toHaveBeenCalledWith(pgn);
                expect(await screen.findByText('Copied!')).toBeVisible();
            } finally {
                mocks.user.isAdmin = false;
            }
        },
    );

    it.each(['solve', 'give up'] as const)(
        'reveals the solution within Solve after the student chooses to %s',
        async (action) => {
            const session = readyOn(mapping, {
                course: { ...polgarPart1, defaultMode: 'solve', offeredModes: [] },
                mode: { kind: 'solve', playBothSides: false },
                copyPgn: pgn,
                exportAllowed: true,
            });
            expect(await screen.findByTestId('study-solve-card')).toBeVisible();
            expect(screen.queryByTestId('study-mode-switch')).toBeNull();
            expect(screen.queryByRole('button', { name: 'Show solution' })).toBeNull();
            expect(screen.queryByText(/Ra1#/)).toBeNull();
            expect(screen.queryByRole('button', { name: 'Copy PGN' })).toBeNull();
            fireEvent.click(
                action === 'solve'
                    ? screen.getByTestId('solve-complete')
                    : screen.getByRole('button', { name: 'Give up' }),
            );
            expect(screen.getByRole('button', { name: 'Copy PGN' })).toBeVisible();
            fireEvent.click(screen.getByRole('button', { name: 'Show solution' }));
            expect(screen.getByText('22... Ra1#')).toBeVisible();
            expect(screen.queryByTestId('pgn-text')).toBeNull();
            expect(session.markItemDone).toHaveBeenCalledTimes(action === 'solve' ? 1 : 0);
            if (action === 'give up') expect(screen.getByTestId('study-mark-done')).toBeDisabled();
        },
    );

    it.each([true, false])(
        'keeps a lesson playable and applies the course export decision (%s) on completion',
        async (exportAllowed) => {
            readyOn(mapping, {
                course: { ...polgarPart1, defaultMode: 'lesson', offeredModes: ['solve'] },
                lesson: { side: 'white', pgn: '[Event "Intro"]\n\n{Welcome} *' },
                exportAllowed,
            });
            const start = await screen.findByRole('button', { name: 'Start lesson' });
            expect(screen.queryByRole('button', { name: 'Copy PGN' })).toBeNull();
            fireEvent.click(start);
            expect(await screen.findByText('Lesson complete')).toBeVisible();
            expect(Boolean(screen.queryByRole('button', { name: 'Copy PGN' }))).toBe(exportAllowed);
            expect(screen.queryByTestId('study-mode-switch')).toBeNull();
            expect(screen.queryByRole('button', { name: 'Open in Read' })).toBeNull();
        },
    );
});

describe('StudyPage: playing a lesson', () => {
    afterEach(cleanup);
    const mapping = { mapped: false, startCount: 0, unit: '' };
    const space = { key: ' ', code: 'Space' };
    const button = (name: string) => screen.getByRole('button', { name });
    function spaceDown(target = document.body, options?: KeyboardEventInit) {
        const event = new KeyboardEvent('keydown', {
            ...space,
            bubbles: true,
            cancelable: true,
            ...options,
        });
        fireEvent(target, event);
        return event;
    }

    function ground() {
        const result = vi.mocked(Chessground).mock.results.at(-1);
        if (result?.type !== 'return') throw new Error('Chessground did not mount');
        return result.value.state;
    }
    function move(from: Key, to: Key) {
        act(() => {
            ground().movable.events.after?.(from, to, { premove: false });
        });
    }

    it('plays the annotated line, takes back an alternative and records one mark across replays', async () => {
        const session = readyOn(mapping, {
            lesson: {
                side: 'white',
                pgn: '[Event "Training"]\n\n{Start here.} 1. e4 {[%dojoHint Advance] Central space.} (1. d4 {Try the other pawn.}) e5 {Now develop.} 2. Nf3 *',
            },
        });
        expect(await screen.findByText('Start here.')).toBeVisible();
        expect(mocks.setStudyBoardMounted).toHaveBeenLastCalledWith(true);
        expect(screen.getByTestId('study-mark-done')).toBeDisabled();
        fireEvent.click(button('Start lesson'));
        fireEvent.click(button('Hint'));
        expect(screen.getByText('Advance')).toBeVisible();
        fireEvent.click(button('Show the move'));
        expect(ground().drawable.autoShapes).toContainEqual({
            orig: 'e2',
            dest: 'e4',
            brush: 'green',
        });

        move('d2', 'd4');
        expect(screen.getByText('Try the other pawn.')).toBeVisible();
        expect(ground().pieces.has('d4')).toBe(true);
        expect(ground().movable.color).toBeUndefined();
        fireEvent.click(button('Try again'));
        expect(ground().pieces.has('d2')).toBe(true);
        move('e2', 'e4');
        fireEvent.click(button('Continue'));
        expect(ground().pieces.has('e5')).toBe(true);
        fireEvent.click(button('Continue'));
        expect(screen.getByText('Now develop.')).toBeVisible();
        expect(screen.getByText('Central space.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Hint' })).toBeNull();
        move('g1', 'f3');

        expect(await screen.findByText('Lesson complete')).toBeVisible();
        expect(session.markItemDone).toHaveBeenCalledExactlyOnceWith(first, undefined);
        expect(button('Next chapter')).toBeEnabled();
        expect(button('Open in Read')).toBeEnabled();
        fireEvent.click(button('Play again'));
        fireEvent.click(button('Start lesson'));
        move('e2', 'e4');
        fireEvent.click(button('Continue'));
        fireEvent.click(button('Continue'));
        move('g1', 'f3');
        expect(button('Play again')).toBeVisible();
        expect(session.markItemDone).toHaveBeenCalledTimes(1);
    });

    it('continues once per Space press without scrolling or revealing the next move', async () => {
        readyOn(mapping, {
            lesson: {
                side: 'white',
                pgn: '1. e4 {Central space.} e5 {Now develop.} 2. Nf3 {[%dojoHint Knight]} *',
            },
        });
        await screen.findByText('White to move');
        move('e2', 'e4');
        expect(button('Continue')).toBeEnabled();
        expect(spaceDown().defaultPrevented).toBe(true);
        expect(ground().pieces.has('e5')).toBe(true);
        expect(screen.getByText('Now develop.')).toBeVisible();
        expect(spaceDown(document.body, { repeat: true }).defaultPrevented).toBe(true);
        expect(button('Continue')).toBeEnabled();
        const input = render(<input />).getByRole('textbox');
        expect(spaceDown(input, { repeat: true }).defaultPrevented).toBe(false);
        fireEvent.keyUp(document.body, space);

        expect(spaceDown().defaultPrevented).toBe(true);
        expect(screen.getByText('White to move')).toBeVisible();
        expect(spaceDown(document.body, { repeat: true }).defaultPrevented).toBe(true);
        fireEvent.keyUp(document.body, space);

        expect(spaceDown().defaultPrevented).toBe(false);
        expect(ground().movable.color).toBe('white');
        expect(ground().drawable.autoShapes).toEqual([]);
        expect(button('Hint')).toBeEnabled();
        expect(screen.queryByText('Knight')).toBeNull();
    });

    it('leaves Space to controls, dialogs, shortcuts and other reader modes', async () => {
        readyOn(mapping, { lesson: { side: 'white', pgn: '1. e4 {Central space.} e5 *' } });
        await screen.findByText('White to move');
        move('e2', 'e4');
        const read = screen.getByTestId('study-mode-read');
        const input = render(<input />).getByRole('textbox');
        expect(spaceDown(input).defaultPrevented).toBe(false);
        expect(spaceDown(read).defaultPrevented).toBe(false);
        expect(spaceDown(button('Continue')).defaultPrevented).toBe(false);
        expect(spaceDown(document.body, { shiftKey: true }).defaultPrevented).toBe(false);
        const handled = new KeyboardEvent('keydown', { ...space, bubbles: true, cancelable: true });
        handled.preventDefault();
        fireEvent(document.body, handled);
        const dialog = render(<dialog open />);
        expect(spaceDown().defaultPrevented).toBe(false);
        dialog.unmount();
        expect(button('Continue')).toBeEnabled();
        expect(ground().pieces.has('e5')).toBe(false);

        fireEvent.click(read);
        expect(screen.getByTestId('pgn-text')).toBeVisible();
        expect(spaceDown().defaultPrevented).toBe(false);
    });

    it('faces Black, plays White automatically and restores an unannotated wrong move', async () => {
        readyOn(mapping, { lesson: { side: 'black', pgn: '1. e4 e5 *' } });
        expect(spaceDown().defaultPrevented).toBe(false);
        expect(ground().pieces.has('e4')).toBe(false);
        expect(await screen.findByText('Black to move')).toBeVisible();
        expect(ground().orientation).toBe('black');
        expect(ground().pieces.has('e4')).toBe(true);
        move('d7', 'd5');
        expect(screen.getByText('Not that one. Try again.')).toBeVisible();
        await waitFor(() => expect(ground().pieces.has('d7')).toBe(true));
        expect(ground().movable.color).toBe('black');
        move('e7', 'e5');
        expect(screen.getByText('Lesson complete')).toBeVisible();
    });
});
