/**
 * The editor UI, reader and lesson player import from this file. Keep gateway.ts and testing/
 * private. `readCourse` accepts the repository's `Course` type.
 *
 * - model.ts defines the editor types and `EditOp` union.
 * - editor.ts manages the draft, edit log, board binding, saves and conflicts. It sends edits to
 *   courseDoc.ts and saves through gateway.ts.
 * - courseDoc.ts handles the stored layout, adoption, item identity, edits and size estimates. The
 *   reader calls `readCourse` to build its book.
 * - sectionSettings.ts stores each section's description and modes in one game's tag for
 *   courseDoc.ts.
 * - itemPgn.ts handles tags, lesson commands, escaping and import for courseDoc.ts and lesson.ts.
 * - lesson.ts reads lessons for the state machine in lessonPlayer.ts.
 * - families.ts defines the rules for Dojo and personal courses.
 * - courseStore.ts caches courses for readers in this tab.
 * - testing/ provides the in-memory course server for tests and local development.
 */

// Both editor views can open or create courses, apply edits and bind the board.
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
    SECTION_DESCRIPTION_LIMIT,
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
    SectionSettings,
    SectionView,
    Side,
    TextResult,
    TooLarge,
    UnsafeText,
} from './model';

// The add dialog accepts pasted or uploaded PGNs, an empty board or a position.
export { blankGame, readPgnImport } from './itemPgn';

// The reader uses the course outline, item plans and the tab's course store.
export { readCourse } from './courseDoc';
export { courseStore } from './courseStore';
export type { CourseStore } from './courseStore';
export { automaticMode, chapterModes, isEmptyPage, resolvePlan } from './itemPgn';
export type { ModeLists, PlanDefaults } from './itemPgn';

// The lesson player and the lesson text fields.
export { readIntro, readMoveTexts } from './itemPgn';
export { readLesson } from './lesson';
export type { Lesson, LessonStep } from './lesson';
export { initialLessonState, reduceLesson } from './lessonPlayer';
export type {
    Hint,
    HintChoice,
    LessonEffect,
    LessonEvent,
    LessonResult,
    LessonState,
    MoveInput,
    Square,
} from './lessonPlayer';

// Check whether the user can edit or create a course.
export { canCreateCourse, canEditCourse, canShowMyCourses, memberCoursesOpen } from './families';
