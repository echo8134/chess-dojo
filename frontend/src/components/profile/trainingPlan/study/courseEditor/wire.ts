/**
 * The stored course after the server delta in backend-delta.md.
 *
 * Once the delta lands, the four fields go into `Course` in frontend/src/database/course.ts and
 * `Member = 'MEMBER'` goes into `CourseType`. Until then this file names them.
 *
 * Only the editor's own files import this type. A UI and the reader see the repository's own
 * `Course`, which they already hold, and hand it to `readCourse`.
 */
import type { Course } from '@/database/course';

export type StoredCourse = Course & {
    /**
     * Set by the server on every write. A save sends back the value it loaded. Absent on a
     * course written before the delta and on a server without it.
     */
    revision?: string;

    /** An ItemMode value. Parsed in courseDoc.ts, an unknown value reads as absent. */
    defaultMode?: string;

    /** A CourseKind value. Parsed in courseDoc.ts, an unknown value reads as absent. */
    kind?: string;

    /**
     * True once `adopt` has written StudyKey into every item. From then on an item without one
     * was typed in later, and its id comes from its text, never from its position. A server
     * without the field drops it, and the course reads as not keyed, as every course did before.
     */
    itemsKeyed?: boolean;
};

/** The course type of a member's own course. `CourseType.Member` in the repository. */
export const MEMBER_COURSE_TYPE = 'MEMBER';

/*
 * Everything else the editor stores needs no new field:
 * - item identity, title, mode and side are header tags in the item's PGN
 * - hints and wrong-move texts are comment commands in the item's PGN
 * - the audience is the existing `status` field
 * - sections are the existing chapters, and a section's id is its first module's `id`
 */
