import { Clock } from '@/components/timer/clock';
import { Timer, TimerContext } from '@/components/timer/TimerContext';
import { Requirement } from '@/database/requirement';
import { renderWithIntl } from '@/i18n/intl.test';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanonicalItem, StudyBook } from './book';
import { ItemId } from './courseEditor';
import { StudyPanel, StudyPanelProps } from './StudyPanel';
import { StudySessionState } from './useStudy';

vi.mock('@/board/pgn/pgnText/PgnText', () => ({
    UnderboardPgnText: () => <div data-testid='pgn-text' />,
}));

const item = (key: string, name: string): CanonicalItem => ({
    kind: 'canonical',
    key,
    id: key as ItemId,
    name,
    pgn: '',
    plan: { mode: 'read', side: 'white' },
    allowExport: false,
});
const first = item('k1', 'Problem 7');
const second = item('k2', 'Problem 8');
const book: StudyBook = {
    title: 'Polgar',
    chapters: [{ name: 'Problems', items: [first, second] }],
    skipped: 0,
};

const timer = {
    isRunning: false,
    isPaused: false,
    clock: { kind: 'idle' },
    timerSeconds: 0,
    onStart: vi.fn(),
    onPause: vi.fn(),
} as unknown as Timer;

const session: StudySessionState = {
    task: { id: 'polgar' } as Requirement,
    cohort: '1500-1600',
    currentCount: 0,
    totalCount: 0,
    minutesSpent: 0,
    mapping: { mapped: false, startCount: 0, unit: '' },
    done: new Set(),
    historyStatus: 'complete',
    canUndo: false,
    markItemDone: vi.fn(),
    undoMark: vi.fn(),
    switchTimer: vi.fn(),
    takeOverTimer: vi.fn(),
    timer: { kind: 'attached', pausedBy: 'nobody' },
    timerNoticeShown: false,
    onTimerNoticeShown: vi.fn(),
};
/** A session whose clock is elsewhere, with the handlers the banner calls. */
const elsewhere = (timer: StudySessionState['timer'], timerNoticeShown = false) => ({
    ...session,
    timer,
    timerNoticeShown,
    onTimerNoticeShown: vi.fn(),
    switchTimer: vi.fn().mockResolvedValue(undefined),
    takeOverTimer: vi.fn().mockResolvedValue(undefined),
});

function renderPanel(overrides: Partial<StudyPanelProps> = {}, timerValue = timer) {
    const props: StudyPanelProps = {
        book,
        current: first,
        session,
        hasCopy: false,
        isDone: false,
        status: { kind: 'prompt', toMove: 'white' },
        mark: { canUndo: false, saving: false, onUndo: vi.fn() },
        onMarkDone: vi.fn(),
        onSelect: vi.fn(),
        onSetMode: vi.fn(),
        ...overrides,
    };
    const tree = (p: StudyPanelProps) => (
        <TimerContext.Provider value={timerValue}>
            <StudyPanel {...p} />
        </TimerContext.Provider>
    );
    const view = renderWithIntl(tree(props));
    return {
        props,
        rerender: (more: Partial<StudyPanelProps>) => view.rerender(tree({ ...props, ...more })),
    };
}

afterEach(cleanup);

describe('chapter mode choices', () => {
    const chapter: CanonicalItem = {
        ...first,
        pgn: '[StudyMode "book"]\n\n{Introduction} *',
        plan: { mode: 'book', side: 'white' },
    };

    it.each([
        ['memorize', 'Memorize', 'Read or memorize', 'solve'],
        ['lesson', 'Lesson', 'Read or play the lesson', 'lesson'],
        ['solve', 'Solve', 'Read or solve', 'solve'],
        ['read', 'Solve', 'Read or solve', 'solve'],
        ['book', 'Solve', 'Read, Solve, or Book', 'solve'],
    ] as const)(
        'names the practice choice for a %s chapter while browsing',
        (mode, label, name, choice) => {
            const { props } = renderPanel({
                current: { ...first, plan: { mode, side: 'white' } },
                status: undefined,
            });
            const group = screen.getByRole('group', { name });
            const button = within(group).getByRole('button', { name: label });
            expect(button).toBeVisible();
            fireEvent.click(button);
            expect(props.onSetMode).toHaveBeenCalledWith(choice);
        },
    );

    it('offers the authored Book alongside the course defaults for a chapter without moves', () => {
        renderPanel({ current: chapter, bookContent: <p>Chapter</p>, status: undefined });
        expect(screen.getByTestId('study-mode-book')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('study-mode-read')).toBeVisible();
        expect(screen.getByTestId('study-mode-solve')).toBeVisible();
    });

    it.each([
        { offerBook: false, name: 'Read or memorize', labels: ['Read', 'Memorize'] },
        { offerBook: true, name: 'Read, Memorize, or Book', labels: ['Read', 'Memorize', 'Book'] },
    ])(
        'offers the same $name choices as buttons and in the dropdown',
        ({ offerBook, name, labels }) => {
            const { props } = renderPanel({
                current: {
                    ...first,
                    plan: { mode: 'memorize', side: 'white' },
                    offeredModes: offerBook ? ['read', 'book'] : ['read'],
                },
            });
            const group = screen.getByRole('group', { name });
            const select = screen.getByLabelText(name, { selector: 'select' });
            expect(
                within(group)
                    .getAllByRole('button')
                    .map((button) => button.textContent),
            ).toEqual(labels);
            expect(
                within(select)
                    .getAllByRole('option', { hidden: true })
                    .map((option) => option.textContent),
            ).toEqual(labels);
            expect(select).toHaveValue('solve');
            fireEvent.change(select, { target: { value: 'read' } });
            expect(props.onSetMode).toHaveBeenLastCalledWith('read');
            fireEvent.change(select, { target: { value: 'solve' } });
            expect(props.onSetMode).toHaveBeenLastCalledWith('solve');
        },
    );

    it('hides the switch for a Book chapter without moves when the course switch is off', () => {
        renderPanel({
            current: { ...chapter, offeredModes: [] },
            bookContent: <p>Chapter</p>,
            status: undefined,
        });
        expect(screen.queryByTestId('study-mode-switch')).toBeNull();
        expect(screen.queryByRole('combobox', { hidden: true })).toBeNull();
    });
});

describe('StudyPanel and the Next arrow', () => {
    const third = item('k3', 'Problem 9');
    const longer: StudyBook = {
        ...book,
        chapters: [{ name: 'Problems', items: [first, second, third] }],
    };

    it('sends Next past an item already done, and to the plain neighbour when none is done', () => {
        const { props } = renderPanel({
            book: longer,
            session: { ...session, done: new Set(['k2']) },
        });
        fireEvent.click(screen.getByTestId('study-next'));
        expect(props.onSelect).toHaveBeenCalledWith(third);

        const plain = renderPanel({ book: longer, session: { ...session, done: new Set() } });
        fireEvent.click(screen.getAllByTestId('study-next')[1]);
        expect(plain.props.onSelect).toHaveBeenCalledWith(second);
    });

    it('sends Next after a mark past an item already done as well', () => {
        const { props } = renderPanel({
            book: longer,
            status: undefined,
            isDone: true,
            mark: { canUndo: true, saving: false, onUndo: vi.fn() },
            session: { ...session, done: new Set(['k1', 'k2']) },
        });
        fireEvent.click(screen.getByTestId('study-mark-next'));
        expect(props.onSelect).toHaveBeenCalledWith(third);
    });
});

describe('StudyPanel in solve mode', () => {
    it.each([
        [
            'memorize',
            'Play the whole game from memory. You enter the moves of both sides.',
            'Play the game from memory or give up to see the moves.',
        ],
        [
            'solve',
            'Find the mate and play it on the board. The moves stay hidden until you solve it.',
            'Solve the position or give up to see the solution.',
        ],
    ] as const)(
        'shows the %s instructions for each way of reviewing the line',
        (mode, prompt, restricted) => {
            const current: CanonicalItem = { ...first, plan: { mode, side: 'white' } };
            const { rerender } = renderPanel({ current });
            const card = within(screen.getByTestId('study-solve-card'));
            expect(card.getByText(prompt)).toBeVisible();
            rerender({
                current: { ...current, offeredModes: [] },
                solveReview: { kind: 'inline', pgn: '1. e4 e5 *', giveUp: vi.fn() },
            });
            expect(card.getByText(restricted)).toBeVisible();
            expect(card.getByRole('button', { name: 'Give up' })).toBeVisible();
        },
    );

    it('shows the side to move and Show solution instead of the move list, with Done off', () => {
        const { props } = renderPanel();
        expect(screen.getByText('White to move')).toBeVisible();
        expect(screen.queryByTestId('pgn-text')).toBeNull();
        expect(screen.getByTestId('study-mark-done')).toBeDisabled();
        expect(screen.getByTestId('study-next')).toBeEnabled();
        fireEvent.click(screen.getByTestId('study-show-solution'));
        expect(props.onSetMode).toHaveBeenCalledWith('read');
    });

    it("shows the author's feedback after a wrong move", () => {
        renderPanel({
            status: { kind: 'wrong', toMove: 'black', feedback: 'The king slips away.' },
        });
        expect(screen.getByText('Black to move')).toBeVisible();
        expect(screen.getByText('The king slips away.')).toBeVisible();
        expect(screen.getByTestId('study-mark-done')).toBeDisabled();
    });

    it('keeps Done off while the solve is posting and offers it once the post failed', () => {
        renderPanel({
            status: { kind: 'complete' },
            mark: { canUndo: false, saving: true, onUndo: vi.fn() },
        });
        expect(screen.getByTestId('study-mark-done')).toBeDisabled();
        cleanup();

        const { props } = renderPanel({ status: { kind: 'complete' } });
        expect(screen.getByTestId('study-solve-card')).toHaveTextContent(/^Solved\.$/);
        expect(screen.getByTestId('study-mark-done')).toBeEnabled();
        expect(screen.queryByTestId('study-mark-next')).toBeNull();
        fireEvent.click(screen.getByTestId('study-mark-done'));
        expect(props.onMarkDone).toHaveBeenCalledTimes(1);
    });

    it('swaps Done for Undo once solved and marked, with only the status on the card', () => {
        const onUndo = vi.fn();
        const { props } = renderPanel({
            isDone: true,
            status: { kind: 'complete' },
            mark: { canUndo: true, saving: false, onUndo },
        });
        expect(screen.getByTestId('study-solve-card')).toHaveTextContent(/^Solved\.$/);
        expect(screen.queryByTestId('study-mark-done')).toBeNull();
        const middle = screen.getByRole('button', { name: 'Undo' });
        expect(middle).not.toHaveAttribute('aria-pressed');
        expect(middle).toHaveTextContent(/^$/);
        fireEvent.click(screen.getByTestId('study-undo-mark'));
        expect(onUndo).toHaveBeenCalledTimes(1);
        const next = screen.getByTestId('study-mark-next');
        expect(next).toHaveAccessibleName('Next');
        expect(next).toHaveTextContent(/^$/);
        fireEvent.click(next);
        expect(props.onSelect).toHaveBeenCalledWith(second);
    });

    it('keeps Undo in the footer when the member comes back to an item they solved', () => {
        const onUndo = vi.fn();
        renderPanel({ isDone: true, mark: { canUndo: true, saving: false, onUndo } });
        expect(screen.getByText('White to move')).toBeVisible();
        expect(screen.queryByTestId('study-mark-done')).toBeNull();
        expect(screen.getByTestId('study-mark-next')).toHaveAccessibleName('Next');
        fireEvent.click(screen.getByTestId('study-undo-mark'));
        expect(onUndo).toHaveBeenCalledTimes(1);
    });

    it('flips the mode from the footer switch', () => {
        const { props } = renderPanel();
        fireEvent.click(screen.getByTestId('study-mode-read'));
        expect(props.onSetMode).toHaveBeenCalledWith('read');
    });
});

describe('StudyPanel in read mode', () => {
    it('keeps the move list and Prev, Done, Next before a mark', () => {
        const { props } = renderPanel({ status: undefined });
        expect(screen.getByTestId('pgn-text')).toBeInTheDocument();
        expect(screen.queryByTestId('study-solve-card')).toBeNull();
        expect(screen.getByTestId('study-prev')).toBeDisabled();
        expect(screen.getByTestId('study-mark-done')).toBeEnabled();
        expect(screen.getByTestId('study-next')).toBeEnabled();
        expect(screen.queryByTestId('study-undo-mark')).toBeNull();
        expect(screen.queryByTestId('study-mark-next')).toBeNull();
        fireEvent.click(screen.getByTestId('study-mode-solve'));
        expect(props.onSetMode).toHaveBeenCalledWith('solve');
    });

    it('identifies a completed chapter even after it can no longer be undone', () => {
        renderPanel({ status: undefined, isDone: true });
        expect(screen.getByRole('button', { name: 'Completed' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    });

    it('names both navigation actions and shows matching tooltips', async () => {
        const { rerender } = renderPanel({ status: undefined });
        const next = screen.getByRole('button', { name: 'Next' });
        expect(next).not.toHaveAttribute('title');
        fireEvent.mouseOver(next);
        expect(await screen.findByRole('tooltip', { name: 'Next' })).toBeVisible();
        fireEvent.mouseLeave(next);
        rerender({ current: second });
        const previous = screen.getByRole('button', { name: 'Previous' });
        expect(previous).not.toHaveAttribute('title');
        fireEvent.mouseOver(previous);
        expect(await screen.findByRole('tooltip', { name: 'Previous' })).toBeVisible();
    });

    it('keeps Done off while the mark posts', () => {
        renderPanel({
            status: undefined,
            mark: { canUndo: false, saving: true, onUndo: vi.fn() },
        });
        expect(screen.getByTestId('study-mark-done')).toBeDisabled();
        expect(screen.queryByTestId('study-undo-mark')).toBeNull();
    });

    it('swaps Done for Undo and keeps Next beside it once marked', () => {
        const onUndo = vi.fn();
        const { props } = renderPanel({
            status: undefined,
            isDone: true,
            mark: { canUndo: true, saving: false, onUndo },
        });
        expect(screen.getByTestId('pgn-text')).toBeInTheDocument();
        expect(screen.queryByTestId('study-mark-done')).toBeNull();
        expect(screen.queryByTestId('study-next')).toBeNull();
        fireEvent.click(screen.getByTestId('study-undo-mark'));
        expect(onUndo).toHaveBeenCalledTimes(1);
        const next = screen.getByTestId('study-mark-next');
        expect(next).toHaveAccessibleName('Next');
        expect(next).toHaveTextContent(/^$/);
        fireEvent.click(next);
        expect(props.onSelect).toHaveBeenCalledWith(second);
    });

    it('keeps Undo off while the undo posts', () => {
        renderPanel({
            status: undefined,
            isDone: true,
            mark: { canUndo: true, saving: true, onUndo: vi.fn() },
        });
        expect(screen.getByTestId('study-undo-mark')).toBeDisabled();
        expect(screen.getByTestId('study-mark-next')).toBeEnabled();
    });

    it('offers Undo with the chevron still off on the last item', () => {
        renderPanel({
            current: second,
            status: undefined,
            isDone: true,
            mark: { canUndo: true, saving: false, onUndo: vi.fn() },
        });
        expect(screen.getByTestId('study-undo-mark')).toBeEnabled();
        expect(screen.queryByTestId('study-mark-next')).toBeNull();
        expect(screen.getByTestId('study-next')).toBeDisabled();
    });

    it('brings Done and the chevron back once the mark is undone', () => {
        const { rerender } = renderPanel({
            status: undefined,
            isDone: true,
            mark: { canUndo: true, saving: false, onUndo: vi.fn() },
        });
        expect(screen.getByTestId('study-undo-mark')).toBeVisible();
        rerender({ isDone: false, mark: { canUndo: false, saving: false, onUndo: vi.fn() } });
        expect(screen.queryByTestId('study-undo-mark')).toBeNull();
        expect(screen.queryByTestId('study-mark-next')).toBeNull();
        expect(screen.getByTestId('study-mark-done')).toBeEnabled();
        expect(screen.getByTestId('study-next')).toBeEnabled();
    });
});

describe('StudyPanel timer', () => {
    const onPolgarM3: Clock = { kind: 'running', taskId: 'polgar-m3', base: 0, since: 0 };
    const polgarM3 = {
        id: 'polgar-m3',
        name: 'Solve Polgar M3s through Problem {{count}}',
        shortName: 'Polgar M3s',
        sortPriority: '0',
    } as Requirement;
    const foreign: StudySessionState['timer'] = { kind: 'foreign' };
    const handedOff: StudySessionState['timer'] = { kind: 'handed-off' };
    const noFooterClock = () => {
        expect(screen.queryByTestId('study-pause-timer')).toBeNull();
        expect(screen.queryByTestId('study-start-timer')).toBeNull();
    };

    it.each([
        [foreign, 'Timer on another task'],
        [handedOff, 'Timing moved to another tab'],
    ] as const)(
        'opens the first notice, leaves its icon after Escape, and reopens on request',
        async (state, title) => {
            const s = elsewhere(state);
            const { rerender } = renderPanel({ session: s }, { ...timer, timerSeconds: 90 });
            const trigger = screen.getByTestId('study-timer-notice');
            const footer = screen.getByTestId('study-footer');
            expect(footer).toContainElement(trigger);
            expect(footer).not.toHaveTextContent('01:30');
            expect(screen.getByRole('dialog', { name: title })).toBeVisible();
            expect(s.onTimerNoticeShown).toHaveBeenCalled();
            fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            rerender({ session: { ...s, timerNoticeShown: true } });
            expect(trigger).toHaveAttribute('aria-expanded', 'false');
            fireEvent.click(trigger);
            const dialog = screen.getByRole('dialog', { name: title });
            expect(dialog).toBeVisible();
            expect(within(dialog).queryByRole('alert')).toBeNull();
        },
    );

    it('keeps keyboard focus on the open action or closed icon when the notice changes', async () => {
        const { rerender } = renderPanel({ session: elsewhere(foreign) });
        const primary = screen.getByTestId('study-timer-switch');
        primary.focus();
        rerender({ session: elsewhere(handedOff, true) });
        const dialog = screen.getByRole('dialog', { name: 'Timing moved to another tab' });
        expect(within(dialog).getByRole('button', { name: 'Time here instead' })).toHaveFocus();

        fireEvent.keyDown(dialog, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('button', { name: 'Timing moved to another tab' })).toHaveFocus();
        rerender({ session: elsewhere(foreign, true) });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('button', { name: 'Timer on another task' })).toHaveFocus();
    });

    it('keeps focus inside the notice when the focused Keep action disappears', async () => {
        const { rerender } = renderPanel({ session: elsewhere(foreign) });
        screen.getByTestId('study-timer-keep').focus();
        rerender({ session: elsewhere(handedOff, true) });
        const dialog = screen.getByRole('dialog', { name: 'Timing moved to another tab' });
        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    });

    it('offers to save the displayed time to the named task and start the timer here', () => {
        const s = elsewhere(foreign);
        renderPanel(
            { session: s },
            { ...timer, isRunning: true, clock: onPolgarM3, task: polgarM3, timerSeconds: 1_395 },
        );
        const notice = screen.getByRole('dialog', { name: 'Timer on another task' });
        expect(notice).toHaveTextContent(
            'Switching saves 23m to Polgar M3s and starts timing this task.',
        );
        noFooterClock();
        fireEvent.click(within(notice).getByRole('button', { name: 'Keep timing Polgar M3s' }));
        expect(screen.getByTestId('study-timer-notice')).toHaveAttribute('aria-expanded', 'false');
        expect(s.switchTimer).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('study-timer-notice'));
        fireEvent.click(within(notice).getByRole('button', { name: 'Save and start timer' }));
        expect(s.switchTimer).toHaveBeenCalledTimes(1);
    });

    it('shows hours once the other task has them', () => {
        renderPanel(
            { session: elsewhere(foreign) },
            { ...timer, isRunning: true, clock: onPolgarM3, task: polgarM3, timerSeconds: 3_900 },
        );
        expect(screen.getByTestId('study-timer-other')).toHaveTextContent(
            'Switching saves 1h 5m to Polgar M3s',
        );
    });

    it('calls the other task "another task" before it has loaded', () => {
        renderPanel(
            { session: elsewhere(foreign) },
            { ...timer, isRunning: true, clock: onPolgarM3, timerSeconds: 120 },
        );
        expect(screen.getByTestId('study-timer-other')).toHaveTextContent(
            'Switching saves 2m to another task',
        );
        expect(screen.getByTestId('study-timer-keep')).toHaveAccessibleName(
            /^Keep timing another task$/,
        );
    });

    it('offers a plain switch under one minute', () => {
        const s = elsewhere(foreign);
        renderPanel(
            { session: s },
            { ...timer, isRunning: true, clock: onPolgarM3, task: polgarM3, timerSeconds: 40 },
        );
        const notice = screen.getByRole('dialog', { name: 'Timer on another task' });
        expect(notice).toHaveTextContent(
            'Polgar M3s has less than a minute, so switching will save no time to it.',
        );
        fireEvent.click(within(notice).getByRole('button', { name: 'Start timer here' }));
        expect(s.switchTimer).toHaveBeenCalledTimes(1);
    });

    it('takes one switch at a time and reports a failed one', async () => {
        const s = elsewhere(foreign);
        let reject!: (reason: unknown) => void;
        vi.mocked(s.switchTimer).mockReturnValue(
            new Promise<void>((_, rej) => {
                reject = rej;
            }),
        );
        renderPanel(
            { session: s },
            { ...timer, isRunning: true, clock: onPolgarM3, task: polgarM3, timerSeconds: 1_395 },
        );
        fireEvent.click(screen.getByTestId('study-timer-switch'));
        expect(screen.getByTestId('study-timer-switch')).toBeDisabled();
        fireEvent.click(screen.getByTestId('study-timer-switch'));
        expect(s.switchTimer).toHaveBeenCalledTimes(1);
        await act(async () => {
            reject(new Error('offline'));
            await Promise.resolve();
        });
        expect(screen.getByTestId('study-timer-switch')).toBeEnabled();
        expect(screen.getByTestId('error-snackbar')).toHaveTextContent('offline');
    });

    it('retains only the notice icon after the reader has seen the popover', () => {
        renderPanel(
            { session: elsewhere(foreign, true) },
            { ...timer, isRunning: true, clock: onPolgarM3, task: polgarM3, timerSeconds: 1_395 },
        );
        expect(screen.queryByTestId('study-timer-other')).toBeNull();
        noFooterClock();
        expect(screen.getByTestId('study-timer-notice')).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByTestId('study-mark-done')).toBeInTheDocument();
    });

    it('says the timing moved to another tab and offers to take it back', () => {
        const s = elsewhere(handedOff);
        const onPolgar: Clock = { kind: 'running', taskId: 'polgar', base: 0, since: 0 };
        renderPanel(
            { session: s },
            { ...timer, isRunning: true, clock: onPolgar, timerSeconds: 90 },
        );
        expect(
            screen.getByRole('dialog', { name: 'Timing moved to another tab' }),
        ).toHaveAccessibleDescription(
            'This tab is not being timed while the other tab has the timer.',
        );
        noFooterClock();
        expect(screen.queryByTestId('study-timer-other')).toBeNull();
        fireEvent.click(screen.getByTestId('study-timer-take'));
        expect(s.takeOverTimer).toHaveBeenCalledTimes(1);
    });

    it('offers to pause a clock running without a task', () => {
        const taskless: Clock = { kind: 'running', taskId: '', base: 0, since: 0 };
        renderPanel({}, { ...timer, isRunning: true, clock: taskless, timerSeconds: 45 });
        expect(screen.getByTestId('study-pause-timer')).toHaveTextContent('00:45');
        expect(screen.queryByText(/^The timer is running on/)).toBeNull();
    });

    it('offers to resume a clock paused on this task', () => {
        const onPolgar: Clock = { kind: 'paused', taskId: 'polgar', seconds: 90 };
        renderPanel({}, { ...timer, clock: onPolgar, timerSeconds: 90 });
        const resume = screen.getByRole('button', { name: 'Resume timer (01:30)' });
        expect(resume).toHaveTextContent('01:30');
        fireEvent.click(resume);
        expect(timer.onStart).toHaveBeenCalledWith('polgar');
        expect(screen.queryByText(/^The timer is running on/)).toBeNull();
    });
});
