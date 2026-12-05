import { describe, expect, it } from 'vitest';
import * as courseEditor from './index';

// tsc checks these: each type below must not be reachable through the one import path.
// @ts-expect-error The gateway is private to the session.
export type LeakedGateway = import('./index').CourseGateway;
// @ts-expect-error The stored course enters the public surface only as readCourse's argument.
export type LeakedCourse = import('./index').Course;
// @ts-expect-error The fake server is for tests and the local stub.
export type LeakedServer = import('./index').FakeCourseServer;

describe('the public surface', () => {
    it('exports the entry points, the read functions and the store', () => {
        expect(Object.keys(courseEditor).sort()).toEqual([
            'COURSE_KINDS',
            'DEFAULT_OFFERED_MODES',
            'ITEM_MODES',
            'MILESTONE_TEXT_LIMIT',
            'OFFERED_MODES',
            'automaticMode',
            'blankGame',
            'canCreateCourse',
            'canEditCourse',
            'courseStore',
            'deleteCourse',
            'initialLessonState',
            'isEmptyPage',
            'listMyCourses',
            'newCourse',
            'openCourse',
            'readCourse',
            'readIntro',
            'readLesson',
            'readMoveTexts',
            'readPgnImport',
            'reduceLesson',
            'resolvePlan',
        ]);
    });

    it('lets no UI write into the course store', () => {
        expect(Object.keys(courseEditor.courseStore).sort()).toEqual([
            'load',
            'refresh',
            'subscribe',
        ]);
    });
});
