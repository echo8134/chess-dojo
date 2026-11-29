'use client';

import { RequestSnackbar, useRequest } from '@/api/Request';
import PurchaseCoursePage from '@/app/[locale]/(scoreboard)/courses/[type]/[id]/[chapter]/[module]/PurchaseCoursePage';
import { useAuth, useFreeTier } from '@/auth/Auth';
import { toColor } from '@/board/Board';
import PgnBoard, { PgnBoardSlots } from '@/board/pgn/PgnBoard';
import { CustomUnderboardTab } from '@/board/pgn/boardTools/underboard/underboardTabs';
import { EngineControlContext } from '@/board/pgn/pgnText/engine/EngineControl';
import { isStaticVideoPage } from '@/coep/staticVideoPages';
import { Link } from '@/components/navigation/Link';
import { LessonBoard } from '@/components/profile/trainingPlan/study/LessonBoard';
import { PracticeLayout } from '@/components/profile/trainingPlan/study/PracticeLayout';
import { SolveBoard, SolveStatus } from '@/components/profile/trainingPlan/study/SolveBoard';
import type { SolveReview } from '@/components/profile/trainingPlan/study/SolveCard';
import { StudyBoardActions } from '@/components/profile/trainingPlan/study/StudyBoardActions';
import { StudyCatalog } from '@/components/profile/trainingPlan/study/StudyCatalog';
import { StudyLayout } from '@/components/profile/trainingPlan/study/StudyLayout';
import {
    PracticeStatus,
    StudyPanel,
    StudyPanelProps,
} from '@/components/profile/trainingPlan/study/StudyPanel';
import { chapterOf, StudyItem } from '@/components/profile/trainingPlan/study/book';
import { BookView } from '@/components/profile/trainingPlan/study/bookview/BookView';
import { canEditCourse, ItemView } from '@/components/profile/trainingPlan/study/courseEditor';
import {
    ChapterEditorHandle,
    ChapterEditorPane,
} from '@/components/profile/trainingPlan/study/edit/ChapterEditorPane';
import { hasMilestonePath } from '@/components/profile/trainingPlan/study/milestoneModel';
import { taskTitle } from '@/components/profile/trainingPlan/study/selectors';
import {
    StudyBoard,
    StudyMode,
    StudyReady,
    StudySource,
    useStudy,
} from '@/components/profile/trainingPlan/study/useStudy';
import { GameContext } from '@/context/useGame';
import { isCourseAuthorOrAdmin } from '@/database/course';
import PgnErrorBoundary from '@/games/view/PgnErrorBoundary';
import { useNextSearchParams } from '@/hooks/useNextSearchParams';
import LoadingPage from '@/loading/LoadingPage';
import { useLightMode } from '@/style/useLightMode';
import { Chess } from '@jackstenglein/chess';
import { MenuBook } from '@mui/icons-material';
import {
    Button,
    Card,
    Container,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    Theme,
    Typography,
    useMediaQuery,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useNavigationGuard } from 'next-navigation-guard';
import { useRouter } from 'next/navigation';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalStorage } from 'usehooks-ts';

const READER_TAB = 'reader';

const NO_DONE_MARKS = new Set<string>();

export function StudyPage({ source: routeSource }: { source: StudySource }) {
    const { user } = useAuth();
    const { searchParams } = useNextSearchParams();
    if (!user) {
        return <LoadingPage />;
    }
    // A different cohort in the URL opens its material in browse mode.
    // The member's own cohort opens a progress session.
    const cohort = searchParams.get('cohort');
    const source: StudySource =
        routeSource.kind === 'task' && cohort && cohort !== user.dojoCohort
            ? { ...routeSource, cohort }
            : routeSource;
    return <StudyContent source={source} />;
}

function StudyContent({ source }: { source: StudySource }) {
    const t = useTranslations('study');
    const { searchParams } = useNextSearchParams();
    const { user } = useAuth();
    const [editorDirty, setEditorDirty] = useState(false);
    const study = useStudy(source, searchParams.get('item'), editorDirty);
    const isFreeTier = useFreeTier();

    if (study.status === 'loading') {
        return <LoadingPage />;
    }
    if (study.status === 'error') {
        return (
            <Container sx={{ py: 5 }}>
                <Typography color='error'>{String(study.error)}</Typography>
            </Container>
        );
    }
    if (study.status === 'blocked') {
        return <PurchaseCoursePage course={study.course} isFreeTier={isFreeTier} />;
    }
    if (study.status === 'no-material' || study.status === 'empty') {
        return (
            <Container sx={{ py: 5 }}>
                <Stack spacing={2}>
                    <Typography variant='h5'>
                        {study.status === 'no-material'
                            ? taskTitle(study.task, user?.dojoCohort ?? '')
                            : study.book.title}
                    </Typography>
                    <Typography>
                        {study.status === 'no-material'
                            ? t('noMaterial')
                            : t('catalog.empty', { count: study.book.skipped })}
                    </Typography>
                    <Button
                        component={Link}
                        href='/profile?view=progress'
                        sx={{ alignSelf: 'flex-start' }}
                    >
                        {t('backToPlan')}
                    </Button>
                </Stack>
            </Container>
        );
    }
    return (
        <StudyReadyView
            study={study}
            editorDirty={editorDirty}
            onDirtyChange={setEditorDirty}
            startEditing={
                searchParams.get('edit') === '1' && searchParams.get('item') === study.current.key
            }
        />
    );
}

function StudyReadyView({
    study,
    startEditing,
    editorDirty,
    onDirtyChange,
}: {
    study: StudyReady;
    startEditing: boolean;
    editorDirty: boolean;
    onDirtyChange: (dirty: boolean) => void;
}) {
    const { user } = useAuth();
    const course = chapterOf(study.book, study.current)?.course;
    const editable = course && canEditCourse(user, course);
    const [editing, setEditing] = useState(startEditing && !!editable);
    const [savedPreview, setSavedPreview] = useState<ItemView>();
    const editorPane = useRef<ChapterEditorHandle>(null);
    const t = useTranslations('study');
    const tGuard = useTranslations('games.unsavedNavigationGuard');
    const tNav = useTranslations('navbar');
    const [blockedSelect, setBlockedSelect] = useState(false);
    const [catalogOpen, setCatalogOpen] = useLocalStorage('study.catalogOpen', true);
    const wide = useMediaQuery((theme: Theme) => theme.breakpoints.up('md'));
    const markRequest = useRequest();

    // The board's own guard only covers a saved game; until the copy exists, this page holds the edits.
    const guard = useNavigationGuard({ enabled: study.pendingEdits || editorDirty });
    const router = useRouter();
    useEffect(() => {
        if (!editorDirty) return;
        // Next's Link dispatches directly, bypassing the guarded router's push method.
        const guardLink = (event: MouseEvent) => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                event.shiftKey ||
                !(event.target instanceof Element)
            )
                return;
            const link = event.target.closest<HTMLAnchorElement>('a[href]');
            if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download'))
                return;
            const url = new URL(link.href);
            if (
                url.origin !== window.location.origin ||
                (url.pathname === window.location.pathname &&
                    url.search === window.location.search) ||
                isStaticVideoPage(url.pathname) !== isStaticVideoPage(window.location.pathname)
            )
                return;
            event.preventDefault();
            event.stopImmediatePropagation();
            router.push(url.pathname + url.search + url.hash);
        };
        document.addEventListener('click', guardLink, true);
        return () => document.removeEventListener('click', guardLink, true);
    }, [editorDirty, router]);
    useEffect(() => {
        if (!study.pendingEdits) return;
        const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [study.pendingEdits]);

    const { session, book, current, board, select } = study;
    const task = session?.task;
    const mapping = session?.mapping;
    const currentCount = session?.currentCount;
    const milestoneProgress = useMemo(
        () =>
            task && mapping && currentCount !== undefined
                ? { task, mapping, currentCount }
                : undefined,
        [task, mapping, currentCount],
    );
    const isDone = session?.done.has(current.key) ?? false;
    const hasCopy = Boolean(board?.context.game) && current.kind === 'canonical';
    const preview = savedPreview?.key === current.key && hasCopy ? savedPreview : undefined;
    const targetReached =
        session?.mapping.unit && session.currentCount >= session.totalCount
            ? session.totalCount - (session.task.startCount ?? 0)
            : undefined;

    const onSelect = async (item: StudyItem) => {
        if (item.key === current.key) return;
        if (editorPane.current && !(await editorPane.current.flush())) return;
        if (!select(item)) {
            setBlockedSelect(true);
        } else {
            setSavedPreview(undefined);
            if (editing) {
                const target = chapterOf(book, item)?.course;
                if (!target || !canEditCourse(user, target)) setEditing(false);
            }
        }
    };
    const startEdit = () => {
        if (study.setMode(current, 'read')) setEditing(true);
        else setBlockedSelect(true);
    };
    const finishEdit = (item?: ItemView) => {
        if (item) {
            study.showSavedChapter(item);
            setSavedPreview(hasCopy ? item : undefined);
        }
        setEditing(false);
        onDirtyChange(false);
        const url = new URL(window.location.href);
        if (url.searchParams.has('edit')) {
            url.searchParams.delete('edit');
            window.history.replaceState(window.history.state, '', url);
        }
    };
    const onSetMode = (kind: StudyMode['kind']) => {
        if (study.setMode(current, kind)) setSavedPreview(undefined);
        else setBlockedSelect(true);
    };
    // The hook marks the item as it was when Done was pressed, even if the member moves on
    // while the post or the count refresh is pending.
    const mark = (opts?: { stop: boolean }) => {
        if (!session) return;
        markRequest.onStart();
        session
            .markItemDone(current, opts)
            .then(() => markRequest.onSuccess(), markRequest.onFailure);
    };
    // Done ends the sitting on this game, so it stops the clock as well.
    const onMarkDone = () => {
        if (!markRequest.isLoading()) mark({ stop: true });
    };
    // An item already marked done gets no second post. The pane calls this once per board. The
    // board marked it, not the member, so the clock runs on into the next puzzle.
    const onSolveComplete = () => {
        if (!isDone) mark();
    };
    const onUndo = () => {
        if (!session || markRequest.isLoading()) return;
        markRequest.onStart();
        session.undoMark(current.key).then(() => markRequest.onSuccess(), markRequest.onFailure);
    };

    const panelProps: StudyPanelProps = {
        book,
        current,
        session,
        hasCopy: hasCopy && !preview,
        onOpenCopy: preview ? () => setSavedPreview(undefined) : undefined,
        isDone,
        isLesson: board?.isLesson,
        mark: session && { canUndo: session.canUndo, saving: markRequest.isLoading(), onUndo },
        onMarkDone,
        onSelect: (item) => void onSelect(item),
        onSetMode,
    };
    const renderPracticePanel = (status: PracticeStatus, solveReview?: SolveReview) => (
        <StudyPanel
            {...panelProps}
            status={status}
            solveReview={solveReview}
            practiceExport={
                board && !board.disableExport && course
                    ? { getPgn: board.latestPgn, beforeFinish: isCourseAuthorOrAdmin(user, course) }
                    : undefined
            }
        />
    );

    // The panel is the board's only right tab, so no tab strip shows.
    const rightTabs: CustomUnderboardTab[] = [
        {
            name: READER_TAB,
            tooltip: tNav('reader'),
            icon: <MenuBook />,
            element: <StudyPanel {...panelProps} />,
        },
    ];

    return (
        <>
            <StudyLayout
                catalog={(onCollapse, onNavigate) => (
                    <StudyCatalog
                        book={book}
                        current={current}
                        done={session?.done ?? NO_DONE_MARKS}
                        workedOn={study.workedOn}
                        historyStatus={session?.historyStatus ?? 'complete'}
                        browsing={!session}
                        taskProgress={milestoneProgress}
                        unit={session?.mapping.mapped ? session.mapping.unit : undefined}
                        targetReached={targetReached}
                        onEditChapter={
                            editable && !editing
                                ? () => {
                                      onNavigate?.();
                                      startEdit();
                                  }
                                : undefined
                        }
                        onFinishEditing={
                            editing && editable && onCollapse
                                ? () => {
                                      if (editorPane.current) void editorPane.current.finish();
                                      else finishEdit();
                                  }
                                : undefined
                        }
                        onSelect={(item) => {
                            onNavigate?.();
                            void onSelect(item);
                        }}
                        onCollapse={onCollapse}
                    />
                )}
                hasMilestones={hasMilestonePath(book)}
                catalogOpen={catalogOpen}
                onToggleCatalog={() => setCatalogOpen(!catalogOpen)}
            >
                {editing && editable ? (
                    <ChapterEditorPane
                        key={`${course.type}/${course.id}`}
                        ref={editorPane}
                        courseRef={course}
                        itemKey={current.key}
                        onClose={finishEdit}
                        onDirtyChange={onDirtyChange}
                        showDone={!wide || !catalogOpen}
                    />
                ) : !board ? (
                    <LoadingPage />
                ) : (
                    <PgnErrorBoundary
                        key={preview ? `${board.key}:course-preview` : board.key}
                        pgn={preview?.pgn ?? board.pgn}
                        disableExport={board.disableExport}
                    >
                        <StudyBoardVisit onChange={study.setStudyBoardMounted} />
                        {board.mode.kind === 'lesson' ? (
                            <LessonBoard
                                board={board}
                                panel={renderPracticePanel}
                                onComplete={onSolveComplete}
                            />
                        ) : board.mode.kind === 'solve' ? (
                            <SolvePane
                                board={board}
                                playBothSides={board.mode.playBothSides}
                                inlineSolution={
                                    current.kind === 'canonical' &&
                                    current.offeredModes !== undefined &&
                                    !current.offeredModes.includes('read')
                                }
                                panel={renderPracticePanel}
                                onComplete={onSolveComplete}
                            />
                        ) : board.mode.kind === 'book' ? (
                            <BookPane board={board} panel={panelProps} />
                        ) : (
                            <ReadPane
                                board={board}
                                preview={preview}
                                rightTabs={rightTabs}
                                onInitialize={study.onBoardInitialize}
                            />
                        )}
                    </PgnErrorBoundary>
                )}
            </StudyLayout>

            <RequestSnackbar request={study.copyRequest} />
            <RequestSnackbar request={markRequest} />

            <Dialog open={blockedSelect} onClose={() => setBlockedSelect(false)}>
                <DialogTitle>{t('session.savingTitle')}</DialogTitle>
                <DialogContent>
                    {study.copyRequest.isFailure()
                        ? t('session.unsavedBody')
                        : t('session.savingBody')}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setBlockedSelect(false)}>{tGuard('cancel')}</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={guard.active} onClose={guard.reject}>
                <DialogTitle>{tGuard('title')}</DialogTitle>
                <DialogContent>{tGuard('gameWarning')}</DialogContent>
                <DialogActions>
                    <Button onClick={guard.reject}>{tGuard('cancel')}</Button>
                    <Button color='error' onClick={guard.accept}>
                        {tGuard('leave')}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}

// Only a reading, puzzle or lesson board owns study time. The chapter editor replaces this subtree.
function StudyBoardVisit({ onChange }: { onChange: (mounted: boolean) => void }) {
    useEffect(() => {
        onChange(true);
        return () => onChange(false);
    }, [onChange]);
    return null;
}

function BookPane({ board, panel }: { board: StudyBoard; panel: StudyPanelProps }) {
    const light = useLightMode();
    const [pgn] = useState(board.latestPgn);
    return (
        <Card
            variant={light ? 'outlined' : 'elevation'}
            elevation={light ? undefined : 3}
            sx={{
                height: {
                    xs: 'max(400px, calc(100svh - var(--navbar-height, 64px) - 80px))',
                    md: 'max(400px, calc(100svh - var(--navbar-height, 64px) - 32px))',
                },
                display: 'flex',
                flexDirection: 'column',
                boxShadow: 'none',
            }}
        >
            <StudyPanel
                {...panel}
                bookContent={
                    <BookView
                        pgn={pgn}
                        orientation={board.orientation}
                        itemKey={panel.current.key}
                    />
                }
            />
        </Card>
    );
}

/** The row under the board, made once so a toggle does not change the board's context. */
const READ_SLOTS: PgnBoardSlots = { boardButtons: <StudyBoardActions /> };

/**
 * The move list board and its panel. The engine is off until the member turns it on from the
 * row under the board, and a new board starts off again. The engine state reaches the strip
 * through EngineControlContext alone, never through the board's props, so a toggle leaves the
 * board's context and the move list's scroll position untouched.
 */
function ReadPane({
    board,
    preview,
    rightTabs,
    onInitialize,
}: {
    board: StudyBoard;
    preview?: ItemView;
    rightTabs: CustomUnderboardTab[];
    onInitialize: StudyReady['onBoardInitialize'];
}) {
    const [pgn] = useState(() => preview?.pgn ?? board.latestPgn());
    const [engineOn, setEngineOn] = useState(false);
    const engineControl = useMemo(
        () => ({ enabled: engineOn, setEnabled: setEngineOn }),
        [engineOn],
    );

    return (
        <GameContext.Provider value={preview ? {} : board.context}>
            <EngineControlContext.Provider value={engineControl}>
                <PgnBoard
                    pgn={pgn}
                    startOrientation={preview?.plan.side ?? board.orientation}
                    onInitialize={preview ? undefined : onInitialize}
                    disableExport={board.disableExport}
                    showPlayerHeaders={false}
                    underboardTabs={[]}
                    rightTabs={rightTabs}
                    initialRightTab={READER_TAB}
                    allowMoveDeletion={!preview}
                    allowDeleteBefore={!preview}
                    slots={READ_SLOTS}
                />
            </EngineControlContext.Provider>
        </GameContext.Provider>
    );
}

/**
 * The solve board and its panel, sized with the read layout's rule so the two modes line
 * up with the catalog the same way. The status lives here, with the board it describes, so
 * a remount starts at the prompt.
 */
function SolvePane({
    board,
    playBothSides,
    inlineSolution,
    panel,
    onComplete,
}: {
    board: StudyBoard;
    playBothSides: boolean;
    inlineSolution: boolean;
    panel: (status: SolveStatus, review?: SolveReview) => ReactNode;
    onComplete: () => void;
}) {
    const [pgn] = useState(board.latestPgn);
    // The board reports the side to move once it mounts. Until then the PGN's start names it.
    const [status, setStatus] = useState<SolveStatus>(() => {
        const start = new Chess({ pgn });
        start.seek(null);
        return { kind: 'prompt', toMove: toColor(start) };
    });
    const completed = useRef(false);
    const onSolved = () => {
        if (completed.current) return;
        completed.current = true;
        onComplete();
    };
    return (
        <PracticeLayout
            mode='solve'
            boardKey={board.key}
            board={
                <SolveBoard
                    pgn={pgn}
                    playBothSides={playBothSides}
                    givenUp={status.kind === 'givenUp'}
                    onStatus={setStatus}
                    onComplete={onSolved}
                />
            }
            panel={panel(
                status,
                inlineSolution
                    ? { kind: 'inline', pgn, giveUp: () => setStatus({ kind: 'givenUp' }) }
                    : undefined,
            )}
        />
    );
}
