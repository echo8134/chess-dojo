/**
 * The lesson player computes the next state and effects. The UI renders the state, applies effects
 * to the board, `Chess` instance and clock, and sends moves, button presses and timeouts back as
 * events.
 *
 * - `intro` lasts until the board is ready and sends Start. The student then starts in `turn` with
 *   the intro beside the playable board, or the player waits 300 ms before the opponent's first
 *   move. A lesson without moves goes to `complete` but doesn't report completion.
 * - In `turn`, the student can show and hide the hint or the expected move, one at a time. Leaving
 *   the turn hides the expected move, so it is hidden again after a retry. Each new turn leaves the
 *   hint to the reader's setting. The student's own choice lasts through retries of that turn.
 * - A correct move completes the lesson or enters `waiting`. The opponent's reply replaces the
 *   move's comment, so a commented move waits for Next. Any other move waits 300 ms.
 * - An alternative the author accepts is also correct. It always waits for Next, even without a
 *   comment. Next replaces it with the expected move and continues on the main line, so the lesson
 *   never follows a variation and completes only at the end of the main line.
 * - A wrong move with feedback stays in `wrong` until Retry. Without feedback, `takingBack` lasts
 *   600 ms or until Retry. Then the student tries again.
 * - In `waiting`, Next or a timeout advances the lesson. The player makes any opponent move and
 *   returns to `turn` or finishes in `complete`. The opponent's comment never delays the student.
 * - Reset starts the lesson again from any phase.
 *
 * `text` belongs to the position on the board and replaces the text before it. Two texts stay above
 * the comment on the opponent's move because the student had no time to read them: the intro when
 * the opponent moves first, and the comment on a main-line move that replaced an accepted
 * alternative.
 */
import { Move } from '@jackstenglein/chess';
import { Lesson, LessonStep } from './lesson';

/** The pause before a move is played out, as in SolveBoard. */
const REPLY_MS = 300;
/** How long a wrong move without feedback stays on the board, as in SolveBoard. */
const TAKE_BACK_MS = 600;

export type Square = Move['from'];

/** The board and the lesson's own `Move` provide these fields. */
export interface MoveInput {
    from: Square;
    to: Square;
    promotion?: string;
}

interface Shared {
    lesson: Lesson;
    /**
     * Keep the last timer token across resets so an earlier run's timeout cannot match a new
     * timer.
     */
    serial: number;
}

/**
 * `auto` follows the reader's "Always show hints" setting. `shown` and `hidden` override it for the
 * current turn. Showing the expected move also sets `hidden`.
 */
export type HintChoice = 'auto' | 'shown' | 'hidden';

/** `none` when the expected move has no hint. The text is `step.texts.hint`. */
export type Hint = 'none' | HintChoice;

interface Turn {
    step: LessonStep;
    /** The intro on the first turn, then the comment on the opponent's reply. Often empty. */
    text: string;
    hint: Hint;
}

export type LessonState =
    | (Shared & { phase: 'intro'; text: string })
    /**
     * The student can always request "Show the move" on their turn. `moveShown` and a hint replace
     * each other, so `hint` is never `auto` or `shown` while the move is shown.
     */
    | (Shared & Turn & { phase: 'turn'; moveShown: boolean })
    /** A wrong move with feedback stays on the board until a retry. */
    | (Shared & Turn & { phase: 'wrong'; feedback: string })
    /** A wrong move without feedback, taken back when the timer fires. */
    | (Shared & Turn & { phase: 'takingBack'; timer: number })
    | (Shared & {
          phase: 'waiting';
          /** The last move on the board, null before the first. */
          after: Move | null;
          /**
           * Set only when `after` is an accepted alternative. The step the student answered with
           * it. Next puts this step's expected move on the board instead.
           */
          resume?: LessonStep;
          text: string;
          /** A timer with this token advances the lesson. A null token requires Next. */
          timer: number | null;
      })
    | (Shared & { phase: 'complete'; text: string });

export type LessonEvent =
    | { type: 'start' }
    | { type: 'move'; move: MoveInput }
    /** Also applies while a wrong move is on the board, for the retry. */
    | { type: 'hint'; choice: HintChoice }
    | { type: 'showMove' }
    | { type: 'next' }
    | { type: 'retry' }
    | { type: 'timeout'; token: number }
    | { type: 'reset' };

export type LessonEffect =
    | { type: 'play'; move: Move }
    | { type: 'takeBack' }
    /** Send `{ type: 'timeout', token }` after `ms`. */
    | { type: 'timer'; ms: number; token: number }
    | { type: 'complete' };

export interface LessonResult {
    state: LessonState;
    effects: LessonEffect[];
}

export function initialLessonState(lesson: Lesson): LessonState {
    return { phase: 'intro', lesson, text: lesson.intro, serial: 0 };
}

/**
 * The reducer handles every event without side effects. For an event that doesn't apply in the
 * current phase, return the same state object and no effects.
 */
export function reduceLesson(state: LessonState, event: LessonEvent): LessonResult {
    const ignored = { state, effects: [] };
    switch (event.type) {
        case 'start':
            return state.phase === 'intro' ? start(state) : ignored;
        case 'move':
            return state.phase === 'turn' ? judge(state, event.move) : ignored;
        case 'hint':
            if (!('hint' in state) || state.hint === 'none' || state.hint === event.choice) {
                return ignored;
            }
            if (state.phase !== 'turn') {
                return { state: { ...state, hint: event.choice }, effects: [] };
            }
            return {
                state: { ...state, hint: event.choice, moveShown: false },
                effects: [],
            };
        case 'showMove':
            if (state.phase !== 'turn') {
                return ignored;
            }
            return {
                state: {
                    ...state,
                    hint: state.hint === 'none' ? 'none' : 'hidden',
                    moveShown: !state.moveShown,
                },
                effects: [],
            };
        case 'next':
            return state.phase === 'waiting' ? stopWaiting(state) : ignored;
        case 'retry':
            return state.phase === 'wrong' || state.phase === 'takingBack'
                ? takeBack(state)
                : ignored;
        case 'timeout':
            if (state.phase === 'waiting' && state.timer === event.token) {
                return stopWaiting(state);
            }
            if (state.phase === 'takingBack' && state.timer === event.token) {
                return takeBack(state);
            }
            return ignored;
        case 'reset':
            return state.phase === 'intro' ? ignored : start(state);
        default:
            return ignoreUnknown(event, ignored);
    }
}

function ignoreUnknown(_event: never, ignored: LessonResult): LessonResult {
    return ignored;
}

function shared({ lesson, serial }: Shared): Shared {
    return { lesson, serial };
}

function start(state: Shared): LessonResult {
    const { intro } = state.lesson;
    const first = state.lesson.after(null);
    if (!first) {
        // Opening a chapter that only has text must not record progress by itself.
        return { state: { ...shared(state), phase: 'complete', text: intro }, effects: [] };
    }
    if (first.by === 'student') {
        return goOn(state, null, intro);
    }
    const token = state.serial + 1;
    return {
        state: {
            ...shared(state),
            serial: token,
            phase: 'waiting',
            after: null,
            text: intro,
            timer: token,
        },
        effects: [{ type: 'timer', ms: REPLY_MS, token }],
    };
}

/**
 * Drop the comment on the student's move, but keep the intro before the first move. After an
 * accepted alternative, play the expected move first.
 */
function stopWaiting(state: Extract<LessonState, { phase: 'waiting' }>): LessonResult {
    if (state.resume) {
        return playOut(state, state.resume, '');
    }
    return goOn(state, state.after, state.after ? '' : state.text);
}

/**
 * Advance past `after`, through an automatic opponent move, to the student's turn or completion.
 *
 * @param text The text to keep showing, followed by any comment on the opponent's move.
 */
function goOn(state: Shared, after: Move | null, text: string): LessonResult {
    const step = state.lesson.after(after);
    if (!step) {
        return complete(state, text);
    }
    if (step.by === 'student') {
        return { state: turn(state, step, text), effects: [] };
    }
    return playOut(state, step, text);
}

/** Put the step's expected move on the board, add its comment to `text` and advance past it. */
function playOut(state: Shared, step: LessonStep, text: string): LessonResult {
    const shown = [text, step.texts.comment].filter(Boolean).join('\n\n');
    const rest = goOn(state, step.expected, shown);
    return { state: rest.state, effects: [{ type: 'play', move: step.expected }, ...rest.effects] };
}

function turn(state: Shared, step: LessonStep, text: string): LessonState {
    return {
        ...shared(state),
        phase: 'turn',
        step,
        text,
        hint: step.texts.hint ? 'auto' : 'none',
        moveShown: false,
    };
}

function judge(state: Extract<LessonState, { phase: 'turn' }>, move: MoveInput): LessonResult {
    const { step } = state;
    const base = shared(state);
    const token = state.serial + 1;
    if (!sameMove(move, step.expected)) {
        // The UI adds unknown moves to the same game, and an author can nest a move under itself.
        // Look past an unmarked or uncommented duplicate to the answer the author wrote.
        const answers = step.answered.filter((answer) => sameMove(move, answer.move));
        const accepted = answers.find((answer) => answer.accepted);
        if (accepted) {
            return {
                state: {
                    ...base,
                    phase: 'waiting',
                    after: accepted.move,
                    resume: step,
                    text: accepted.feedback,
                    timer: null,
                },
                effects: [],
            };
        }
        const feedback = answers.find((answer) => answer.feedback)?.feedback ?? step.texts.wrong;
        const keep = { step, text: state.text, hint: state.hint };
        if (feedback) {
            return { state: { ...base, ...keep, phase: 'wrong', feedback }, effects: [] };
        }
        return {
            state: { ...base, ...keep, serial: token, phase: 'takingBack', timer: token },
            effects: [{ type: 'timer', ms: TAKE_BACK_MS, token }],
        };
    }
    const {
        expected: played,
        texts: { comment },
    } = step;
    if (!state.lesson.after(played)) {
        return complete(base, comment);
    }
    if (comment) {
        return {
            state: {
                ...base,
                phase: 'waiting',
                after: played,
                text: comment,
                timer: null,
            },
            effects: [],
        };
    }
    return {
        state: {
            ...base,
            serial: token,
            phase: 'waiting',
            after: played,
            text: '',
            timer: token,
        },
        effects: [{ type: 'timer', ms: REPLY_MS, token }],
    };
}

function takeBack(state: Extract<LessonState, { phase: 'wrong' | 'takingBack' }>): LessonResult {
    return {
        state: {
            ...shared(state),
            phase: 'turn',
            step: state.step,
            text: state.text,
            hint: state.hint,
            moveShown: false,
        },
        effects: [{ type: 'takeBack' }],
    };
}

/** Enter `complete` here so the player reports completion once. */
function complete(state: Shared, text: string): LessonResult {
    return {
        state: { ...shared(state), phase: 'complete', text },
        effects: [{ type: 'complete' }],
    };
}

function sameMove(move: MoveInput, expected: MoveInput): boolean {
    return (
        move.from === expected.from &&
        move.to === expected.to &&
        (move.promotion ?? '') === (expected.promotion ?? '')
    );
}
