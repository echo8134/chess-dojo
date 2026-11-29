import { RequestSnackbar, useRequest } from '@/api/Request';
import { formatTime } from '@/board/pgn/boardTools/underboard/clock/ClockUsage';
import { UnderboardPgnText } from '@/board/pgn/pgnText/PgnText';
import { getTaskName } from '@/components/timer/TimerButton';
import { TimerContext } from '@/components/timer/TimerContext';
import { formatTime as formatMinutes } from '@/database/requirement';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    ContentCopy,
    Pause,
    PlayArrow,
    Undo,
} from '@mui/icons-material';
import {
    Alert,
    AlertTitle,
    Button,
    IconButton,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { ReactNode, use } from 'react';
import { availableStudyModes, chapterOf, neighbours, StudyBook, StudyItem } from './book';
import { LessonCard, LessonControls } from './LessonCard';
import { StudyMode } from './selectors';
import { SolveStatus } from './SolveBoard';
import { SolveCard, SolveReview } from './SolveCard';
import { StudyBrowseNotice } from './StudyBrowseNotice';
import { StudySessionState } from './useStudy';

/** The last silent mark as the footer shows it, the same in read and solve mode. */
export interface MarkView {
    /** The last mark belongs to this item, so it can be reverted. */
    canUndo: boolean;
    /** A mark or an undo is posting. */
    saving: boolean;
    onUndo: () => void;
}

export type PracticeStatus = SolveStatus | (LessonControls & { kind: 'lesson' });

export interface StudyPanelProps {
    book: StudyBook;
    current: StudyItem;
    /** Absent in browse mode. */
    session?: StudySessionState;
    /** The board shows the student's copy of a course game. */
    hasCopy: boolean;
    /** The author is previewing the stored chapter and has a separate working copy. */
    onOpenCopy?: () => void;
    isDone: boolean;
    status?: PracticeStatus;
    bookContent?: ReactNode;
    isLesson?: boolean;
    solveReview?: SolveReview;
    practiceExport?: { getPgn: () => string; beforeFinish: boolean };
    /** The last silent mark. Absent in browse mode. */
    mark?: MarkView;
    onMarkDone: () => void;
    onSelect: (item: StudyItem) => void;
    onSetMode: (kind: StudyMode['kind']) => void;
}

/**
 * The board's right panel: the item's name, the move list or the solve card, the timer, and
 * Prev / Done / Next. Once the item is marked, Undo takes Done's slot and Next becomes the
 * primary action. A banner above the footer asks for a decision while the clock is elsewhere.
 */
export function StudyPanel({
    book,
    current,
    session,
    hasCopy,
    onOpenCopy,
    isDone,
    status,
    bookContent,
    isLesson,
    solveReview,
    practiceExport,
    mark,
    onMarkDone,
    onSelect,
    onSetMode,
}: StudyPanelProps) {
    const t = useTranslations('study');
    const chapter = chapterOf(book, current);
    const { prev, next } = neighbours(book, current, session?.done);
    const modes = availableStudyModes(current);
    const practiceMode = isLesson ? 'lesson' : 'solve';
    const mode = status ? practiceMode : bookContent ? 'book' : 'read';
    const labels = {
        read: t('solve.read'),
        solve: isLesson ? t('manage.modes.lesson') : t('solve.solve'),
        book: t('manage.modes.book'),
    };
    const onNext = next ? () => onSelect(next) : undefined;
    const undo = mark?.canUndo ? mark : undefined;
    const complete =
        status?.kind === 'lesson' ? status.state.phase === 'complete' : status?.kind === 'complete';
    const doneDisabled = isDone || Boolean(mark?.saving) || (status !== undefined && !complete);

    return (
        <Stack data-testid='study-panel' sx={{ flexGrow: 1, minHeight: 0 }}>
            <Stack sx={{ px: 1.5, pt: 1.5, pb: 1, flexShrink: 0 }}>
                <Typography variant='subtitle1' sx={{ fontWeight: 500 }} noWrap>
                    {current.name}
                </Typography>
                <Typography variant='body2' sx={{ color: 'text.secondary' }} noWrap>
                    {chapter && chapter.name !== current.name ? chapter.name : book.title}
                </Typography>
                {onOpenCopy && (
                    <Stack direction='row' sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography variant='caption' color='text.secondary'>
                            {t('edit.savedPreview')}
                        </Typography>
                        <Button size='small' onClick={onOpenCopy}>
                            {t('edit.openCopy')}
                        </Button>
                    </Stack>
                )}
                {hasCopy && (
                    <Typography
                        variant='caption'
                        sx={{ color: 'dojoOrange.main' }}
                        data-testid='study-your-copy'
                    >
                        {t('yourCopy')}
                    </Typography>
                )}
            </Stack>
            <Stack sx={{ flexGrow: 1, minHeight: 0 }}>
                {status?.kind === 'lesson' ? (
                    <LessonCard
                        state={status.state}
                        send={status.send}
                        onNext={onNext}
                        onRead={modes.includes('read') ? () => onSetMode('read') : undefined}
                    />
                ) : status ? (
                    <SolveCard
                        status={status}
                        review={solveReview ?? { kind: 'read', open: () => onSetMode('read') }}
                    />
                ) : (
                    (bookContent ?? <UnderboardPgnText />)
                )}
            </Stack>
            {session && <TimerBanner session={session} />}
            <Stack sx={{ flexShrink: 0, borderTop: 1, borderColor: 'divider', p: 1.5, gap: 1 }}>
                <Stack
                    direction='row'
                    sx={{
                        alignItems: 'center',
                        gap: 1,
                        flexWrap: modes.includes('book') ? 'wrap' : 'nowrap',
                    }}
                >
                    {session ? (
                        session.timer.kind === 'attached' && (
                            <TimerButton taskId={session.task.id} />
                        )
                    ) : (
                        <StudyBrowseNotice />
                    )}
                    {!modes.includes('read') &&
                        practiceExport &&
                        (practiceExport.beforeFinish || complete || status?.kind === 'givenUp') && (
                            <PracticeCopyButton getPgn={practiceExport.getPgn} />
                        )}
                    {modes.length > 1 && (
                        <ToggleButtonGroup
                            size='small'
                            exclusive
                            value={mode}
                            onChange={(_, kind: StudyMode['kind'] | null) =>
                                kind && onSetMode(kind)
                            }
                            aria-label={
                                modes.includes('book')
                                    ? t('bookView.modeSwitch')
                                    : isLesson
                                      ? t('lesson.modeSwitch')
                                      : t('solve.modeSwitch')
                            }
                            data-testid='study-mode-switch'
                            sx={{ ml: 'auto', flexShrink: 0 }}
                        >
                            {modes.map((choice) => {
                                const value = choice === 'solve' ? practiceMode : choice;
                                return (
                                    <ToggleButton
                                        key={value}
                                        value={value}
                                        data-testid={`study-mode-${value}`}
                                    >
                                        {labels[choice]}
                                    </ToggleButton>
                                );
                            })}
                        </ToggleButtonGroup>
                    )}
                </Stack>
                <Stack direction='row' sx={{ alignItems: 'center', gap: 1 }}>
                    <IconButton
                        onClick={() => prev && onSelect(prev)}
                        disabled={!prev}
                        aria-label={t('session.previous')}
                        data-testid='study-prev'
                    >
                        <ChevronLeft />
                    </IconButton>
                    {session &&
                        (undo ? (
                            <Button
                                variant='outlined'
                                startIcon={<Undo />}
                                onClick={undo.onUndo}
                                disabled={undo.saving}
                                data-testid='study-undo-mark'
                                sx={{ flexGrow: 1 }}
                            >
                                {t('session.undo')}
                            </Button>
                        ) : (
                            <Button
                                variant='contained'
                                startIcon={<Check />}
                                onClick={onMarkDone}
                                disabled={doneDisabled}
                                data-testid='study-mark-done'
                                sx={{ flexGrow: 1 }}
                            >
                                {t('session.done')}
                            </Button>
                        ))}
                    {undo && onNext ? (
                        <Button
                            variant='contained'
                            endIcon={<ChevronRight />}
                            onClick={onNext}
                            data-testid='study-mark-next'
                            sx={{ ml: 'auto' }}
                        >
                            {t('session.next')}
                        </Button>
                    ) : (
                        <IconButton
                            onClick={onNext}
                            disabled={!onNext}
                            aria-label={t('session.next')}
                            data-testid='study-next'
                            sx={{ ml: 'auto' }}
                        >
                            <ChevronRight />
                        </IconButton>
                    )}
                </Stack>
            </Stack>
        </Stack>
    );
}

function PracticeCopyButton({ getPgn }: { getPgn: () => string }) {
    const t = useTranslations();
    const request = useRequest<string>();
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(getPgn());
            request.onSuccess(t('help.chat.copied'));
        } catch (error) {
            request.onFailure(error);
        }
    };
    return (
        <>
            <Button size='small' startIcon={<ContentCopy />} onClick={copy} sx={{ ml: 'auto' }}>
                {t('analysisBoard.boardButtons.copyPgn')}
            </Button>
            <RequestSnackbar request={request} showSuccess onCloseError={request.reset} />
        </>
    );
}

/**
 * The decision the panel asks for while the clock is elsewhere. While the clock is on another
 * task, it offers to log that task's minutes and time this one, or to keep timing that one.
 * While another tab has the session, it offers to take it back. Nothing while the session is
 * attached, or once the member chose to keep.
 */
function TimerBanner({ session }: { session: StudySessionState }) {
    const t = useTranslations('study.session');
    const tCommon = useTranslations('common');
    const timer = use(TimerContext);
    const request = useRequest();

    if (session.timer.kind === 'handed-off') {
        return (
            <Alert
                severity='warning'
                variant='outlined'
                data-testid='study-timer-moved'
                sx={BANNER_SX}
            >
                <AlertTitle>{t('timerMovedTitle')}</AlertTitle>
                {t('timerMoved')}
                <Stack direction='row' sx={ACTIONS_SX}>
                    <Button
                        size='small'
                        variant='outlined'
                        color='inherit'
                        onClick={() => void session.takeOverTimer()}
                        data-testid='study-timer-take'
                    >
                        {t('timerTakeOver')}
                    </Button>
                </Stack>
            </Alert>
        );
    }
    if (session.timer.kind !== 'foreign' || session.timerKept) {
        return null;
    }
    const minutes = Math.floor(timer.timerSeconds / 60);
    const time = formatMinutes(minutes, tCommon);
    // The provider's task follows the clock's task id, a render or a fetch behind it.
    const held = timer.clock.kind === 'idle' ? '' : timer.clock.taskId;
    const name = timer.task?.id === held ? getTaskName(timer.task) : t('timerOtherUnknown');
    const onSwitch = () => {
        if (request.isLoading()) return;
        request.onStart();
        session.switchTimer().then(() => request.onSuccess(), request.onFailure);
    };
    return (
        <>
            <Alert
                severity='warning'
                variant='outlined'
                data-testid='study-timer-other'
                sx={BANNER_SX}
            >
                <AlertTitle>{t('timerOtherTitle')}</AlertTitle>
                {minutes > 0
                    ? t('timerOther', { time, name })
                    : t('timerOtherUnderMinute', { name })}
                <Stack direction='row' sx={ACTIONS_SX}>
                    <Button
                        size='small'
                        variant='outlined'
                        color='inherit'
                        onClick={onSwitch}
                        disabled={request.isLoading()}
                        data-testid='study-timer-switch'
                    >
                        {minutes > 0 ? t('timerSwitchLog') : t('timerSwitch')}
                    </Button>
                    <Button
                        size='small'
                        color='inherit'
                        onClick={session.keepTimer}
                        disabled={request.isLoading()}
                        data-testid='study-timer-keep'
                    >
                        {t('timerKeep', { name })}
                    </Button>
                </Stack>
            </Alert>
            <RequestSnackbar request={request} />
        </>
    );
}

const BANNER_SX = { mx: 1.5, mb: 1.5, flexShrink: 0 };
// The buttons sit on their own row, apart from the sentence, and wrap on a narrow panel.
const ACTIONS_SX = { gap: 1, mt: 1.5, flexWrap: 'wrap' as const };

/**
 * Start, pause or resume the task's timer. Shows the time once the timer has run, and the
 * label before. The aria-label names the action.
 */
function TimerButton({ taskId }: { taskId: string }) {
    const t = useTranslations('study.session');
    const timer = use(TimerContext);
    const time = formatTime(timer.timerSeconds);

    if (timer.isRunning) {
        return (
            <Button
                color='warning'
                startIcon={<Pause />}
                onClick={() => timer.onPause(taskId)}
                aria-label={t('pauseTimer', { time })}
                data-testid='study-pause-timer'
                sx={{ alignSelf: 'flex-start' }}
            >
                {time}
            </Button>
        );
    }
    const label = timer.timerSeconds > 0 ? t('resumeTimer', { time }) : t('startTimer');
    return (
        <Button
            color='warning'
            startIcon={<PlayArrow />}
            onClick={() => timer.onStart(taskId)}
            aria-label={label}
            data-testid='study-start-timer'
            sx={{ alignSelf: 'flex-start' }}
        >
            {timer.timerSeconds > 0 ? time : label}
        </Button>
    );
}
