import { Chess, Move } from '@jackstenglein/chess';
import { describe, expect, it } from 'vitest';
import { writeIntro, writeMoveTexts } from './itemPgn';
import { Lesson, readLesson } from './lesson';
import {
    LessonEffect,
    LessonEvent,
    LessonResult,
    LessonState,
    initialLessonState,
    reduceLesson,
} from './lessonPlayer';
import { ItemPlan, MoveTexts } from './model';

const WHITE: ItemPlan = { mode: 'lesson', side: 'white' };
const BLACK: ItemPlan = { mode: 'lesson', side: 'black' };
const FEN_BLACK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1';
const FEN_PROMOTION = '8/P6k/8/8/8/8/8/K7 w - - 0 1';

interface Written {
    fen?: string;
    intro?: string;
    /** Texts per mainline ply, counted from 0. */
    texts?: Record<number, Partial<MoveTexts>>;
}

function withFen(pgn: string, fen?: string): string {
    return fen ? `[SetUp "1"]\n[FEN "${fen}"]\n\n${pgn}` : pgn;
}

/** A lesson read the way the player reads one: from the PGN the course stores. */
function lessonOf(pgn: string, plan: ItemPlan, written: Written = {}): Lesson {
    const chess = new Chess({ pgn: withFen(pgn, written.fen) });
    const history = chess.history();
    if (written.intro) {
        writeIntro(chess, written.intro);
    }
    for (const [ply, texts] of Object.entries(written.texts ?? {})) {
        writeMoveTexts(chess, history[Number(ply)], texts);
    }
    return readLesson(new Chess({ pgn: chess.renderPgn() }), plan);
}

function unreachable(value: never): never {
    throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}

/** What a UI reads from the state, with moves as their notation. */
function view(state: LessonState) {
    const transcript = state.transcript.map(({ by, san, comment }) =>
        comment ? `${by} ${san}: ${comment}` : `${by} ${san}`,
    );
    switch (state.phase) {
        case 'intro':
        case 'complete':
            return { phase: state.phase, text: state.text, transcript };
        case 'turn':
            return {
                phase: state.phase,
                expected: state.step.expected.san,
                text: state.text,
                hint: state.hint,
                transcript,
            };
        case 'wrong':
            return {
                phase: state.phase,
                expected: state.step.expected.san,
                text: state.text,
                hint: state.hint,
                feedback: state.feedback,
                transcript,
            };
        case 'takingBack':
            return {
                phase: state.phase,
                expected: state.step.expected.san,
                text: state.text,
                hint: state.hint,
                timer: state.timer,
                transcript,
            };
        case 'waiting':
            return { phase: state.phase, text: state.text, timer: state.timer, transcript };
        default:
            return unreachable(state);
    }
}

function viewEffect(effect: LessonEffect) {
    return effect.type === 'play' ? { type: 'play', san: effect.move.san } : effect;
}

function see({ state, effects }: LessonResult) {
    return { state: view(state), effects: effects.map(viewEffect) };
}

function drive(lesson: Lesson) {
    let state = initialLessonState(lesson);
    return {
        get state() {
            return state;
        },
        send(event: LessonEvent) {
            const result = reduceLesson(state, event);
            state = result.state;
            return see(result);
        },
    };
}

/** The move the student plays, as the board reports it. */
function play(lesson: Lesson, san: string, after: Move | null = null): LessonEvent {
    const position = new Chess();
    const before = (after ? after.after : lesson.after(null)?.expected.before) ?? '';
    position.load(before);
    const move = position.move(san);
    if (!move) {
        throw new Error(`${san} is illegal at ${before}`);
    }
    return { type: 'move', move: { from: move.from, to: move.to, promotion: move.promotion } };
}

function moveAt(state: LessonState, san: string): LessonEvent {
    if (state.phase !== 'turn') {
        throw new Error(`no student turn in ${state.phase}`);
    }
    const position = new Chess();
    position.load(state.step.expected.before);
    const move = position.move(san);
    if (!move) {
        throw new Error(`${san} is illegal at ${state.step.expected.before}`);
    }
    return { type: 'move', move: { from: move.from, to: move.to, promotion: move.promotion } };
}

describe('a full lesson as White', () => {
    const lesson = lessonOf('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *', WHITE, {
        intro: 'The Ruy Lopez',
        texts: {
            0: { comment: 'Best by test', hint: 'Take the centre' },
            1: { comment: 'Black mirrors' },
            4: { comment: 'The Spanish' },
            5: { comment: 'Morphy defence' },
        },
    });

    it('shows the intro, guides every move and completes after the last', () => {
        const p = drive(lesson);
        expect(see({ state: p.state, effects: [] })).toEqual({
            state: { phase: 'intro', text: 'The Ruy Lopez', transcript: [] },
            effects: [],
        });
        expect(p.send({ type: 'start' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'e4',
                text: 'The Ruy Lopez',
                hint: 'offered',
                transcript: [],
            },
            effects: [],
        });
        expect(p.send({ type: 'hint' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'e4',
                text: 'The Ruy Lopez',
                hint: 'shown',
                transcript: [],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'e4'))).toEqual({
            state: {
                phase: 'waiting',
                text: 'Best by test',
                timer: null,
                transcript: ['student e4: Best by test'],
            },
            effects: [],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'waiting',
                text: 'Black mirrors',
                timer: null,
                transcript: ['student e4: Best by test', 'opponent e5: Black mirrors'],
            },
            effects: [{ type: 'play', san: 'e5' }],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Nf3',
                text: 'Black mirrors',
                hint: 'none',
                transcript: ['student e4: Best by test', 'opponent e5: Black mirrors'],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'Nf3'))).toEqual({
            state: {
                phase: 'waiting',
                text: '',
                timer: 1,
                transcript: [
                    'student e4: Best by test',
                    'opponent e5: Black mirrors',
                    'student Nf3',
                ],
            },
            effects: [{ type: 'timer', ms: 300, token: 1 }],
        });
        expect(p.send({ type: 'timeout', token: 1 })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Bb5',
                text: '',
                hint: 'none',
                transcript: [
                    'student e4: Best by test',
                    'opponent e5: Black mirrors',
                    'student Nf3',
                    'opponent Nc6',
                ],
            },
            effects: [{ type: 'play', san: 'Nc6' }],
        });
        expect(p.send(moveAt(p.state, 'Bb5'))).toEqual({
            state: {
                phase: 'waiting',
                text: 'The Spanish',
                timer: null,
                transcript: [
                    'student e4: Best by test',
                    'opponent e5: Black mirrors',
                    'student Nf3',
                    'opponent Nc6',
                    'student Bb5: The Spanish',
                ],
            },
            effects: [],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'complete',
                text: 'Morphy defence',
                transcript: [
                    'student e4: Best by test',
                    'opponent e5: Black mirrors',
                    'student Nf3',
                    'opponent Nc6',
                    'student Bb5: The Spanish',
                    'opponent a6: Morphy defence',
                ],
            },
            effects: [{ type: 'play', san: 'a6' }, { type: 'complete' }],
        });
    });

    it('keeps each transcript entry as notation, player and comment', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        p.send(moveAt(p.state, 'e4'));
        p.send({ type: 'next' });
        expect(p.state.transcript).toEqual([
            { san: 'e4', by: 'student', comment: 'Best by test' },
            { san: 'e5', by: 'opponent', comment: 'Black mirrors' },
        ]);
    });
});

describe('a full lesson as Black', () => {
    it('plays the first move out after 300 ms and keeps the intro until the student moves', () => {
        const lesson = lessonOf('1. e4 c5 2. Nf3 d6 *', BLACK, {
            intro: 'The Sicilian',
            texts: {
                1: { hint: 'Fight for d4' },
                2: { comment: 'The main line' },
                3: { comment: 'Najdorf soon' },
            },
        });
        const p = drive(lesson);
        expect(p.send({ type: 'start' })).toEqual({
            state: { phase: 'waiting', text: 'The Sicilian', timer: 1, transcript: [] },
            effects: [{ type: 'timer', ms: 300, token: 1 }],
        });
        expect(p.send({ type: 'timeout', token: 1 })).toEqual({
            state: {
                phase: 'turn',
                expected: 'c5',
                text: 'The Sicilian',
                hint: 'offered',
                transcript: ['opponent e4'],
            },
            effects: [{ type: 'play', san: 'e4' }],
        });
        expect(p.send(moveAt(p.state, 'c5'))).toEqual({
            state: {
                phase: 'waiting',
                text: '',
                timer: 2,
                transcript: ['opponent e4', 'student c5'],
            },
            effects: [{ type: 'timer', ms: 300, token: 2 }],
        });
        expect(p.send({ type: 'timeout', token: 2 })).toEqual({
            state: {
                phase: 'waiting',
                text: 'The main line',
                timer: null,
                transcript: ['opponent e4', 'student c5', 'opponent Nf3: The main line'],
            },
            effects: [{ type: 'play', san: 'Nf3' }],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'd6',
                text: 'The main line',
                hint: 'none',
                transcript: ['opponent e4', 'student c5', 'opponent Nf3: The main line'],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'd6'))).toEqual({
            state: {
                phase: 'complete',
                text: 'Najdorf soon',
                transcript: [
                    'opponent e4',
                    'student c5',
                    'opponent Nf3: The main line',
                    'student d6: Najdorf soon',
                ],
            },
            effects: [{ type: 'complete' }],
        });
    });

    it('starts with the student from a position with Black to move', () => {
        const lesson = lessonOf('1... Kf8 2. Rd8+ Ke7 *', BLACK, {
            fen: FEN_BLACK,
            intro: 'Escape the back rank',
            texts: { 1: { comment: 'Check!' } },
        });
        const p = drive(lesson);
        expect(p.send({ type: 'start' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Kf8',
                text: 'Escape the back rank',
                hint: 'none',
                transcript: [],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'Kf8'))).toEqual({
            state: { phase: 'waiting', text: '', timer: 1, transcript: ['student Kf8'] },
            effects: [{ type: 'timer', ms: 300, token: 1 }],
        });
        expect(p.send({ type: 'timeout', token: 1 })).toEqual({
            state: {
                phase: 'waiting',
                text: 'Check!',
                timer: null,
                transcript: ['student Kf8', 'opponent Rd8+: Check!'],
            },
            effects: [{ type: 'play', san: 'Rd8+' }],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Ke7',
                text: 'Check!',
                hint: 'none',
                transcript: ['student Kf8', 'opponent Rd8+: Check!'],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'Ke7'))).toEqual({
            state: {
                phase: 'complete',
                text: '',
                transcript: ['student Kf8', 'opponent Rd8+: Check!', 'student Ke7'],
            },
            effects: [{ type: 'complete' }],
        });
    });
});

describe('memorize mode', () => {
    it('gives every move to the student and plays none out', () => {
        const lesson = lessonOf(
            '1. e4 e5 2. Nf3 *',
            { mode: 'memorize', side: 'white' },
            {
                texts: { 1: { comment: 'Symmetry' } },
            },
        );
        const p = drive(lesson);
        expect(p.send({ type: 'start' })).toEqual({
            state: { phase: 'turn', expected: 'e4', text: '', hint: 'none', transcript: [] },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'e4'))).toEqual({
            state: { phase: 'waiting', text: '', timer: 1, transcript: ['student e4'] },
            effects: [{ type: 'timer', ms: 300, token: 1 }],
        });
        expect(p.send({ type: 'timeout', token: 1 })).toEqual({
            state: {
                phase: 'turn',
                expected: 'e5',
                text: '',
                hint: 'none',
                transcript: ['student e4'],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'e5'))).toEqual({
            state: {
                phase: 'waiting',
                text: 'Symmetry',
                timer: null,
                transcript: ['student e4', 'student e5: Symmetry'],
            },
            effects: [],
        });
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Nf3',
                text: '',
                hint: 'none',
                transcript: ['student e4', 'student e5: Symmetry'],
            },
            effects: [],
        });
        expect(p.send(moveAt(p.state, 'Nf3'))).toEqual({
            state: {
                phase: 'complete',
                text: '',
                transcript: ['student e4', 'student e5: Symmetry', 'student Nf3'],
            },
            effects: [{ type: 'complete' }],
        });
    });
});

describe('wrong moves', () => {
    const lesson = lessonOf('1. e4 (1. d4 { Not today }) (1. c4) e5 2. Nf3 *', WHITE, {
        intro: 'Open games',
        texts: { 0: { wrong: 'Push the king pawn' } },
    });

    function atStart() {
        const p = drive(lesson);
        p.send({ type: 'start' });
        return p;
    }

    it("answers a move an answered variation covers with that variation's feedback", () => {
        const p = atStart();
        expect(p.send(moveAt(p.state, 'd4'))).toEqual({
            state: {
                phase: 'wrong',
                expected: 'e4',
                text: 'Open games',
                hint: 'none',
                feedback: 'Not today',
                transcript: [],
            },
            effects: [],
        });
        expect(p.send({ type: 'retry' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'e4',
                text: 'Open games',
                hint: 'none',
                transcript: [],
            },
            effects: [{ type: 'takeBack' }],
        });
    });

    it('falls back to the wrong-move text for an answered move without feedback and for any other move', () => {
        const p = atStart();
        expect(p.send(moveAt(p.state, 'c4')).state).toMatchObject({
            phase: 'wrong',
            feedback: 'Push the king pawn',
        });
        p.send({ type: 'retry' });
        expect(p.send(moveAt(p.state, 'Nf3'))).toEqual({
            state: {
                phase: 'wrong',
                expected: 'e4',
                text: 'Open games',
                hint: 'none',
                feedback: 'Push the king pawn',
                transcript: [],
            },
            effects: [],
        });
    });

    it('takes a move without any feedback back by itself after 600 ms', () => {
        const p = atStart();
        p.send(moveAt(p.state, 'e4'));
        p.send({ type: 'next' });
        expect(p.send(moveAt(p.state, 'Nc3'))).toEqual({
            state: {
                phase: 'takingBack',
                expected: 'Nf3',
                text: '',
                hint: 'none',
                timer: 2,
                transcript: ['student e4', 'opponent e5'],
            },
            effects: [{ type: 'timer', ms: 600, token: 2 }],
        });
        expect(p.send({ type: 'timeout', token: 2 })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Nf3',
                text: '',
                hint: 'none',
                transcript: ['student e4', 'opponent e5'],
            },
            effects: [{ type: 'takeBack' }],
        });
    });

    it('ignores a second wrong move while the first is still on the board', () => {
        const p = atStart();
        p.send(moveAt(p.state, 'd4'));
        const wrong = p.state;
        const second = reduceLesson(wrong, play(lesson, 'e4'));
        expect(second.state).toBe(wrong);
        expect(second.effects).toEqual([]);
        p.send({ type: 'retry' });
        expect(p.send(moveAt(p.state, 'e4')).state.phase).toBe('waiting');
    });

    it('ignores a move while the automatic take-back is pending', () => {
        const p = atStart();
        p.send(moveAt(p.state, 'e4'));
        p.send({ type: 'next' });
        const event = moveAt(p.state, 'Nf3');
        p.send(moveAt(p.state, 'Nc3'));
        const pending = p.state;
        const result = reduceLesson(pending, event);
        expect(result.state).toBe(pending);
        expect(result.effects).toEqual([]);
    });

    it('judges a promotion by its piece', () => {
        const promotion = lessonOf('1. a8=Q Kg6 2. Qb8 *', WHITE, { fen: FEN_PROMOTION });
        const p = drive(promotion);
        p.send({ type: 'start' });
        expect(p.send(moveAt(p.state, 'a8=N')).state.phase).toBe('takingBack');
        p.send({ type: 'retry' });
        expect(p.send(moveAt(p.state, 'a8=Q')).state.phase).toBe('waiting');
    });
});

describe('the hint', () => {
    const lesson = lessonOf('1. e4 (1. d4 { Not today }) e5 2. Nf3 *', WHITE, {
        texts: { 0: { hint: 'The king pawn' } },
    });

    it('is not offered where the expected move has none', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        p.send(moveAt(p.state, 'e4'));
        p.send({ type: 'next' });
        const turn = p.state;
        expect(view(turn)).toMatchObject({ expected: 'Nf3', hint: 'none' });
        const result = reduceLesson(turn, { type: 'hint' });
        expect(result.state).toBe(turn);
        expect(result.effects).toEqual([]);
    });

    it('stays shown through a wrong move and its retry and is gone on the next move', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        expect(p.send({ type: 'hint' }).state).toMatchObject({ hint: 'shown' });
        expect(p.send(moveAt(p.state, 'd4')).state).toMatchObject({
            phase: 'wrong',
            hint: 'shown',
        });
        expect(p.send({ type: 'retry' }).state).toMatchObject({ phase: 'turn', hint: 'shown' });
        const shown = p.state;
        const again = reduceLesson(shown, { type: 'hint' });
        expect(again.state).toBe(shown);
        expect(again.effects).toEqual([]);
        p.send(moveAt(p.state, 'e4'));
        expect(p.send({ type: 'next' }).state).toMatchObject({
            phase: 'turn',
            expected: 'Nf3',
            hint: 'none',
        });
    });

    it('keeps its text on the step for the UI to show', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        p.send({ type: 'hint' });
        const state = p.state;
        expect(state.phase === 'turn' && state.step.texts.hint).toBe('The king pawn');
    });
});

describe('show the move', () => {
    const lesson = lessonOf('1. e4 e5 2. Nf3 *', WHITE);

    it("asks for an arrow over the expected move's squares and still needs the move", () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        const turn = p.state;
        const result = reduceLesson(turn, { type: 'showMove' });
        expect(result.state).toBe(turn);
        expect(result.effects).toEqual([{ type: 'arrow', from: 'e2', to: 'e4' }]);
        expect(p.send({ type: 'next' }).effects).toEqual([]);
        expect(p.state).toBe(turn);
        expect(p.send(moveAt(p.state, 'e4')).state.phase).toBe('waiting');
    });

    it('is offered again after a wrong move', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        p.send({ type: 'showMove' });
        p.send(moveAt(p.state, 'd4'));
        const pending = p.state;
        expect(reduceLesson(pending, { type: 'showMove' }).state).toBe(pending);
        p.send({ type: 'retry' });
        expect(p.send({ type: 'showMove' }).effects).toEqual([
            { type: 'arrow', from: 'e2', to: 'e4' },
        ]);
    });

    it('draws the promotion square', () => {
        const p = drive(lessonOf('1. a8=Q Kg6 *', WHITE, { fen: FEN_PROMOTION }));
        p.send({ type: 'start' });
        expect(p.send({ type: 'showMove' }).effects).toEqual([
            { type: 'arrow', from: 'a7', to: 'a8' },
        ]);
    });
});

describe('timers', () => {
    const lesson = lessonOf('1. e4 e5 2. Nf3 Nc6 *', WHITE);

    it('ignores a timeout whose token is not the current one', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        p.send(moveAt(p.state, 'e4'));
        const waiting = p.state;
        for (const token of [0, 2, 99]) {
            const result = reduceLesson(waiting, { type: 'timeout', token });
            expect(result.state).toBe(waiting);
            expect(result.effects).toEqual([]);
        }
        expect(p.send({ type: 'timeout', token: 1 }).effects).toEqual([
            { type: 'play', san: 'e5' },
        ]);
    });

    it('goes on at once on a next during an automatic wait, and the later timeout does nothing', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        expect(p.send(moveAt(p.state, 'e4')).effects).toEqual([
            { type: 'timer', ms: 300, token: 1 },
        ]);
        expect(p.send({ type: 'next' })).toEqual({
            state: {
                phase: 'turn',
                expected: 'Nf3',
                text: '',
                hint: 'none',
                transcript: ['student e4', 'opponent e5'],
            },
            effects: [{ type: 'play', san: 'e5' }],
        });
        const turn = p.state;
        const late = reduceLesson(turn, { type: 'timeout', token: 1 });
        expect(late.state).toBe(turn);
        expect(late.effects).toEqual([]);
    });

    it('goes on at once on a next during the pause before the first opponent move', () => {
        const p = drive(lessonOf('1. e4 e5 *', BLACK));
        p.send({ type: 'start' });
        expect(p.send({ type: 'next' }).effects).toEqual([{ type: 'play', san: 'e4' }]);
        const turn = p.state;
        expect(reduceLesson(turn, { type: 'timeout', token: 1 }).state).toBe(turn);
    });

    it('takes a wrong move back at once on a retry during the automatic take-back', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        expect(p.send(moveAt(p.state, 'd4')).effects).toEqual([
            { type: 'timer', ms: 600, token: 1 },
        ]);
        expect(p.send({ type: 'retry' }).effects).toEqual([{ type: 'takeBack' }]);
        const turn = p.state;
        expect(reduceLesson(turn, { type: 'timeout', token: 1 }).state).toBe(turn);
    });

    it('keeps a timer from before a reset stale', () => {
        const p = drive(lessonOf('1. e4 e5 *', BLACK));
        expect(p.send({ type: 'start' }).effects).toEqual([{ type: 'timer', ms: 300, token: 1 }]);
        p.send({ type: 'reset' });
        expect(p.send({ type: 'start' }).effects).toEqual([{ type: 'timer', ms: 300, token: 2 }]);
        const waiting = p.state;
        expect(reduceLesson(waiting, { type: 'timeout', token: 1 }).state).toBe(waiting);
    });
});

describe('events that do not fit', () => {
    const lesson = lessonOf('1. e4 e5 2. Nf3 Nc6 *', WHITE, {
        texts: { 0: { comment: 'Good' } },
    });

    function expectIgnored(state: LessonState, event: LessonEvent) {
        const result = reduceLesson(state, event);
        expect(result.state).toBe(state);
        expect(result.effects).toEqual([]);
    }

    it('ignores a move during the opponent turn', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        const e4 = moveAt(p.state, 'e4');
        p.send(e4);
        expectIgnored(p.state, play(lesson, 'Nc6', lesson.after(null)?.expected));
        expectIgnored(p.state, e4);
        const black = drive(lessonOf('1. e4 e5 *', BLACK));
        black.send({ type: 'start' });
        expectIgnored(black.state, play(lesson, 'e4'));
    });

    it('ignores a next on the student turn', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        expectIgnored(p.state, { type: 'next' });
    });

    it('ignores a retry with no wrong move on the board', () => {
        const p = drive(lesson);
        expectIgnored(p.state, { type: 'retry' });
        p.send({ type: 'start' });
        expectIgnored(p.state, { type: 'retry' });
        p.send(moveAt(p.state, 'e4'));
        expectIgnored(p.state, { type: 'retry' });
    });

    it('ignores a start during a lesson', () => {
        const p = drive(lesson);
        p.send({ type: 'start' });
        expectIgnored(p.state, { type: 'start' });
        p.send(moveAt(p.state, 'e4'));
        expectIgnored(p.state, { type: 'start' });
    });

    it('ignores hint, show the move and moves before the start', () => {
        const p = drive(lesson);
        expectIgnored(p.state, { type: 'hint' });
        expectIgnored(p.state, { type: 'showMove' });
        expectIgnored(p.state, play(lesson, 'e4'));
        expectIgnored(p.state, { type: 'next' });
        expectIgnored(p.state, { type: 'timeout', token: 0 });
    });

    it('ignores everything but reset after completion and reports completion once', () => {
        const p = drive(lessonOf('1. e4 e5 *', WHITE));
        p.send({ type: 'start' });
        p.send(moveAt(p.state, 'e4'));
        expect(p.send({ type: 'timeout', token: 1 }).effects).toEqual([
            { type: 'play', san: 'e5' },
            { type: 'complete' },
        ]);
        const done = p.state;
        const events: LessonEvent[] = [
            { type: 'start' },
            { type: 'next' },
            { type: 'retry' },
            { type: 'hint' },
            { type: 'showMove' },
            { type: 'timeout', token: 1 },
            { type: 'timeout', token: 2 },
            play(lesson, 'e4'),
        ];
        for (const event of events) {
            expectIgnored(done, event);
        }
    });

    it('reports completion once when the student plays the last move', () => {
        const p = drive(lessonOf('1. e4 *', WHITE, { texts: { 0: { comment: 'Done' } } }));
        p.send({ type: 'start' });
        expect(p.send(moveAt(p.state, 'e4')).effects).toEqual([{ type: 'complete' }]);
        expectIgnored(p.state, { type: 'next' });
    });
});

describe('a lesson without moves', () => {
    it('is complete after its start and shows the intro', () => {
        const p = drive(lessonOf('*', WHITE, { intro: 'Nothing to play' }));
        expect(p.send({ type: 'start' })).toEqual({
            state: { phase: 'complete', text: 'Nothing to play', transcript: [] },
            effects: [{ type: 'complete' }],
        });
    });
});

describe('reset', () => {
    const lesson = lessonOf('1. e4 (1. d4 { No }) e5 2. Nf3 Nc6 *', WHITE, {
        intro: 'Again',
        texts: { 0: { comment: 'Yes' } },
    });
    const expected = {
        state: { phase: 'intro', text: 'Again', transcript: [] },
        effects: [],
    };

    function reach(events: ((state: LessonState) => LessonEvent)[]) {
        const p = drive(lesson);
        for (const event of events) {
            p.send(event(p.state));
        }
        return p;
    }

    const start = () => ({ type: 'start' }) as const;
    const next = () => ({ type: 'next' }) as const;
    const tick = (s: LessonState): LessonEvent => ({
        type: 'timeout',
        token: s.phase === 'waiting' && s.timer !== null ? s.timer : -1,
    });

    it.each([
        ['intro', []],
        ['turn', [start]],
        ['wrong', [start, (s: LessonState) => moveAt(s, 'd4')]],
        ['takingBack', [start, (s: LessonState) => moveAt(s, 'c4')]],
        ['waiting for next', [start, (s: LessonState) => moveAt(s, 'e4')]],
        [
            'waiting for a timer',
            [start, (s: LessonState) => moveAt(s, 'e4'), next, (s) => moveAt(s, 'Nf3')],
        ],
        [
            'complete',
            [start, (s: LessonState) => moveAt(s, 'e4'), next, (s) => moveAt(s, 'Nf3'), tick],
        ],
    ] as [string, ((state: LessonState) => LessonEvent)[]][])(
        'returns to the intro with an empty transcript from %s',
        (_, events) => {
            const p = reach(events);
            expect(p.send({ type: 'reset' })).toEqual(expected);
            expect(p.send({ type: 'start' }).state).toMatchObject({
                phase: 'turn',
                text: 'Again',
                transcript: [],
            });
        },
    );
});

describe('random lessons and random events', () => {
    const POOL: { fen?: string; pgn: string }[] = [
        { pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *' },
        { pgn: '1. d4 d5 2. c4 e6 3. Nc3 *' },
        { pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 *' },
        { fen: FEN_BLACK, pgn: '1... Kf8 2. Rd8+ Ke7 *' },
        { fen: FEN_PROMOTION, pgn: '1. a8=Q Kg6 2. Qb8 *' },
        { pgn: '1. f3 e5 2. g4 Qh4# *' },
    ];
    const PLANS: ItemPlan[] = [
        WHITE,
        BLACK,
        { mode: 'memorize', side: 'white' },
        { mode: 'memorize', side: 'black' },
    ];

    function random(seed: number) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function randomLesson(rand: () => number): Lesson {
        const base = POOL[Math.floor(rand() * POOL.length)];
        const chess = new Chess({ pgn: withFen(base.pgn, base.fen) });
        const history = chess.history();
        history.forEach((move, ply) => {
            const texts: Partial<MoveTexts> = {};
            if (rand() < 0.4) texts.comment = `comment ${ply}`;
            if (rand() < 0.3) texts.hint = `hint ${ply}`;
            if (rand() < 0.3) texts.wrong = `wrong ${ply}`;
            writeMoveTexts(chess, move, texts);
            if (rand() < 0.4) {
                chess.seek(move.previous);
                const others = chess
                    .moves({ disableNullMoves: true })
                    .filter((m) => m.san !== move.san);
                const count = 1 + Math.floor(rand() * 2);
                for (const other of others.slice(0, count)) {
                    chess.seek(move.previous);
                    const alt = chess.move(other.san);
                    if (alt && rand() < 0.6) {
                        writeMoveTexts(chess, alt, { comment: `answered ${ply} ${other.san}` });
                    }
                }
            }
        });
        if (rand() < 0.5) writeIntro(chess, 'intro');
        return readLesson(new Chess({ pgn: chess.renderPgn() }), PLANS[Math.floor(rand() * 4)]);
    }

    function mainline(lesson: Lesson) {
        const steps = [];
        for (let step = lesson.after(null); step; step = lesson.after(step.expected)) {
            steps.push(step);
        }
        return steps;
    }

    /** Carries out effects on a board the way a UI would, and checks every play-out against the main line. */
    function board(lesson: Lesson) {
        const line = mainline(lesson);
        const chess = new Chess({ fen: line[0].expected.before });
        const onLine = () => {
            const path: Move[] = [];
            for (let m = chess.currentMove(); m; m = m.previous) path.unshift(m);
            return path.every((m, i) => m.san === line[i]?.expected.san) ? path.length : -1;
        };
        return {
            legalMoves: () => chess.moves({ disableNullMoves: true }),
            studentMoves(move: { from: string; to: string; promotion?: string }) {
                expect(chess.move(move as never)).not.toBeNull();
            },
            apply(effect: LessonEffect) {
                switch (effect.type) {
                    case 'play': {
                        const ply = onLine();
                        expect(ply).toBeGreaterThanOrEqual(0);
                        expect(effect.move).toBe(line[ply].expected);
                        expect(line[ply].by).toBe('opponent');
                        chess.move(effect.move.san);
                        return;
                    }
                    case 'takeBack':
                        expect(onLine()).toBe(-1);
                        chess.seek(chess.currentMove()?.previous ?? null);
                        return;
                    case 'arrow':
                    case 'timer':
                    case 'complete':
                        return;
                    default:
                        unreachable(effect);
                }
            },
        };
    }

    it('never throws, plays out only the expected move and reports completion at most once a run', () => {
        const rand = random(20261127);
        const seen = new Set<string>();
        for (let run = 0; run < 120; run++) {
            const lesson = randomLesson(rand);
            let b = board(lesson);
            let state = initialLessonState(lesson);
            let tokens: number[] = [];
            let completions = 0;
            for (let i = 0; i < 80; i++) {
                const roll = rand();
                let event: LessonEvent;
                if (roll < 0.05) event = { type: 'start' };
                else if (roll < 0.07) event = { type: 'reset' };
                else if (roll < 0.12) event = { type: 'hint' };
                else if (roll < 0.17) event = { type: 'showMove' };
                else if (roll < 0.27) event = { type: 'next' };
                else if (roll < 0.35) event = { type: 'retry' };
                else if (roll < 0.5) {
                    const token = rand() < 0.7 ? tokens[tokens.length - 1] : tokens[0];
                    event = { type: 'timeout', token: token ?? 0 };
                } else if (roll < 0.75 && state.phase === 'turn') {
                    event = { type: 'move', move: state.step.expected };
                } else {
                    const moves = b.legalMoves();
                    const m = moves[Math.floor(rand() * moves.length)];
                    event = m
                        ? { type: 'move', move: { from: m.from, to: m.to, promotion: m.promotion } }
                        : { type: 'next' };
                }
                const before = state;
                const result = reduceLesson(state, event);
                state = result.state;
                if (event.type === 'move' && before.phase === 'turn' && state !== before) {
                    b.studentMoves(event.move);
                }
                if (event.type === 'reset' && state !== before) {
                    completions = 0;
                    tokens = [];
                    // The UI rebuilds the board for a new run.
                    b = board(lesson);
                }
                seen.add(state.phase);
                for (const effect of result.effects) {
                    seen.add(effect.type);
                    b.apply(effect);
                    if (effect.type === 'timer') tokens.push(effect.token);
                    if (effect.type === 'complete') completions++;
                }
                expect(completions).toBeLessThanOrEqual(1);
            }
        }
        // Phases and effect types the stream reached; `complete` is both.
        expect([...seen].sort()).toEqual([
            'arrow',
            'complete',
            'intro',
            'play',
            'takeBack',
            'takingBack',
            'timer',
            'turn',
            'waiting',
            'wrong',
        ]);
    }, 20_000);

    it('brings a student who always plays the expected move to completion within three events a move', () => {
        const rand = random(7);
        for (let run = 0; run < 300; run++) {
            const lesson = randomLesson(rand);
            const line = mainline(lesson);
            let { state, effects } = reduceLesson(initialLessonState(lesson), { type: 'start' });
            let events = 1;
            let completions = effects.filter((e) => e.type === 'complete').length;
            while (state.phase !== 'complete') {
                let event: LessonEvent;
                if (state.phase === 'turn') {
                    event = { type: 'move', move: state.step.expected };
                } else if (state.phase === 'waiting') {
                    event =
                        state.timer !== null && rand() < 0.5
                            ? { type: 'timeout', token: state.timer }
                            : { type: 'next' };
                } else {
                    throw new Error(`a perfect student reached ${state.phase}`);
                }
                ({ state, effects } = reduceLesson(state, event));
                events++;
                completions += effects.filter((e) => e.type === 'complete').length;
                expect(events).toBeLessThanOrEqual(3 * line.length);
            }
            expect(completions).toBe(1);
            expect(state.transcript.map((e) => [e.san, e.by])).toEqual(
                line.map((step) => [step.expected.san, step.by]),
            );
        }
    });
});
