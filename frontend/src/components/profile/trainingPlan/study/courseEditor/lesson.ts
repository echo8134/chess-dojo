/**
 * What the lesson player reads from an item. The player owns its `Chess`, its timing and its
 * feedback rules. It never reads a tag, a command or an escape itself.
 */
import { Chess, Move } from '@jackstenglein/chess';
import { readIntro, readMoveTexts } from './itemPgn';
import { ItemPlan, MoveTexts } from './model';

/** One move of the lesson's main line with everything the player may show around it. */
export interface LessonStep {
    /** The mainline move to find or to play out. */
    expected: Move;
    /** `student` when the student has to find the move, `opponent` when the player plays it out. */
    by: 'student' | 'opponent';
    /**
     * The expected move's texts.
     * - hint: shown on request while the student looks for the move
     * - wrong: shown after a move that is neither `expected` nor in `answered`
     * - comment: shown once the move is on the board
     */
    texts: MoveTexts;
    /**
     * Other moves the author answered. They are the first moves of the variations next to the
     * expected move, and `feedback` is the comment after each.
     */
    answered: { move: Move; feedback: string }[];
}

export interface Lesson {
    plan: ItemPlan;
    /** The text before the first move. */
    intro: string;
    /**
     * The step that follows `move` on the main line, or the first step when `move` is null.
     * Undefined at the end of the line.
     */
    after(move: Move | null): LessonStep | undefined;

    /**
     * The step whose expected move is `move`. Undefined for a move outside the main line. The
     * editor uses it to decide which lesson field belongs under a selected move.
     */
    step(move: Move): LessonStep | undefined;
}

/**
 * @param chess The player's game, loaded from the item's PGN.
 * @param plan The item's plan from the outline. `plan.side` decides `by` for every step.
 */
export function readLesson(chess: Chess, plan: ItemPlan): Lesson {
    const first = chess.history()[0];

    // A variation's first move is never the game's first mainline move.
    const onMainLine = (move: Move) => !!first && move.variation[0] === first;

    function stepOf(expected: Move): LessonStep {
        return {
            expected,
            by:
                plan.mode === 'memorize' || expected.color === plan.side[0]
                    ? 'student'
                    : 'opponent',
            texts: readMoveTexts(expected),
            answered: expected.variations.map((line) => ({
                move: line[0],
                feedback: line[0].commentAfter ?? '',
            })),
        };
    }

    return {
        plan,
        intro: readIntro(chess),
        after(move) {
            const expected = move ? move.next : (first ?? null);
            return expected ? stepOf(expected) : undefined;
        },
        step(move) {
            return onMainLine(move) ? stepOf(move) : undefined;
        },
    };
}
