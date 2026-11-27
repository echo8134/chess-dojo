/**
 * Domain types of the course editor. Nothing in this file names a chapter, a module, a PGN tag
 * or an HTTP status. Both UIs, the reader and the lesson player see only these types.
 */

declare const brand: unique symbol;
type Brand<T, Name extends string> = T & { readonly [brand]: Name };

/**
 * The part of a reader item key after `course:{type}/{courseId}/`. The item's PGN carries it in
 * the StudyKey tag, so it moves with the item. An item that existed before the editor keeps the
 * positional value it already had, for example `3b24...a962/17`.
 */
export type ItemId = Brand<string, 'ItemId'>;

/**
 * `lesson` is a mode of its own: the student plays one side of the main line, and the author's
 * comment, hint and wrong-move text guide every move. `solve` is a puzzle without guidance.
 */
export const ITEM_MODES = ['read', 'solve', 'memorize', 'lesson'] as const;
export type ItemMode = (typeof ITEM_MODES)[number];

export type Side = 'white' | 'black';

/** What an item's own PGN says. Both fields can defer. */
export interface ItemSettings {
    /** `inherit` follows the course's default mode, then the position, as `resolvePlan` states. */
    mode: ItemMode | 'inherit';
    /** `auto` follows the position, as `resolvePlan` states. */
    side: Side | 'auto';
}

/**
 * What the reader does with an item, with every default applied. It always comes from the
 * course item. A member's working copy supplies the member's annotations and never the plan.
 */
export interface ItemPlan {
    mode: ItemMode;
    /** The side the student plays, and the side at the bottom of the board. */
    side: Side;
}

/** One game ready to become an item. `readPgnImport` and `blankGame` produce it. */
export interface NewGame {
    /**
     * The game's PGN without foreign tags, without the editor's own tags and without a working
     * copy's tags. What those tags said is in `title` and `settings`.
     */
    pgn: string;
    title?: string;
    /** Settings the PGN itself asked for. They win over the dialog's defaults. */
    settings: Partial<ItemSettings>;
}

export type ImportProblem =
    | { game: number; kind: 'unreadable'; detail: string }
    /** The chess library stops at an illegal move without an error. `readMoves` is how far it got. */
    | { game: number; kind: 'cutShort'; readMoves: number; detail: string };

export interface PgnImport {
    /** Only games the chess library reads completely. */
    games: NewGame[];
    problems: ImportProblem[];
}

/**
 * A plain comment or intro that would change the PGN around it. `found` is the first of the
 * three substrings in the text. Nothing was written.
 */
export interface UnsafeText {
    kind: 'unsafeText';
    found: '{' | '}' | '[%';
}

export type TextResult = { ok: true } | { ok: false; error: UnsafeText };

/** The lesson texts of one move. An empty string means the text is absent. */
export interface MoveTexts {
    /** The ordinary PGN comment after the move. Read mode shows it. */
    comment: string;
    /** Shown when the student asks for help before playing this move. Read mode never shows it. */
    hint: string;
    /** Shown when the student plays any other move. Read mode never shows it. */
    wrong: string;
}
