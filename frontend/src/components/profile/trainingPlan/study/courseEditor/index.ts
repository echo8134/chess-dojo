/**
 * The public surface of the course editor. UIs, the reader and the lesson player import from
 * this file only. The files behind it stay private.
 *
 *   model.ts        domain types and the EditOp union. No storage, no PGN, no HTTP.
 *   editor.ts       the session: draft, op log, board binding, saving, conflicts
 *   courseDoc.ts    the stored layout: projection, adoption and identity, ops, size
 *   itemPgn.ts      one item's PGN: tags, lesson commands, escaping, import
 *   lesson.ts       what the lesson player reads
 *   lessonPlayer.ts the lesson player's rules: a pure state machine over a Lesson
 *   families.ts     the difference between a Dojo course and a personal course
 *   courseStore.ts  the tab's copy of each loaded course, the reader's cache
 *   gateway.ts      private: the server protocol
 *   testing/        private: an in-memory course server for tests and a local stub
 *
 *   UI -> editor.ts -> courseDoc.ts -> itemPgn.ts          an edit
 *   UI -> editor.ts -> gateway.ts                          a save
 *   reader -> courseDoc.ts (readCourse) -> itemPgn.ts      a book
 *   player -> lesson.ts -> itemPgn.ts                      a lesson
 *
 * Nothing from gateway.ts or testing/ is exported. The stored course enters the public surface
 * at one function, `readCourse`, typed as the repository's own `Course`.
 */

// Both UIs: open or start a course, apply ops, bind the open item's board.
export { deleteCourse, listMyCourses, newCourse, openCourse } from './editor';
export type {
    BoundBoard,
    CourseEditor,
    EditorDeps,
    EditorState,
    NewResult,
    OpenResult,
} from './editor';
export {
    COURSE_KINDS,
    DEFAULT_OFFERED_MODES,
    ITEM_MODES,
    MILESTONE_TEXT_LIMIT,
    OFFERED_MODES,
} from './model';
export type {
    ApplyResult,
    Audience,
    CourseFamily,
    CourseKind,
    CourseOutline,
    CourseRef,
    CourseSettings,
    CourseSummary,
    EditError,
    EditOp,
    ImportOptions,
    ImportPreview,
    ImportProblem,
    ImportResult,
    ImportSection,
    ItemId,
    ItemMode,
    ItemPlan,
    ItemSettings,
    ItemView,
    MilestoneMode,
    MilestoneText,
    MoveTexts,
    NewGame,
    OfferedMode,
    PgnImport,
    Placement,
    RebaseReport,
    SaveBlock,
    SaveState,
    SectionId,
    SectionView,
    Side,
    TextResult,
    TooLarge,
    UnsafeText,
} from './model';

// The add dialog: read pasted or uploaded PGN, or start from an empty board or a position.
export { blankGame, readPgnImport } from './itemPgn';

// The reader: the outline behind `courseBook`, the plan of an item, and the store it loads
// courses through. `resolvePlan` replaces `presetMode`.
export { readCourse } from './courseDoc';
export { courseStore } from './courseStore';
export type { CourseStore } from './courseStore';
export { automaticMode, isEmptyPage, resolvePlan } from './itemPgn';
export type { PlanDefaults } from './itemPgn';

// The lesson player and the lesson text fields.
export { readIntro, readMoveTexts } from './itemPgn';
export { readLesson } from './lesson';
export type { Lesson, LessonStep } from './lesson';
export { initialLessonState, reduceLesson } from './lessonPlayer';
export type {
    Hint,
    LessonEffect,
    LessonEvent,
    LessonResult,
    LessonState,
    MoveInput,
    Square,
    TranscriptEntry,
} from './lessonPlayer';

// Whether to show the edit controls at all, and whether to offer a new course.
export { canCreateCourse, canEditCourse } from './families';
