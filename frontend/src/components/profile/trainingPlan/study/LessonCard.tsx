import { Button, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef } from 'react';
import { LessonEvent, LessonState } from './courseEditor';

export interface LessonControls {
    state: LessonState;
    send: (event: LessonEvent) => void;
}

export function LessonCard({
    state,
    send,
    onRead,
    onNext,
}: LessonControls & {
    onRead?: () => void;
    onNext?: () => void;
}) {
    const t = useTranslations('study');
    const scroll = useRef<HTMLDivElement>(null);
    const hint =
        (state.phase === 'turn' || state.phase === 'wrong' || state.phase === 'takingBack') &&
        state.hint === 'shown' &&
        state.step.texts.hint;
    const feedback =
        state.phase === 'wrong'
            ? state.feedback
            : state.phase === 'takingBack'
              ? t('solve.wrong')
              : '';
    useLayoutEffect(() => {
        const container = scroll.current;
        const last = container?.lastElementChild;
        if (!container || !(last instanceof HTMLElement)) return;
        const showLatest = () => {
            container.scrollTop = last.offsetTop;
        };
        showLatest();
        const observer = new ResizeObserver(showLatest);
        observer.observe(container);
        return () => observer.disconnect();
    }, [state.phase, state.transcript, hint, feedback]);

    return (
        <Stack
            data-testid='study-lesson-card'
            data-status={state.phase}
            sx={{ px: 1.5, py: 1, gap: 1, minHeight: 0, flexGrow: 1 }}
        >
            {state.phase === 'turn' && (
                <Typography variant='subtitle2'>
                    {state.lesson.plan.side === 'white'
                        ? t('solve.whiteToMove')
                        : t('solve.blackToMove')}
                </Typography>
            )}
            {state.phase === 'complete' && (
                <Typography variant='subtitle2'>{t('lesson.complete')}</Typography>
            )}
            <Stack
                ref={scroll}
                sx={{
                    position: 'relative',
                    overflowY: 'auto',
                    gap: 1,
                    overflowWrap: 'anywhere',
                    whiteSpace: 'pre-line',
                }}
            >
                {state.lesson.intro && (
                    <Typography variant='body2'>{state.lesson.intro}</Typography>
                )}
                {state.transcript.map(
                    (entry, index) =>
                        entry.comment && (
                            <Typography variant='body2' key={index}>
                                <strong>{entry.san}</strong> {entry.comment}
                            </Typography>
                        ),
                )}
                {hint && <Typography variant='body2'>{hint}</Typography>}
                {feedback && <Typography variant='body2'>{feedback}</Typography>}
            </Stack>
            <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                {state.phase === 'intro' && (
                    <Button
                        size='small'
                        variant='contained'
                        onClick={() => send({ type: 'start' })}
                    >
                        {t('lesson.start')}
                    </Button>
                )}
                {state.phase === 'turn' && (
                    <>
                        {state.hint === 'offered' && (
                            <Button size='small' onClick={() => send({ type: 'hint' })}>
                                {t('lesson.hint')}
                            </Button>
                        )}
                        <Button size='small' onClick={() => send({ type: 'showMove' })}>
                            {t('lesson.showMove')}
                        </Button>
                    </>
                )}
                {state.phase === 'wrong' && (
                    <Button size='small' onClick={() => send({ type: 'retry' })}>
                        {t('lesson.retry')}
                    </Button>
                )}
                {state.phase === 'waiting' && state.timer === null && (
                    <Button size='small' onClick={() => send({ type: 'next' })}>
                        {t('overview.continue')}
                    </Button>
                )}
                {state.phase === 'complete' && (
                    <>
                        {onNext && (
                            <Button size='small' variant='contained' onClick={onNext}>
                                {t('lesson.next')}
                            </Button>
                        )}
                        <Button size='small' onClick={() => send({ type: 'reset' })}>
                            {t('lesson.replay')}
                        </Button>
                        {onRead && (
                            <Button size='small' onClick={onRead}>
                                {t('lesson.read')}
                            </Button>
                        )}
                    </>
                )}
            </Stack>
        </Stack>
    );
}
