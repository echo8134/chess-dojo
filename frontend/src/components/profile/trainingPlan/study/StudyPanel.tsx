import { RequestSnackbar, useRequest } from '@/api/Request';
import { formatTime } from '@/board/pgn/boardTools/underboard/clock/ClockUsage';
import { UnderboardPgnText } from '@/board/pgn/pgnText/PgnText';
import { TimerContext } from '@/components/timer/TimerContext';
import {
    Check,
    CheckCircle,
    ChevronLeft,
    ChevronRight,
    ContentCopy,
    Pause,
    PlayArrow,
    Undo,
} from '@mui/icons-material';
import {
    Box,
    Button,
    IconButton,
    type IconButtonProps,
    NativeSelect,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import { useFormatter, useTranslations } from 'next-intl';
import { ReactNode, use, useLayoutEffect, useRef } from 'react';
import {
    availableStudyModes,
    chapterOf,
    neighbours,
    StudyBook,
    StudyItem,
    studyModeSlot,
} from './book';
import type { ItemMode } from './courseEditor';
import { LessonCard, LessonControls } from './LessonCard';
import { StudyMode } from './selectors';
import { SolveStatus } from './SolveBoard';
import { SolveCard, SolveReview } from './SolveCard';
import { StudyBrowseNotice } from './StudyBrowseNotice';
import { StudyTimerNotice } from './StudyTimerNotice';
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
    bookControls?: ReactNode;
    chapterMode?: ItemMode;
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
 * Prev / Done / Next. The most recent mark can be undone from the same control.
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
    bookControls,
    chapterMode = current.kind === 'canonical' ? current.plan.mode : undefined,
    solveReview,
    practiceExport,
    mark,
    onMarkDone,
    onSelect,
    onSetMode,
}: StudyPanelProps) {
    const t = useTranslations('study');
    const format = useFormatter();
    const chapter = chapterOf(book, current);
    const { prev, next } = neighbours(book, current, session?.done);
    const modes = availableStudyModes(current);
    const practice = chapterMode === 'lesson' || chapterMode === 'memorize' ? chapterMode : 'solve';
    const practiceMode = practice === 'lesson' ? 'lesson' : 'solve';
    const mode = status ? practiceMode : bookContent ? 'book' : 'read';
    const labels = {
        read: t('solve.read'),
        solve: practice === 'solve' ? t('solve.solve') : t(`manage.modes.${practice}`),
        book: t('manage.modes.book'),
    };
    const onNext = next ? () => onSelect(next) : undefined;
    const undo = mark?.canUndo ? mark : undefined;
    const complete =
        status?.kind === 'lesson' ? status.state.phase === 'complete' : status?.kind === 'complete';
    const doneDisabled = isDone || Boolean(mark?.saving) || (status !== undefined && !complete);

    const footer = useRef<HTMLElement>(null);
    const portal = () =>
        footer.current?.closest<HTMLElement>(':fullscreen, dialog:modal') ?? document.body;
    const markLabel = t(undo ? 'session.undo' : isDone ? 'session.completed' : 'session.done');
    const choices = ['read', practiceMode, 'book'] as const;
    const options = choices
        .filter((kind) => modes.includes(studyModeSlot[kind]))
        .map((value) => ({ value, label: labels[studyModeSlot[value]] }));
    const modeLabel = modes.includes('book')
        ? format.list(
              options.map(({ label }) => label),
              { type: 'disjunction' },
          )
        : t(`${practice}.modeSwitch`);
    const showCopy =
        !modes.includes('read') &&
        practiceExport &&
        (practiceExport.beforeFinish || complete || status?.kind === 'givenUp');
    const rowRef = useRef<HTMLDivElement>(null);
    const buttonsRef = useRef<HTMLDivElement>(null);
    const showModes = modes.length > 1;
    useLayoutEffect(() => {
        const row = rowRef.current;
        if (!row) return;
        const [timer, navigation, tools] = row.children;
        const buttons = buttonsRef.current;
        const switchBox = buttons?.parentElement;
        const width = (element: Element) => element.getBoundingClientRect().width;
        const fit = () => {
            const rowWidth = width(row);
            if (rowWidth <= 0) return;
            const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
            const besideNavigation = rowWidth - width(navigation) - 2 * gap;
            // Keep measuring the full buttons while the native select occupies their place.
            const fullTools =
                width(tools) + (buttons && switchBox ? width(buttons) - width(switchBox) : 0);
            const centered = Math.max(width(timer), fullTools) * 2 <= besideNavigation;
            row.dataset.layout = centered
                ? 'centered'
                : width(timer) + fullTools <= besideNavigation
                  ? 'buttons'
                  : 'select';
        };
        fit();
        const observer = new ResizeObserver(fit);
        for (const element of [row, timer, navigation, tools, buttons, switchBox]) {
            if (element) observer.observe(element, { box: 'border-box' });
        }
        return () => observer.disconnect();
    }, [showModes]);

    const modeSwitch = showModes && (
        <Box sx={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <ToggleButtonGroup
                ref={buttonsRef}
                size='small'
                exclusive
                value={mode}
                onChange={(_, kind: StudyMode['kind'] | null) => kind && onSetMode(kind)}
                aria-label={modeLabel}
                data-testid='study-mode-switch'
                sx={{
                    width: 'max-content',
                    whiteSpace: 'nowrap',
                    '[data-layout="select"] &': {
                        position: 'absolute',
                        insetInlineEnd: 0,
                        visibility: 'hidden',
                    },
                }}
            >
                {options.map(({ value, label }) => (
                    <ToggleButton key={value} value={value} data-testid={`study-mode-${value}`}>
                        {label}
                    </ToggleButton>
                ))}
            </ToggleButtonGroup>
            <NativeSelect
                value={mode}
                onChange={(event) => {
                    const choice = options.find(({ value }) => value === event.target.value);
                    if (choice) onSetMode(choice.value);
                }}
                inputProps={{ 'aria-label': modeLabel }}
                sx={{
                    display: 'none',
                    fontSize: '0.8125rem',
                    '& .MuiNativeSelect-select': { height: 'auto', lineHeight: 1.5, py: 0.75 },
                    '[data-layout="select"] &': { display: 'inline-flex' },
                }}
            >
                {options.map(({ value, label }) => (
                    <option key={value} value={value}>
                        {label}
                    </option>
                ))}
            </NativeSelect>
        </Box>
    );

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
                        memorize={practice === 'memorize'}
                        status={status}
                        review={solveReview ?? { kind: 'read', open: () => onSetMode('read') }}
                    />
                ) : (
                    (bookContent ?? <UnderboardPgnText />)
                )}
            </Stack>
            {!session && (
                <Box sx={{ mx: 1.5, mb: 1 }}>
                    <StudyBrowseNotice />
                </Box>
            )}
            <Box
                component='footer'
                ref={footer}
                data-testid='study-footer'
                sx={{
                    flexShrink: 0,
                    borderTop: 1,
                    borderColor: 'divider',
                    containerType: 'inline-size',
                    containerName: 'study-footer',
                }}
            >
                <Box
                    ref={rowRef}
                    sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        columnGap: 1,
                        rowGap: 0.5,
                        mx: 1.5,
                        py: 0.5,
                        minHeight: 56,
                        '&[data-layout="centered"]': {
                            display: 'grid',
                            gridTemplateColumns: '1fr max-content 1fr',
                        },
                        '@container study-footer (max-width: 660px)': { columnGap: 0, mx: 0.5 },
                        '@container study-footer (max-width: 380px)': { mx: 0.25 },
                        '@container study-footer (max-width: 340px)': {
                            mx: 0,
                            '& .MuiIconButton-root': { p: 0.5 },
                            '& .MuiButton-startIcon': { mx: 0 },
                            '& .MuiIconButton-sizeSmall': { width: 26, height: 30, p: 0.25 },
                        },
                    }}
                >
                    <Box sx={{ width: 'max-content', whiteSpace: 'nowrap' }}>
                        {session?.timer.kind === 'attached' && (
                            <TimerButton taskId={session.task.id} />
                        )}
                        {session && session.timer.kind !== 'attached' && (
                            <StudyTimerNotice session={session} container={portal} />
                        )}
                    </Box>
                    <Stack
                        direction='row'
                        sx={{
                            alignItems: 'center',
                            gap: 0.5,
                            '@container study-footer (max-width: 660px)': { gap: 0 },
                        }}
                    >
                        <FooterAction
                            label={t('session.previous')}
                            container={portal}
                            onClick={() => prev && onSelect(prev)}
                            disabled={!prev}
                            data-testid='study-prev'
                        >
                            <ChevronLeft />
                        </FooterAction>
                        {session && (
                            <FooterAction
                                label={markLabel}
                                container={portal}
                                onClick={undo ? undo.onUndo : onMarkDone}
                                disabled={undo ? undo.saving : doneDisabled}
                                data-testid={undo ? 'study-undo-mark' : 'study-mark-done'}
                                sx={{
                                    borderRadius: 1,
                                    border: 1,
                                    borderColor: undo ? 'success.main' : 'divider',
                                    color: undo ? 'success.contrastText' : 'primary.main',
                                    bgcolor: undo ? 'success.main' : undefined,
                                    '&:hover': { bgcolor: undo ? 'success.dark' : 'action.hover' },
                                    '&.Mui-disabled': isDone
                                        ? { color: 'success.main', borderColor: 'success.main' }
                                        : { borderColor: 'divider' },
                                }}
                            >
                                {undo ? <Undo /> : isDone ? <CheckCircle /> : <Check />}
                            </FooterAction>
                        )}
                        <FooterAction
                            label={t('session.next')}
                            container={portal}
                            onClick={onNext}
                            disabled={!onNext}
                            data-testid={undo && onNext ? 'study-mark-next' : 'study-next'}
                        >
                            <ChevronRight />
                        </FooterAction>
                    </Stack>
                    <Stack
                        direction='row'
                        sx={{
                            width: 'max-content',
                            marginInlineStart: 'auto',
                            // The board's resize handle occupies the bottom-right corner in Read.
                            pr: mode === 'read' ? '1.5rem' : 0,
                            alignItems: 'center',
                            gap: 0.75,
                            '@container study-footer (max-width: 660px)': { gap: 0 },
                        }}
                    >
                        {showCopy && <PracticeCopyButton getPgn={practiceExport.getPgn} />}
                        {bookControls}
                        {modeSwitch}
                    </Stack>
                </Box>
            </Box>
        </Stack>
    );
}

function FooterAction({
    label,
    container,
    ...props
}: IconButtonProps & { label: string; container: () => HTMLElement }) {
    return (
        <Tooltip title={label} slotProps={{ popper: { container } }}>
            <span style={{ display: 'inline-flex' }}>
                <IconButton aria-label={label} {...props} />
            </span>
        </Tooltip>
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
            <IconButton
                size='small'
                onClick={copy}
                aria-label={t('analysisBoard.boardButtons.copyPgn')}
                title={t('analysisBoard.boardButtons.copyPgn')}
            >
                <ContentCopy fontSize='small' />
            </IconButton>
            <RequestSnackbar request={request} showSuccess onCloseError={request.reset} />
        </>
    );
}

/**
 * Start, pause or resume the task's timer. Shows the time once the timer has run, and the
 * label before. The aria-label names the action.
 */
function TimerButton({ taskId }: { taskId: string }) {
    const t = useTranslations('study.session');
    const timer = use(TimerContext);
    const time = formatTime(timer.timerSeconds);
    const clock = (
        <Box component='span' sx={{ fontVariantNumeric: 'tabular-nums', fontKerning: 'none' }}>
            {time}
        </Box>
    );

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
                {clock}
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
            {timer.timerSeconds > 0 ? clock : label}
        </Button>
    );
}
