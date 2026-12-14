/**
 * The lesson player computes the next state and effects. The UI renders the state, applies effects
 * to the board, `Chess` instance and clock, and sends moves, button presses and timeouts back as
 * events.
 *
 * - Start at `intro`. A lesson without moves ends at once. Otherwise the student starts in `turn`,
 *   or the player waits 300 ms before the opponent's first move.
 * - A correct move completes the lesson or enters `waiting` for the move's comment or a 300 ms
 *   pause.
 * - A wrong move with feedback stays in `wrong` until Retry. Without feedback, `takingBack` lasts
 *   600 ms or until Retry. Then the student tries again.
 * - In `waiting`, Next or a timeout advances the lesson. The player makes any opponent move,
 *   pauses for its comment, returns to `turn` or finishes in `complete`.
 * - Reset returns any phase to `intro`.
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

/** Keep each move and its comment so the student can review earlier positions. */
export interface TranscriptEntry {
    san: string;
    by: LessonStep['by'];
    comment: string;
}

interface Shared {
    lesson: Lesson;
    transcript: readonly TranscriptEntry[];
    /**
     * Keep the last timer token across resets so an earlier run's timeout cannot match a new
     * timer.
     */
    serial: number;
}

/** `none` when the expected move has no hint. The text is `step.texts.hint`. */
export type Hint = 'none' | 'offered' | 'shown';

/** The student can always request "Show the move" on their turn. */
interface Turn {
    step: LessonStep;
    /** Show the opponent's latest comment, or keep the intro until the student moves. */
    text: string;
    hint: Hint;
}

export type LessonState =
    | (Shared & { phase: 'intro'; text: string })
    | (Shared & Turn & { phase: 'turn' })
    /** A wrong move with feedback stays on the board until a retry. */
    | (Shared & Turn & { phase: 'wrong'; feedback: string })
    /** A wrong move without feedback, taken back when the timer fires. */
    | (Shared & Turn & { phase: 'takingBack'; timer: number })
    | (Shared & {
          phase: 'waiting';
          /** The last move on the board, null before the first. */
          after: Move | null;
          text: string;
          /** A timer with this token advances the lesson. A null token requires Next. */
          timer: number | null;
      })
    | (Shared & { phase: 'complete'; text: string });

export type LessonEvent =
    | { type: 'start' }
    | { type: 'move'; move: MoveInput }
    | { type: 'hint' }
    | { type: 'showMove' }
    | { type: 'next' }
    | { type: 'retry' }
    | { type: 'timeout'; token: number }
    | { type: 'reset' };

export type LessonEffect =
    | { type: 'play'; move: Move }
    | { type: 'takeBack' }
    | { type: 'arrow'; from: Square; to: Square }
    /** Send `{ type: 'timeout', token }` after `ms`. */
    | { type: 'timer'; ms: number; token: number }
    | { type: 'complete' };

export interface LessonResult {
    state: LessonState;
    effects: LessonEffect[];
}

export function initialLessonState(lesson: Lesson): LessonState {
    return { phase: 'intro', lesson, text: lesson.intro, transcript: [], serial: 0 };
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
            return state.phase === 'turn' && state.hint === 'offered'
                ? { state: { ...state, hint: 'shown' }, effects: [] }
                : ignored;
        case 'showMove':
            if (state.phase !== 'turn') {
                return ignored;
            }
            return {
                state,
                effects: [
                    { type: 'arrow', from: state.step.expected.from, to: state.step.expected.to },
                ],
            };
        case 'next':
            return state.phase === 'waiting' ? goOn(state, state.after) : ignored;
        case 'retry':
            return state.phase === 'wrong' || state.phase === 'takingBack'
                ? takeBack(state)
                : ignored;
        case 'timeout':
            if (state.phase === 'waiting' && state.timer === event.token) {
                return goOn(state, state.after);
            }
            if (state.phase === 'takingBack' && state.timer === event.token) {
                return takeBack(state);
            }
            return ignored;
        case 'reset':
            return state.phase === 'intro'
                ? ignored
                : {
                      state: { ...initialLessonState(state.lesson), serial: state.serial },
                      effects: [],
                  };
        default:
            return ignoreUnknown(event, ignored);
    }
}

function ignoreUnknown(_event: never, ignored: LessonResult): LessonResult {
    return ignored;
}

function shared({ lesson, transcript, serial }: Shared): Shared {
    return { lesson, transcript, serial };
}

function start(state: Shared): LessonResult {
    if (state.lesson.after(null)?.by !== 'opponent') {
        return goOn(state, null);
    }
    const token = state.serial + 1;
    return {
        state: {
            ...shared(state),
            serial: token,
            phase: 'waiting',
            after: null,
            text: state.lesson.intro,
            timer: token,
        },
        effects: [{ type: 'timer', ms: REPLY_MS, token }],
    };
}

/** Advance past `after` to the student's turn, an automatic opponent move or completion. */
function goOn(state: Shared, after: Move | null): LessonResult {
    const step = state.lesson.after(after);
    if (!step) {
        return complete(state, state.lesson.intro);
    }
    if (step.by === 'student') {
        return { state: turn(state, step), effects: [] };
    }
    const played = record(state, step);
    const effects: LessonEffect[] = [{ type: 'play', move: step.expected }];
    const comment = step.texts.comment;
    if (!state.lesson.after(step.expected)) {
        const done = complete(played, comment);
        return { state: done.state, effects: [...effects, ...done.effects] };
    }
    if (comment) {
        return {
            state: {
                ...played,
                phase: 'waiting',
                after: step.expected,
                text: comment,
                timer: null,
            },
            effects,
        };
    }
    const rest = goOn(played, step.expected);
    return { state: rest.state, effects: [...effects, ...rest.effects] };
}

function turn(state: Shared, step: LessonStep): LessonState {
    return {
        ...shared(state),
        phase: 'turn',
        step,
        text: prompt(state),
        hint: step.texts.hint ? 'offered' : 'none',
    };
}

function prompt({ lesson, transcript }: Shared): string {
    const last = transcript[transcript.length - 1];
    if (last?.by === 'opponent' && last.comment) {
        return last.comment;
    }
    // A first opponent move without a comment would otherwise hide the intro after 300 ms.
    return transcript.some((entry) => entry.by === 'student') ? '' : lesson.intro;
}

function judge(state: Extract<LessonState, { phase: 'turn' }>, move: MoveInput): LessonResult {
    const { step } = state;
    const base = shared(state);
    const token = state.serial + 1;
    if (!sameMove(move, step.expected)) {
        const feedback =
            step.answered.find((answer) => sameMove(move, answer.move))?.feedback ||
            step.texts.wrong;
        const keep = { step, text: state.text, hint: state.hint };
        if (feedback) {
            return { state: { ...base, ...keep, phase: 'wrong', feedback }, effects: [] };
        }
        return {
            state: { ...base, ...keep, serial: token, phase: 'takingBack', timer: token },
            effects: [{ type: 'timer', ms: TAKE_BACK_MS, token }],
        };
    }
    const played = record(base, step);
    const comment = step.texts.comment;
    if (!state.lesson.after(step.expected)) {
        return complete(played, comment);
    }
    if (comment) {
        return {
            state: {
                ...played,
                phase: 'waiting',
                after: step.expected,
                text: comment,
                timer: null,
            },
            effects: [],
        };
    }
    return {
        state: {
            ...played,
            serial: token,
            phase: 'waiting',
            after: step.expected,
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
        },
        effects: [{ type: 'takeBack' }],
    };
}

function record(state: Shared, step: LessonStep): Shared {
    const entry = { san: step.expected.san, by: step.by, comment: step.texts.comment };
    return { ...shared(state), transcript: [...state.transcript, entry] };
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
