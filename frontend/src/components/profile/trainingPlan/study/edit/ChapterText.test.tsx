import { ChessContext } from '@/board/pgn/PgnBoard';
import GameComment from '@/board/pgn/pgnText/GameComment';
import Variation from '@/board/pgn/pgnText/Variation';
import { renderWithIntl } from '@/i18n/intl.test';
import { Chess } from '@jackstenglein/chess';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ItemPlan, newCourse, readIntro, readLesson } from '../courseEditor';
import { allowSubscriberCourses } from '../courseEditor/testing/memberCourses';
import { member } from '../overviewFixtures';
import { ChapterTextProvider } from './ChapterText';

beforeEach(allowSubscriberCourses);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
});

function openChapter(
    plan: ItemPlan = { mode: 'lesson', side: 'white' },
    handleScroll: (target: HTMLElement | null) => void = () => undefined,
) {
    const result = newCourse(
        { api: { getCourse: vi.fn(), setCourse: vi.fn() }, user: member },
        { family: 'personal', name: 'Open games' },
    );
    if (!result.ok) throw Error(result.error);
    const { editor } = result;
    const section = editor.apply({ type: 'addSection', name: 'First moves' });
    if (!section.ok || !section.created.section) throw Error('Expected a section');
    editor.apply({
        type: 'addItems',
        to: { section: section.created.section },
        games: [{ pgn: '1. e4 (1. d4) e5 2. Nf3 *', settings: plan }],
        untitled: 'Game',
    });
    const item = editor.getState().outline.sections[0].items[0];
    const chess = new Chess({ pgn: item.pgn });
    chess.seek(null);
    const binding = editor.bindBoard(item.id, chess);
    renderWithIntl(
        <ChessContext.Provider value={{ chess }}>
            <ChapterTextProvider binding={binding} chess={chess} plan={plan}>
                <GameComment />
                <Variation handleScroll={handleScroll} />
            </ChapterTextProvider>
        </ChessContext.Provider>,
    );
    return chess;
}

const field = (name: string) => screen.getByRole('textbox', { name });
function type(name: string, value: string) {
    fireEvent.change(field(name), { target: { value } });
}

describe('chapter text in the move list', () => {
    it('edits the intro, the two student prompts, the opponent comment and a variation answer', () => {
        const chess = openChapter();
        type('Chapter intro', 'Look at the centre.');
        expect(field('Chapter intro')).toHaveValue('Look at the centre.');
        expect(readIntro(chess)).toBe('Look at the centre.');
        const [first, reply, uncommented] = chess.history();
        act(() => {
            chess.seek(first);
        });
        type('Comment', 'The e-pawn takes space.');
        expect(field('Comment')).toHaveValue('The e-pawn takes space.');
        type('Hint', 'Use the e-pawn.');
        expect(field('Hint')).toHaveValue('Use the e-pawn.');
        type('If the student plays anything else', 'Try a central pawn.');
        expect(field('If the student plays anything else')).toHaveValue('Try a central pawn.');
        act(() => {
            chess.seek(reply);
        });
        expect(screen.getAllByRole('textbox')).toHaveLength(1);
        type('Comment', 'Black replies in kind.');
        act(() => {
            chess.seek(uncommented);
        });
        expect(field('Comment')).toHaveValue('');
        expect(field('Hint')).toHaveValue('');
        act(() => {
            chess.seek(first.variations[0][0]);
        });
        expect(screen.getAllByRole('textbox')).toHaveLength(1);
        type('Why this move is wrong', 'Try the other central pawn.');

        const reloaded = new Chess({ pgn: chess.renderPgn() });
        const lesson = readLesson(reloaded, { mode: 'lesson', side: 'white' });
        expect(lesson.intro).toBe('Look at the centre.');
        expect(lesson.after(null)).toMatchObject({
            texts: {
                comment: 'The e-pawn takes space.',
                hint: 'Use the e-pawn.',
                wrong: 'Try a central pawn.',
            },
            answered: [{ feedback: 'Try the other central pawn.' }],
        });
        expect(lesson.step(reloaded.history()[1])?.texts.comment).toBe('Black replies in kind.');
    });

    it('keeps the focused hint in view while the author types', () => {
        const handleScroll = vi.fn();
        const chess = openChapter({ mode: 'lesson', side: 'white' }, handleScroll);
        act(() => {
            chess.seek(chess.history()[0]);
        });
        act(() => {
            field('Hint').focus();
        });
        handleScroll.mockClear();
        type('Hint', 'Look in the centre.');
        expect(handleScroll).not.toHaveBeenCalled();
    });

    it('shows the reason beside a refused intro or comment and preserves the last accepted text', () => {
        const chess = openChapter({ mode: 'read', side: 'black' });
        type('Chapter intro', 'Start here.');
        type('Chapter intro', 'Start [%again].');
        expect(field('Chapter intro')).toHaveAccessibleDescription(
            'PGN cannot store [% in this field.',
        );
        expect(readIntro(chess)).toBe('Start here.');

        const first = chess.history()[0];
        act(() => {
            chess.seek(first);
        });
        expect(screen.getAllByRole('textbox')).toHaveLength(1);
        type('Comment', 'A sound move.');
        type('Comment', 'A } move.');
        expect(field('Comment')).toHaveAccessibleDescription('PGN cannot store } in this field.');
        expect(field('Comment')).toHaveValue('A sound move.');
        expect(first.commentAfter).toBe('A sound move.');
        type('Comment', 'A good move.');
        expect(field('Comment')).not.toHaveAttribute('aria-invalid', 'true');
        expect(first.commentAfter).toBe('A good move.');
    });
});
