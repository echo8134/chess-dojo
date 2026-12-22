import { Button, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { LessonEvent, LessonState } from './courseEditor';

export interface LessonControls {
    state: LessonState;
    send: (event: LessonEvent) => void;
}

const DIALOGS = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

/** Whether an open dialog or MUI modal currently covers the given element. */
function isBehindDialog(element: HTMLElement) {
    // MUI modals, including menus, mark the rest of the page as aria-hidden.
    if (element.closest('[aria-hidden="true"], [inert]')) return true;
    return Array.from(document.querySelectorAll(DIALOGS)).some(
        (dialog) =>
            !dialog.contains(element) &&
            // Closed keepMounted dialogs stay in the DOM but are not visible.
            (dialog.checkVisibility?.({ checkVisibilityCSS: true }) ?? true),
    );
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
    const continueButton = useRef<HTMLButtonElement>(null);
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

    useEffect(() => {
        // True while the held Space press is the one that triggered Continue.
        let handledPress = false;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== ' ') return;
            if (!event.repeat) handledPress = false;
            if (
                !scroll.current ||
                event.defaultPrevented ||
                event.isComposing ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                event.shiftKey ||
                // Any other focused element keeps its own Space behavior.
                (event.target !== document.body && event.target !== scroll.current) ||
                isBehindDialog(scroll.current)
            ) {
                return;
            }
            if (event.repeat) {
                // Continue may be gone by now, but the same press must not scroll.
                if (handledPress) event.preventDefault();
                return;
            }

            const button = continueButton.current;
            if (!button || button.disabled) return;
            event.preventDefault();
            handledPress = true;
            button.click();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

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
                    <Button
                        ref={continueButton}
                        size='small'
                        onClick={() => send({ type: 'next' })}
                    >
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
