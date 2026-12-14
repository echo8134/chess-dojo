import { Chess } from '@jackstenglein/chess';
import { describe, expect, it } from 'vitest';
import {
    ITEM_TAGS,
    escapeText,
    readItemFacts,
    writeIntro,
    writeMoveTexts,
    writeTags,
} from './itemPgn';
import { readLesson } from './lesson';
import { ItemPlan } from './model';

const WHITE: ItemPlan = { mode: 'lesson', side: 'white' };
const BLACK: ItemPlan = { mode: 'lesson', side: 'black' };
const FEN_BLACK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1';

function game(pgn: string): Chess {
    return new Chess({ pgn });
}

function render(chess: Chess): string {
    return chess.renderPgn();
}

describe('start of the game', () => {
    it('returns the intro and first hint when the student moves first', () => {
        const chess = new Chess();
        chess.move('e4');
        chess.move('e5');
        writeIntro(chess, 'Welcome to the game');
        writeMoveTexts(chess, chess.history()[0], { hint: 'Take the centre' });
        const lesson = readLesson(game(render(chess)), WHITE);
        expect(lesson.intro).toBe('Welcome to the game');
        expect(lesson.after(null)?.texts.hint).toBe('Take the centre');
        expect(lesson.after(null)?.by).toBe('student');
    });

    it('starts from a FEN with Black to move', () => {
        const chess = new Chess({ fen: FEN_BLACK });
        chess.move('Kf8');
        writeIntro(chess, 'Black to play');
        writeMoveTexts(chess, chess.history()[0], { hint: 'Step aside' });
        const plan = { mode: 'lesson', side: 'black' } as const;
        const lesson = readLesson(game(render(chess)), plan);
        expect(lesson.intro).toBe('Black to play');
        expect(lesson.after(null)?.texts.hint).toBe('Step aside');
        expect(lesson.after(null)?.by).toBe('student');
    });

    it('gives the intro and no first step for an item without moves', () => {
        const chess = new Chess();
        writeIntro(chess, 'Nothing to play yet');
        const lesson = readLesson(game(render(chess)), WHITE);
        expect(lesson.intro).toBe('Nothing to play yet');
        expect(lesson.after(null)).toBeUndefined();
    });

    it('keeps the intro through three render and parse cycles', () => {
        const chess = new Chess();
        chess.move('e4');
        writeIntro(chess, 'Intro with ] and (parens) here');
        let pgn = render(chess);
        for (let i = 0; i < 3; i++) {
            pgn = render(game(pgn));
        }
        expect(readLesson(game(pgn), WHITE).intro).toBe('Intro with ] and (parens) here');
    });
});

describe('who plays', () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 *';

    it('alternates from white', () => {
        const lesson = readLesson(game(pgn), WHITE);
        expect(walk(lesson).map((step) => step.by)).toEqual([
            'student',
            'opponent',
            'student',
            'opponent',
        ]);
    });

    it('alternates from black', () => {
        const lesson = readLesson(game(pgn), BLACK);
        expect(walk(lesson).map((step) => step.by)).toEqual([
            'opponent',
            'student',
            'opponent',
            'student',
        ]);
    });

    it('starts with the student for black from a FEN with Black to move', () => {
        const chess = new Chess({ fen: FEN_BLACK });
        chess.move('Kf8');
        chess.move('Rd8+');
        const lesson = readLesson(game(render(chess)), BLACK);
        expect(walk(lesson).map((step) => step.by)).toEqual(['student', 'opponent']);
    });

    it('assigns every move to the student in memorize mode', () => {
        const lesson = readLesson(game(pgn), { mode: 'memorize', side: 'white' });
        expect(walk(lesson).map((step) => step.by)).toEqual(Array(4).fill('student'));
    });
});

function walk(lesson: ReturnType<typeof readLesson>) {
    const steps = [];
    for (let step = lesson.after(null); step; step = lesson.after(step.expected)) {
        steps.push(step);
    }
    return steps;
}

describe('following the main line', () => {
    const chess = game('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *');
    const lesson = readLesson(chess, WHITE);
    const history = chess.history();

    it('walks the main line and ends with undefined', () => {
        expect(walk(lesson).map((step) => step.expected.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
        expect(lesson.after(history[3])).toBeUndefined();
    });

    it('step returns the step for a mainline move', () => {
        expect(lesson.step(history[1])?.expected).toBe(history[1]);
        expect(lesson.step(history[1])).toEqual(lesson.after(history[0]));
    });

    it('step returns undefined for a move inside a variation', () => {
        const inside = history[1].variations[0][0];
        expect(inside.san).toBe('c5');
        expect(lesson.step(inside)).toBeUndefined();
        expect(lesson.step(inside.next as never)).toBeUndefined();
    });
});

describe('answered', () => {
    it('lists the first move of each variation with its comment, in order', () => {
        const chess = game(
            '1. e4 e5 (1... c5 { Sicilian } 2. Nf3 (2. c3 { deep })) (1... e6) 2. Nf3 *',
        );
        const step = readLesson(chess, WHITE).after(chess.history()[0]);
        expect(step?.expected.san).toBe('e5');
        expect(step?.answered.map(({ move, feedback }) => [move.san, feedback])).toEqual([
            ['c5', 'Sicilian'],
            ['e6', ''],
        ]);
    });

    it('is empty without variations', () => {
        const chess = game('1. e4 e5 *');
        expect(readLesson(chess, WHITE).after(null)?.answered).toEqual([]);
    });
});

describe('decoded texts', () => {
    it('returns hint and wrong text exactly, and the plain comment', () => {
        const hint = 'a ] b\nline two';
        const wrong = ') starts here (and ] ends';
        const chess = new Chess();
        chess.move('e4');
        const [e4] = chess.history();
        writeMoveTexts(chess, e4, { comment: 'Plain comment', hint, wrong });
        const step = readLesson(game(render(game(render(chess)))), WHITE).after(null);
        expect(step?.texts).toEqual({ comment: 'Plain comment', hint, wrong });
    });
});

describe('lesson text in working copies', () => {
    it('keeps key, title, mode, side, intro, hint and wrong text through the game service steps', () => {
        const chess = new Chess();
        chess.move('e4');
        chess.move('e5');
        writeIntro(chess, 'Intro');
        writeMoveTexts(chess, chess.history()[0], { hint: 'Hint ] (x)', wrong: ') no\nway' });
        const pgn = writeTags(render(chess), {
            [ITEM_TAGS.key]: escapeText('a/1'),
            [ITEM_TAGS.title]: escapeText('Lesson one'),
            [ITEM_TAGS.mode]: 'lesson',
            [ITEM_TAGS.side]: 'black',
        });

        // Match getGame in backend/pgnService/game/create.ts when creating a copy.
        const created = new Chess({ pgn });
        created.setHeader('White', created.header().tags.White?.trim() || '?');
        created.setHeader('Black', created.header().tags.Black?.trim() || '??');
        created.setHeader('Result', created.header().tags.Result?.trim() || '*');
        created.setHeader('PlyCount', `${created.plyCount()}`);
        const stored = created.renderPgn();

        const facts = readItemFacts(stored);
        expect(facts).toMatchObject({
            id: 'a/1',
            title: 'Lesson one',
            mode: 'lesson',
            side: 'black',
        });
        const step = readLesson(game(stored), { mode: 'lesson', side: 'black' });
        expect(step.intro).toBe('Intro');
        expect(step.after(null)?.texts).toMatchObject({ hint: 'Hint ] (x)', wrong: ') no\nway' });
    });
});
