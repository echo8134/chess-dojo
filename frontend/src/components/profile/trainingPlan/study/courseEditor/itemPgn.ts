/**
 * Everything that knows how one item is written in PGN: the header tags for identity, title,
 * mode and side, the comment commands for hints and wrong-move texts, the escaping, and the
 * translation of foreign tags at import. No other file names a tag or a command.
 *
 * An item's tags have one write path, `writeTags`, which works on the stored PGN text and never
 * touches the movetext. The open item's board owns the movetext, and `takeBoardPgn` keeps the
 * board from ever deciding a tag.
 */
import {
    STUDY_EXPORT_HEADER,
    STUDY_ITEM_HEADER,
    STUDY_STAMP_HEADER,
} from '@/components/profile/trainingPlan/study/copies';
import { Chess, CommentType, Move } from '@jackstenglein/chess';
import { parseGame } from '@jackstenglein/pgn-parser';
import {
    ITEM_MODES,
    ImportProblem,
    ItemId,
    ItemMode,
    ItemPlan,
    ItemSettings,
    MilestoneText,
    MoveTexts,
    NewGame,
    PgnImport,
    Side,
    TextResult,
    UnsafeText,
} from './model';

/** The tags the editor owns in an item's PGN. `StudyMode` already exists in the reader. */
export const ITEM_TAGS = {
    key: 'StudyKey',
    title: 'StudyTitle',
    mode: 'StudyMode',
    side: 'StudySide',
    description: 'StudyMilestoneDescription',
    tasks: 'StudyMilestoneTasks',
} as const;

/** Tags a working copy carries. Import removes them, so a pasted copy becomes a fresh item. */
const COPY_TAGS = [STUDY_ITEM_HEADER, STUDY_STAMP_HEADER, STUDY_EXPORT_HEADER] as const;

/**
 * The comment commands on a move, named like the repository's own `dojoEngine` and
 * `dojoComment`. Read mode shows comment text only, so these stay hidden from the student.
 */
const LESSON_COMMANDS = { hint: 'dojoHint', wrong: 'dojoWrong' } as const;

/**
 * Foreign tags, translated once at import and then removed from the PGN. After import nothing
 * in the stored item says where it came from. A `null` entry is removed without a translation.
 */
const FOREIGN_TAGS: Record<string, ((value: string) => Partial<ItemFacts>) | null> = {
    ChapterName: (value) => ({ title: value }),
    ChapterMode: (value) => (value === 'gamebook' ? { mode: 'lesson' } : {}),
    Orientation: (value) => (value === 'white' || value === 'black' ? { side: value } : {}),
    StudyName: null,
    ChapterURL: null,
};

const START_POSITION = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const ITEM_ID = /^\P{Cc}{1,200}$/u;
/**
 * One tag and the blanks after it, up to and including one line break. The name is wider than
 * the library's [-a-zA-Z0-9_.], so every tag the library reads is read here too. A line break
 * is optional, so tags that share a line read as several tags, as the library reads them.
 */
const TAG = /[ \t]*\[[ \t]*([^\s[\]"]+)\s+"((?:[^"\\]|\\.)*)"[ \t]*\][ \t]*(?:\r?\n)?/y;

/** A tag change. `null` removes the tag. Values are already escaped. */
export type TagPatch = Record<string, string | null>;

/** What an item's tags say about it. */
export interface ItemFacts {
    id?: ItemId;
    milestone?: MilestoneText;
    title?: string;
    mode: ItemSettings['mode'];
    side: ItemSettings['side'];
}

/** The defaults an item falls back on. */
export interface PlanDefaults {
    /** The course's default mode. */
    mode?: ItemMode;
    /**
     * A board orientation from outside the PGN, for an item whose side still depends on where
     * it is kept: the module's orientation for a course item without StudyKey, the game's
     * orientation for a member's own game.
     */
    orientation?: Side;
}

/**
 * Makes a text safe as a tag value or as a command value by percent-encoding every character
 * the PGN layer cannot carry. One function serves both places. `unescapeText` reverses it.
 *
 * The set is measured on @jackstenglein/chess 2.2.21: `]` ends a command value, `)` at the
 * start of a value renders a PGN that no longer parses, a space before `)` is deleted, `\` and
 * `"` break a tag value, and control characters, U+2028, U+2029 and U+00A0 are turned into
 * spaces or dropped, with a line break making `setHeader` throw. Runs of spaces collapse and
 * edge spaces are trimmed. Everything else passes through, so a sentence without brackets
 * reads in the raw PGN as typed. A non-empty text never escapes to an empty one, so the
 * library's rule of dropping a falsy value cannot delete it.
 */
export function escapeText(text: string): string {
    return text.replace(
        /[%[\]{}()\\"]|[\p{Cc}\u{2028}\u{2029}\u{A0}]|^ | $| (?= )|(?<= ) /gu,
        (char) => (char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char)),
    );
}

/**
 * Decodes runs of `%XX` with upper-case hex digits. A run that is not valid UTF-8, such as a
 * lone `%E9` an admin typed into the form by hand, is left as typed. Never throws.
 */
export function unescapeText(value: string): string {
    return value.replace(/(?:%[0-9A-F]{2})+/g, (run) => {
        try {
            return decodeURIComponent(run);
        } catch {
            return run;
        }
    });
}

/**
 * Checks a plain comment before it is written. A comment is ordinary PGN text that read mode
 * shows, so it is not escaped, and three substrings change the PGN around it (measured):
 * `}` renders a PGN that no longer parses, `[%` is read back as a command and leaves the
 * text, and `{` breaks splitters that do not follow the grammar.
 *
 * @returns The first of `{`, `}`, `[%` found in the text, or undefined when the text is safe.
 */
export function checkPlainText(text: string): UnsafeText['found'] | undefined {
    return (['{', '}', '[%'] as const).find((unsafe) => text.includes(unsafe));
}

interface TagLine {
    name: string;
    value: string;
    line: string;
}

/**
 * The leading run of tags, and the offset where the rest of the text starts. White space
 * before the first tag is skipped, a byte order mark included, because a PGN typed into the
 * admin form or read from a file can start with either. A blank line ends the run, as it ends
 * the header for `presetMode`.
 */
function parseHead(pgn: string): { lines: TagLine[]; end: number } {
    const lines: TagLine[] = [];
    let end = pgn.length - pgn.trimStart().length;
    for (;;) {
        TAG.lastIndex = end;
        const match = TAG.exec(pgn);
        if (!match) break;
        lines.push({ name: match[1], value: match[2], line: match[0].trim() });
        end = TAG.lastIndex;
    }
    return { lines, end };
}

/**
 * The header tags of a PGN, read from the leading run of tag lines without parsing the moves.
 * Values are raw. Use `readItemFacts` for the editor's own tags.
 */
export function readTags(pgn: string): ReadonlyMap<string, string> {
    return new Map(parseHead(pgn).lines.map(({ name, value }) => [name, value]));
}

/**
 * Returns the PGN with the tags changed and the movetext byte for byte as it was. This is the
 * one write path for an item's tags.
 *
 * - A tag in the patch replaces its line in place. A new tag goes after the last tag line.
 * - A PGN without a header gets one, followed by one blank line.
 * - Running it twice with the same patch changes nothing the second time.
 */
export function writeTags(pgn: string, patch: TagPatch): string {
    const { lines, end } = parseHead(pgn);
    const eol = pgn.includes('\r\n') ? '\r\n' : '\n';
    // A Map, because a tag can be named like a property every object inherits.
    const changes = new Map(Object.entries(patch));
    const written = new Set<string>();
    const next: string[] = [];
    for (const { name, line } of lines) {
        const value = changes.get(name);
        if (value === undefined) {
            next.push(line);
            continue;
        }
        if (value !== null && !written.has(name)) {
            next.push(`[${name} "${value}"]`);
        }
        written.add(name);
    }
    for (const [name, value] of changes) {
        if (value !== null && !written.has(name)) {
            next.push(`[${name} "${value}"]`);
        }
    }
    if (next.length === lines.length && next.every((line, i) => line === lines[i].line)) {
        return pgn;
    }
    const rest = pgn.slice(end).replace(/^(?:[ \t]*\r?\n)+/, '');
    return next.length ? next.join(eol) + eol + eol + rest : rest;
}

/**
 * The one mapping from a domain change to tags. `inherit` and `auto` remove their tag, so an
 * item that defers stores nothing.
 */
export function itemTagPatch(change: Partial<ItemFacts>): TagPatch {
    const patch: TagPatch = {};
    if (change.id !== undefined) {
        patch[ITEM_TAGS.key] = escapeText(change.id);
    }
    if (change.title !== undefined) {
        patch[ITEM_TAGS.title] = change.title ? escapeText(change.title) : null;
    }
    if (change.mode !== undefined) {
        patch[ITEM_TAGS.mode] = change.mode === 'inherit' ? null : change.mode;
    }
    if (change.side !== undefined) {
        patch[ITEM_TAGS.side] = change.side === 'auto' ? null : change.side;
    }
    return patch;
}

export function milestoneTagPatch(milestone: Partial<MilestoneText>): TagPatch {
    const patch: TagPatch = {};
    for (const field of ['description', 'tasks'] as const) {
        const value = milestone[field];
        if (value !== undefined) patch[ITEM_TAGS[field]] = value ? escapeText(value) : null;
    }
    return patch;
}

/**
 * The stored PGN of the open item after an edit on its board: the board's moves, comments and
 * ordinary tags, with the item tags of the stored PGN. Whatever StudyKey, StudyTitle, StudyMode
 * or StudySide the board's PGN carries is dropped first, including one typed into the board's
 * tag editor, so a stale or hand-edited board can never change a setting.
 */
export function takeBoardPgn(stored: string, board: string): string {
    const tags = readTags(stored);
    const own: TagPatch = {};
    for (const name of Object.values(ITEM_TAGS)) {
        own[name] = tags.get(name) ?? null;
    }
    return writeTags(board, own);
}

/**
 * Parses the editor's tags at the boundary. An unknown mode or side reads as `inherit` or
 * `auto`. A StudyKey is unescaped, and reads as absent when it is empty, longer than 200
 * characters or holds a control character. Mode and side match without regard to case, as
 * `presetMode` always did.
 */
export function readItemFacts(pgn: string): ItemFacts {
    const tags = readTags(pgn);
    const facts: ItemFacts = { mode: 'inherit', side: 'auto' };
    const id = unescapeText(tags.get(ITEM_TAGS.key) ?? '');
    if (ITEM_ID.test(id)) {
        facts.id = id as ItemId;
    }
    const title = unescapeText(tags.get(ITEM_TAGS.title) ?? '');
    if (title) {
        facts.title = title;
    }
    const description = unescapeText(tags.get(ITEM_TAGS.description) ?? '');
    const tasks = unescapeText(tags.get(ITEM_TAGS.tasks) ?? '');
    if (description || tasks) facts.milestone = { description, tasks };
    const mode = tags.get(ITEM_TAGS.mode)?.toLowerCase();
    facts.mode = ITEM_MODES.find((known) => known === mode) ?? 'inherit';
    const side = tags.get(ITEM_TAGS.side)?.toLowerCase();
    facts.side = side === 'white' || side === 'black' ? side : 'auto';
    return facts;
}

function startsFromPosition(tags: ReadonlyMap<string, string>): boolean {
    const fen = tags.get('FEN');
    return fen ? !fen.startsWith(START_POSITION) : tags.get('SetUp') === '1';
}

/**
 * What the reader does with an item. This replaces `presetMode` in selectors.ts and the
 * module orientation in `courseBook`, and it returns the same answers for a PGN without tags.
 * A member's working copy does not change the answer: the reader calls this on the course
 * item, and the copy supplies only the member's annotations.
 *
 * mode: StudyMode tag, else defaults.mode, else `solve` for a position start (a FEN that is
 *       not the initial position, or SetUp "1"), else `read`.
 * side: StudySide tag, else by mode:
 *       read      defaults.orientation, else the side to move at the start
 *       memorize  white
 *       solve     the side to move at the start
 *       lesson    the side to move at the start
 */
export function resolvePlan(pgn: string, defaults: PlanDefaults): ItemPlan {
    const facts = readItemFacts(pgn);
    const tags = readTags(pgn);
    const fen = tags.get('FEN') ?? '';
    const positionStart = startsFromPosition(tags);
    const mode =
        facts.mode !== 'inherit'
            ? facts.mode
            : (defaults.mode ?? (positionStart ? 'solve' : 'read'));
    const toMove = fen.split(' ')[1] === 'b' ? 'black' : 'white';
    let side: Side;
    if (facts.side !== 'auto') {
        side = facts.side;
    } else if (mode === 'memorize') {
        side = 'white';
    } else if (mode === 'read') {
        side = defaults.orientation ?? toMove;
    } else {
        side = toMove;
    }
    return { mode, side };
}

function text(value: unknown): string {
    // A command without a value parses as `true`.
    return typeof value === 'string' ? value : '';
}

/**
 * The texts of one move, decoded.
 *
 * A hint and a wrong-move text both live on the move the student has to find, in the comment
 * after it. The library keeps commands only there. So the hint shown while the student thinks
 * at a position belongs to the next mainline move, and the start of the game needs no command
 * at all: its intro is the game comment and its hint is on the first move.
 */
export function readMoveTexts(move: Move): MoveTexts {
    return {
        comment: move.commentAfter ?? '',
        hint: unescapeText(text(move.commentDiag?.[LESSON_COMMANDS.hint])),
        wrong: unescapeText(text(move.commentDiag?.[LESSON_COMMANDS.wrong])),
    };
}

/**
 * Writes texts on a move of the live game. An empty text removes it.
 *
 * - comment goes through `checkPlainText` first. A refused comment writes nothing, not the
 *   other fields of the patch either.
 * - hint and wrong go through `escapeText`. The library skips a falsy command value when it
 *   renders, so '' deletes the command.
 */
export function writeMoveTexts(chess: Chess, move: Move, patch: Partial<MoveTexts>): TextResult {
    if (patch.comment !== undefined) {
        const found = checkPlainText(patch.comment);
        if (found) {
            return { ok: false, error: { kind: 'unsafeText', found } };
        }
        chess.setComment(patch.comment, CommentType.After, move);
    }
    if (patch.hint !== undefined) {
        chess.setCommand(LESSON_COMMANDS.hint, escapeText(patch.hint), move);
    }
    if (patch.wrong !== undefined) {
        chess.setCommand(LESSON_COMMANDS.wrong, escapeText(patch.wrong), move);
    }
    return { ok: true };
}

/** The text shown before the first move. It is the PGN game comment, plain text, visible in read mode. */
export function readIntro(chess: Chess): string {
    return chess.getComment(CommentType.After, null);
}

/** Writes the intro as the game comment, after `checkPlainText`. */
export function writeIntro(chess: Chess, intro: string): TextResult {
    const found = checkPlainText(intro);
    if (found) {
        return { ok: false, error: { kind: 'unsafeText', found } };
    }
    chess.setComment(intro, CommentType.After, null);
    return { ok: true };
}

interface Line {
    variations: Line[][];
}

/** The number of moves in a line and in all its variations. */
function countMoves(line: Line[]): number {
    return line.reduce(
        (total, move) => total + 1 + move.variations.reduce((n, v) => n + countMoves(v), 0),
        0,
    );
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Checks a PGN the board rendered before the draft accepts it. `checkPlainText` keeps unsafe
 * text out of the fields this module writes. This check is the backstop for every other way
 * text reaches the board, such as the existing comment editor, which passes its text straight
 * to `chess.setComment`. The library also drops moves after one it cannot read, without an
 * error.
 *
 * @returns ok when the PGN parses and has as many moves, in all lines, as the live game.
 */
export function checkSnapshot(
    chess: Chess,
    pgn: string,
): { ok: true } | { ok: false; detail: string } {
    let reloaded: Chess;
    try {
        reloaded = new Chess({ pgn });
    } catch (error) {
        return { ok: false, detail: messageOf(error) };
    }
    const expected = countMoves(chess.history());
    const actual = countMoves(reloaded.history());
    return actual === expected
        ? { ok: true }
        : { ok: false, detail: `The PGN reads ${actual} of ${expected} moves.` };
}

// A tag line: `[`, name, a quoted value in which `\"` does not end it, `]`.
const TAG_LINE = /\[\s*([^\s"\]]*)[^"\]\n]*"(?:[^"\\]|\\.)*"[^\]\n]*\]?/y;

/**
 * Cuts text into games in one pass, each exactly as it stands in the input, trimmed at both ends.
 *
 * A `{ }` comment runs to the next `}` and a `;` comment to the end of its line, whatever they
 * hold. Outside comments a game ends at a tag at the start of a line once it has movetext, or
 * after a blank line when the game has only a header and the tag is `Event`. Movetext-only games
 * cannot be told apart, so they stay one.
 */
function splitGames(text: string): string[] {
    const games: string[] = [];
    let start = -1;
    let hasMovetext = false;
    let newlines = 0;
    let atLineStart = true;
    let i = 0;
    while (i < text.length) {
        const char = text[i];
        if (/\s/.test(char)) {
            if (char === '\n') {
                atLineStart = true;
                newlines++;
            }
            i++;
            continue;
        }
        if (char === '[' && atLineStart) {
            TAG_LINE.lastIndex = i;
            const tag = TAG_LINE.exec(text);
            if (start >= 0 && (hasMovetext || (newlines >= 2 && tag?.[1] === 'Event'))) {
                games.push(text.slice(start, i).trimEnd());
                start = -1;
                hasMovetext = false;
            }
            if (start < 0) start = i;
            i += tag ? tag[0].length : 1;
        } else {
            if (start < 0) start = i;
            hasMovetext = true;
            if (char === '{') {
                const close = text.indexOf('}', i + 1);
                i = close < 0 ? text.length : close + 1;
            } else if (char === ';') {
                const end = text.indexOf('\n', i);
                i = end < 0 ? text.length : end;
            } else {
                i++;
            }
        }
        atLineStart = false;
        newlines = 0;
    }
    if (start >= 0) games.push(text.slice(start).trimEnd());
    return games;
}

/** A tag value as the parser reads it: `\"` and `\\` stand for `"` and `\`. */
function decodeTagValue(value: string): string {
    return value.replace(/\\(.)/g, '$1');
}

function isKnownName(name: string | undefined): name is string {
    return !!name && !/^\?+$/.test(name);
}

/**
 * Reads pasted or uploaded PGN text into games ready for `addItems`.
 *
 * It splits with `splitGames`, which follows the grammar, so a result token, a blank line or a
 * `[` inside a comment does not split a game. For each game, numbered from 1:
 * 1. A parse error is an `unreadable` problem.
 * 2. Fewer moves kept by the chess library than the parser saw is a `cutShort` problem.
 *    Problem games are left out.
 * 3. Foreign tags are translated into title and settings. The editor's own StudyTitle,
 *    StudyMode and StudySide win over them.
 * 4. Foreign tags, StudyKey, the editor's tags and COPY_TAGS are removed, so the item gets a
 *    fresh id and `addItems` writes its title and settings from the fields.
 * 5. Without any title, `White vs Black` is used when both names are known.
 * The movetext is stored as pasted. Nothing is re-rendered.
 */
export function readPgnImport(pgn: string): PgnImport {
    const games: NewGame[] = [];
    const problems: ImportProblem[] = [];
    const sections: NonNullable<PgnImport['sections']> = [];
    const studyNames = new Set<string>();
    for (const [index, source] of splitGames(pgn).entries()) {
        const game = index + 1;
        const tags = readTags(source);
        studyNames.add(decodeTagValue(tags.get('StudyName') ?? '').trim());
        let parsed: ReturnType<typeof parseGame>;
        let kept: number;
        try {
            parsed = parseGame(source);
            kept = countMoves(new Chess({ pgn: source }).history());
        } catch (error) {
            problems.push({ game, kind: 'unreadable', detail: messageOf(error) });
            continue;
        }
        const seen = countMoves(parsed.moves);
        if (kept < seen) {
            problems.push({
                game,
                kind: 'cutShort',
                readMoves: kept,
                detail: `Read ${kept} of ${seen} moves.`,
            });
            continue;
        }
        const item = newGame(source, tags);
        // A set-up position without moves is a chapter to solve or discuss, not a heading.
        if (seen === 0 && !startsFromPosition(tags)) {
            const event = tags.get('Event');
            const heading =
                !item.title && isKnownName(event)
                    ? { ...item, title: decodeTagValue(event) }
                    : item;
            if (!sections.length && games.length) sections.push({ games: [...games] });
            const comment = parsed.gameComment;
            const keep =
                comment &&
                Object.entries(comment).some(
                    ([key, value]) => key !== 'comment' || text(value).trim().length > 0,
                );
            sections.push({ heading, games: keep ? [heading] : [] });
        } else {
            sections.at(-1)?.games.push(item);
        }
        games.push(item);
    }
    const [studyName] = studyNames;
    return {
        games,
        problems,
        ...(studyNames.size === 1 && studyName ? { studyName } : {}),
        ...(sections.length ? { sections } : {}),
    };
}

function newGame(pgn: string, tags: ReadonlyMap<string, string>): NewGame {
    const foreign: Partial<ItemFacts> = {};
    for (const [name, translate] of Object.entries(FOREIGN_TAGS)) {
        const value = tags.get(name);
        if (translate && value !== undefined) {
            Object.assign(foreign, translate(decodeTagValue(value)));
        }
    }
    const own = readItemFacts(pgn);
    const settings: Partial<ItemSettings> = {};
    const mode = own.mode !== 'inherit' ? own.mode : foreign.mode;
    const side = own.side !== 'auto' ? own.side : foreign.side;
    if (mode) settings.mode = mode;
    if (side) settings.side = side;

    const white = tags.get('White');
    const black = tags.get('Black');
    const players =
        isKnownName(white) && isKnownName(black)
            ? `${decodeTagValue(white)} vs ${decodeTagValue(black)}`
            : undefined;
    const title = own.title ?? foreign.title ?? players;

    const removed: TagPatch = {};
    for (const name of [...Object.keys(FOREIGN_TAGS), ...Object.values(ITEM_TAGS), ...COPY_TAGS]) {
        removed[name] = null;
    }
    return {
        pgn: writeTags(pgn, removed),
        ...(title ? { title } : {}),
        ...(own.milestone ? { milestone: own.milestone } : {}),
        settings,
    };
}

/** A game without moves, from the initial position or from a FEN. For the empty-board and position tabs. */
export function blankGame(
    fen?: string,
): { ok: true; game: NewGame } | { ok: false; detail: string } {
    try {
        const chess = new Chess(fen ? { fen } : undefined);
        return { ok: true, game: { pgn: chess.renderPgn(), settings: {} } };
    } catch (error) {
        return { ok: false, detail: messageOf(error) };
    }
}
