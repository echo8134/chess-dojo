/**
 * Decode lesson text for the player. The player manages its `Chess` instance, timing and feedback
 * without parsing tags, commands or escapes.
 */
import { Chess, Move } from '@jackstenglein/chess';
import { readIntro, readMoveTexts } from './itemPgn';
import { ItemPlan, MoveTexts } from './model';

/** One move of the lesson's main line with everything the player may show around it. */
export interface LessonStep {
    /** The mainline move to find or to play out. */
    expected: Move;
    /** The student finds a `student` move. The player makes an `opponent` move automatically. */
    by: 'student' | 'opponent';
    /**
     * Show `hint` on request before the move and `comment` after the move. Use `wrong` when the
     * student misses the expected move and no variation supplies feedback.
     */
    texts: MoveTexts;
    /**
     * Each variation offers an alternative to the expected move. Use its first move and the
     * comment after that move for feedback.
     */
    answered: { move: Move; feedback: string }[];
}

export interface Lesson {
    plan: ItemPlan;
    /** The text before the first move. */
    intro: string;
    /**
     * Return the next mainline step. Pass null to start with the first step. At the end of the
     * line, return undefined.
     */
    after(move: Move | null): LessonStep | undefined;

    /**
     * Find the step for the selected move so the editor can show the corresponding lesson field.
     * Return undefined for moves outside the main line.
     */
    step(move: Move): LessonStep | undefined;
}

/**
 * @param chess The player's game, loaded from the item's PGN.
 * @param plan The outline's item plan. The student plays `plan.side`, or both sides in Memorize
 *     mode.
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
