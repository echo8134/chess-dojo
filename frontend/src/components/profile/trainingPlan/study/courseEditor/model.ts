/**
 * Domain types of the course editor. Nothing in this file names a chapter, a module, a PGN tag
 * or an HTTP status. Both UIs, the reader and the lesson player see only these types.
 */

import type {
    CourseAbout,
    CourseAboutField,
    CourseAboutKey,
    CourseKind,
    OfferedMode,
} from '@jackstenglein/chess-dojo-common/src/database/course';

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
export const ITEM_MODES = ['read', 'solve', 'memorize', 'lesson', 'book'] as const;
export type ItemMode = (typeof ITEM_MODES)[number];

export {
    DEFAULT_OFFERED_MODES,
    OFFERED_MODES,
} from '@jackstenglein/chess-dojo-common/src/database/course';
export type { OfferedMode } from '@jackstenglein/chess-dojo-common/src/database/course';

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
    milestone?: MilestoneText;
    /** The import found no moves and no set-up position. */
    emptyPage?: true;
    /**
     * The game's PGN without foreign tags, without the editor's own tags and without a working
     * copy's tags. What those tags said is in `title` and `settings`.
     */
    pgn: string;
    title?: string;
    /** Settings the PGN itself asked for. They win over the dialog's defaults. */
    settings: Partial<ItemSettings>;
}

export interface ImportSection {
    name: string;
    /** Append to this section in the original course. A continuation starts a section of the same name. */
    section?: SectionId;
    games: NewGame[];
}

export interface ImportOptions extends ItemSettings {
    emptyPagesAsBook?: boolean;
}

export const MEMBER_COURSE_LIMIT = 20;

export type ImportPlanError =
    | EditError
    | { kind: 'catalogueRequired' }
    | { kind: 'courseLimit'; owned: number; creating: number; limit: number };

export type ImportResult =
    | { ok: true; items: ItemId[] }
    | { ok: false; kind: 'stale' }
    | {
          ok: false;
          kind: 'save';
          part: string;
          partIndex: number;
          uncertain: boolean;
          save: SaveState;
      };

export interface ImportPreview {
    ok: true;
    canImport: boolean;
    parts: { name: string; ref: CourseRef; count: number }[];
    skipped: { title: string; bytes: number }[];
    /** Repeating confirmation resumes the same import, including after a lost response. */
    confirm(): ImportResult | Promise<ImportResult>;
}

export type ImportProblem =
    | { game: number; kind: 'unreadable'; detail: string }
    /** The chess library stops at an illegal move without an error. `readMoves` is how far it got. */
    | { game: number; kind: 'cutShort'; readMoves: number; detail: string };

export interface PgnImport {
    /** Only games the chess library reads completely. */
    games: NewGame[];
    problems: ImportProblem[];
    /** Present when every game in the source supplies the same nonempty study name. */
    studyName?: string;
    /** Available when a game has no moves. Only the group preceding the first heading has no heading. */
    sections?: { heading?: NewGame; games: NewGame[] }[];
}

/**
 * A plain comment or intro that would change the PGN around it. `found` is the first of the
 * three substrings in the text. Nothing was written.
 */
export interface UnsafeText {
    kind: 'unsafeText';
    found: '{' | '}' | '[%';
}

/** `released`: the board handle's binding has ended, so the board may hold another item. */
export type TextResult = { ok: true } | { ok: false; error: UnsafeText | { kind: 'released' } };

/** The lesson texts of one move. An empty string means the text is absent. */
export interface MoveTexts {
    /** The ordinary PGN comment after the move. Read mode shows it. */
    comment: string;
    /** Shown when the student asks for help before playing this move. Read mode never shows it. */
    hint: string;
    /** Shown when the student plays any other move. Read mode never shows it. */
    wrong: string;
}

/** The id of the first module of the section's stored chapter. It is stored, so it survives a reload. */
export type SectionId = Brand<string, 'SectionId'>;

export interface CourseRef {
    /** A CourseType value. A plain string, as in TaskMaterial, so an unknown type still loads. */
    type: string;
    id: string;
}

/** Who owns the rules for a course. `familyOf` in families.ts is the only place that decides it. */
export type CourseFamily = 'dojo' | 'personal';

/**
 * What the author calls the course. It is a label for the overview and a preset the settings
 * form offers for the default mode. Nothing else reads it.
 */
export { COURSE_KINDS } from '@jackstenglein/chess-dojo-common/src/database/course';
export type { CourseKind } from '@jackstenglein/chess-dojo-common/src/database/course';

/**
 * `editors` means only people who may edit the course can open it: the owner of a personal
 * course, admins for a Dojo course. `members` means the course is open to its readers.
 */
export type Audience = 'editors' | 'members';

export type MilestoneMode = 'off' | 'chapter' | 'section';
export const MILESTONE_TEXT_LIMIT = 2000;
export interface MilestoneText {
    description: string;
    tasks: string;
}

export interface CourseSettings {
    about?: CourseAbout;
    milestoneMode?: MilestoneMode;
    name: string;
    kind?: CourseKind;
    /** The mode of every item whose own mode is `inherit`. */
    defaultMode?: ItemMode;
    /** Missing offers Read and Solve. An empty list offers only the chapter's mode. */
    offeredModes?: OfferedMode[];
    audience: Audience;
    /** Whether members may clone, download or copy the items as PGN. */
    allowExport: boolean;
}

export interface ItemView {
    milestone?: MilestoneText;
    id: ItemId;
    /** The reader's item key. Done marks and working copies are stored under it. */
    key: string;
    title: string;
    settings: ItemSettings;
    plan: ItemPlan;
    pgn: string;
}

export interface SectionView {
    milestone?: MilestoneText;
    id: SectionId;
    name: string;
    items: ItemView[];
    /**
     * True when the stored chapter also holds videos, positions or other content the reader does
     * not show, or an exercises module. The editor keeps that content and refuses to delete the
     * section. Exercise progress is stored by index, so a section with exercises also refuses to
     * add, move or delete items. Renaming an item and changing its settings stay allowed.
     */
    locked: boolean;
}

/** Everything a UI shows about a course. Derived from the stored course on every change. */
export interface CourseOutline {
    owner: string;
    coverUrl?: string;
    ref: CourseRef;
    family: CourseFamily;
    settings: CourseSettings;
    /** Every section, including empty ones. The reader's book leaves the empty ones out. */
    sections: SectionView[];
    /** The estimated stored size against the hard limit. */
    size: { bytes: number; limit: number };
}

/** Where items go. Without `before` they go to the end of the section. */
export interface Placement {
    section: SectionId;
    before?: ItemId;
}

/**
 * Every edit either UI can make. An op names its targets by id, never by position, so the same
 * op applies to a newer version of the course. The editor relies on that after a save conflict.
 */
export type EditOp =
    | { type: 'setCourseSettings'; settings: Partial<Omit<CourseSettings, 'about'>> }
    | { type: 'setCourseAboutField'; field: CourseAboutField }
    | { type: 'setCourseAboutOrder'; keys: CourseAboutKey[] }
    | { type: 'addSection'; name: string; before?: SectionId }
    | { type: 'renameSection'; section: SectionId; name: string }
    | { type: 'moveSection'; section: SectionId; before?: SectionId }
    | { type: 'deleteSection'; section: SectionId }
    | {
          type: 'addItems';
          to: Placement;
          games: NewGame[];
          /** The dialog's mode and side, used where a game does not say. */
          defaults?: Partial<ItemSettings>;
          /** The word for an item without a title. The op appends the item's number. */
          untitled: string;
      }
    /** Reorders inside a section and moves between sections. The items keep their reading order. */
    | { type: 'moveItems'; items: ItemId[]; to: Placement }
    | { type: 'deleteItems'; items: ItemId[] }
    | { type: 'setItemMilestone'; item: ItemId; milestone: Partial<MilestoneText> }
    | { type: 'setSectionMilestone'; section: SectionId; milestone: Partial<MilestoneText> }
    | { type: 'renameItem'; item: ItemId; title: string }
    | { type: 'setItemSettings'; items: ItemId[]; settings: Partial<ItemSettings> };

/**
 * The course is over the size limit. `largest` names the three biggest items, so the message
 * can say what to shorten or move to another course.
 */
export interface TooLarge {
    kind: 'tooLarge';
    bytes: number;
    limit: number;
    largest: { item: ItemId; title: string; bytes: number }[];
}

export type EditError =
    | { kind: 'missingItem'; item: ItemId }
    /**
     * A save conflict could not tell which item of the other editor's version is the one the op
     * named, because the id came from position or text and no item matches it by text alone.
     */
    | { kind: 'unidentifiedItem'; item: ItemId }
    | { kind: 'missingSection'; section: SectionId }
    | { kind: 'sectionLocked'; section: SectionId }
    /** The op would take the course over the limit. Nothing was changed. */
    | TooLarge
    | { kind: 'invalid'; message: string };

export type ApplyResult =
    | { ok: true; created: { section?: SectionId; items: ItemId[] } }
    | { ok: false; error: EditError };

/** What a save conflict could not merge on its own. */
export interface RebaseReport {
    /**
     * Ops whose target the other editor deleted, or that no longer name one item for certain.
     * A bulk op whose targets are partly gone applies to the rest. Already deleted games are
     * silent in a delete. A changed game stays and is listed by its stored title.
     * `sectionChanged`: the section differs from the one the author chose to delete.
     */
    skipped: {
        op: EditOp | { type: 'boardEdit'; item: ItemId };
        error:
            | EditError
            | { kind: 'sectionChanged'; section: SectionId }
            | { kind: 'itemChanged'; item: ItemId; title: string };
    }[];
    /** Items both editors changed on the board. Keeping mine replaces the other editor's moves. */
    overwritten: ItemId[];
    overwrittenAbout?: (CourseAboutKey | 'order')[];
    overwrittenMilestones?: {
        target:
            | { kind: 'item'; item: ItemId }
            | { kind: 'section'; section: SectionId }
            | { kind: 'course' };
        title: string;
        field: keyof MilestoneText | 'mode';
    }[];
    /** Keeping mine replaces these fields on the named chapters in the saved version. */
    overwrittenFields?: {
        item: ItemId;
        field: 'title' | 'mode' | 'side' | 'placement';
        title: string;
    }[];
}

/** One of the caller's own courses, for the overview. A list row holds only summary fields. */
export interface CourseSummary {
    coverUrl?: string;
    kind?: string;
    milestoneCount?: number;
    ref: CourseRef;
    name: string;
    audience: Audience;
}

/**
 * Why the draft cannot be saved as it is. Each clears with the next edit, which tries again,
 * except `unreadableItem`, which names board content the draft lacks.
 */
export type SaveBlock =
    | TooLarge
    /**
     * The board's PGN no longer parses, for example after `}` typed into the board's own
     * comment editor, or it holds another item's game. The draft keeps the item's last good
     * PGN. It clears with the board's next readable snapshot or `discardBoardEdits`.
     */
    | { kind: 'unreadableItem'; item: ItemId; detail: string }
    /** The server answered 400, or the family's rules say it would. */
    | { kind: 'invalid'; message: string }
    /** The server answered 403. */
    | { kind: 'forbidden' }
    /** The server answered 404: the course was deleted since it was opened. */
    | { kind: 'notFound' };

/**
 * The state of the draft against the server. One request is in flight at most.
 *
 * unsaved -> saving -> saved
 * saving -> unsaved            edits arrived during the request, or a conflict merged cleanly
 * saving -> conflict           the merge needs a choice, see RebaseReport
 * saving -> blocked            the server or the guard refuses this content until it changes
 * saving -> failed             no answer or a 5xx: the draft is kept and the same body repeats
 * any -> blocked               the bound board does not read back (unreadableItem). Saving of
 *                              the draft goes on under it. Only a conflict shows instead.
 *
 * `uncertain` marks a conflict that answered a repeated request: a body of mine may be stored
 * under the other editor's version, so the session did not merge on its own.
 */
export type SaveState =
    | { status: 'saved' }
    | { status: 'unsaved' }
    | { status: 'saving' }
    | { status: 'conflict'; report: RebaseReport; uncertain: boolean }
    | { status: 'blocked'; reason: SaveBlock }
    | { status: 'failed'; error: unknown; retrying: boolean };
