import { SubscriptionStatus } from '@/database/user';
import { describe, expect, it } from 'vitest';
import { buildOverview } from './overview';
import {
    cohortBook,
    courses,
    folderTask,
    member,
    memberAt1000,
    memberEntries,
    najdorfTask,
    polgarPartBook,
    polgarTask,
    requirements,
    user,
} from './overviewFixtures';

const books = new Map([['study-1500-1600', cohortBook]]);

describe('buildOverview', () => {
    it('describes a member in 1500-1600 with progress and two custom studies', () => {
        const model = buildOverview({
            user: member,
            requirements,
            courses,
            entries: memberEntries,
            books,
        });

        expect(model.cohortStudies).toHaveLength(1);
        expect(model.cohortStudies[0]).toMatchObject({
            cohort: '1500-1600',
            done: 5,
            total: 22,
            minutes: 220,
            lastEntry: { id: 'e1' },
            next: { name: 'Game 6' },
        });

        expect(model.studies.map((s) => s.task.id)).toEqual(['folder-task', 'najdorf-task']);
        expect(model.studies[0]).toMatchObject({ done: 3, total: 12, lastEntry: { id: 'e2' } });
        expect(model.studies[1]).toMatchObject({ done: 0, total: 31 });
        expect(model.studies[1].lastEntry).toBeUndefined();

        expect(model.courses.map((c) => [c.course.id, c.inCohort])).toEqual([
            ['french', true],
            ['caro', true],
            ['e4', false],
        ]);

        expect(model.cohortStudies[0]).toMatchObject({ browse: false, unit: 'games' });
        expect(model.cohortStudies[0].nextPosition).toBeUndefined();

        expect(model.cohorts).toHaveLength(22);
        expect(model.cohorts[0]).toBe('300-400');
        expect(model.cohorts).toContain('1500-1600');
        expect(model.cohorts[21]).toBe('2400+');
    });

    it('names the item after the last one marked in the newest study entry', () => {
        const newer = {
            ...memberEntries[0],
            id: 'e0',
            createdAt: '2026-09-11T00:00:00Z',
            studyInfo: {
                items: [
                    {
                        key: cohortBook.chapters[0].items[0].key,
                        name: 'Game 1',
                        minutes: 10,
                        at: '2026-09-11T00:00:00Z',
                    },
                    {
                        key: cohortBook.chapters[1].items[0].key,
                        name: 'Game 2',
                        minutes: 10,
                        at: '2026-09-11T00:10:00Z',
                    },
                ],
            },
        };
        const model = buildOverview({
            user: member,
            requirements,
            courses,
            entries: [memberEntries[0], newer],
            books,
        });
        expect(model.cohortStudies[0]).toMatchObject({
            lastEntry: { id: 'e0' },
            next: { name: 'Game 3' },
        });
    });

    it('starts a new member on the first game with zero progress', () => {
        const model = buildOverview({
            user: user({ dojoCohort: '1800-1900' }),
            requirements,
            courses,
            entries: [],
            books: new Map([['study-1800-1900', cohortBook]]),
        });
        expect(model.cohortStudies[0]).toMatchObject({
            done: 0,
            minutes: 0,
            next: { name: 'Game 1' },
        });
        expect(model.cohortStudies[0].lastEntry).toBeUndefined();
        expect(model.studies).toEqual([]);
        expect(model.courses.map((c) => [c.course.id, c.inCohort])).toEqual([
            ['najdorf', false],
            ['french', false],
            ['caro', false],
            ['e4', true],
        ]);
    });

    it("excludes a custom study with no count for the member's cohort", () => {
        const foreign = { ...folderTask, id: 'foreign', counts: { '2000-2100': 12 } };
        const model = buildOverview({
            user: user({ customTasks: [foreign, najdorfTask] }),
            requirements,
            courses,
            entries: [],
        });
        expect(model.studies.map((s) => s.task.id)).toEqual(['najdorf-task']);
    });

    it('leaves the next game unknown until the course is loaded', () => {
        const model = buildOverview({
            user: member,
            requirements,
            courses,
            entries: memberEntries,
        });
        expect(model.cohortStudies[0].next).toBeUndefined();
    });

    it('lists all 22 cohorts and no cohort studies for a member in 0-300', () => {
        const model = buildOverview({
            user: user({ dojoCohort: '0-300' }),
            requirements,
            courses,
            entries: [],
        });
        expect(model.cohortStudies).toEqual([]);
        expect(model.cohorts).toHaveLength(22);
    });

    it('hides courses from free members', () => {
        const model = buildOverview({
            user: user({ subscriptionStatus: SubscriptionStatus.NotSubscribed }),
            requirements,
            courses,
            entries: [],
        });
        expect(model.courses).toEqual([]);
    });
});

describe('buildOverview: a workbook and the cohort switch', () => {
    const input = {
        user: memberAt1000,
        requirements: [...requirements, polgarTask],
        courses,
        entries: [],
    };

    it('counts workbook progress from the starting offset and shows the next position', () => {
        const model = buildOverview({ ...input, books: new Map([['polgar', polgarPartBook]]) });
        const polgar = model.cohortStudies.find((s) => s.task.id === 'polgar');
        expect(polgar).toMatchObject({
            cohort: '1000-1100',
            name: 'Solve Polgar M2s through Problem 650',
            done: 114,
            total: 344,
            unit: 'exercises',
            nextPosition: 421,
            browse: false,
        });
        // The study page picks a workbook's item from the whole book and its mapping.
        expect(polgar?.next).toBeUndefined();
    });

    it('starts a workbook at its first position when the count is below the start', () => {
        const below = user({
            dojoCohort: '1000-1100',
            progress: {
                polgar: {
                    requirementId: 'polgar',
                    counts: { ALL_COHORTS: 2 },
                    minutesSpent: {},
                    updatedAt: '',
                },
            },
        });
        const model = buildOverview({ ...input, user: below });
        const polgar = model.cohortStudies.find((s) => s.task.id === 'polgar');
        expect(polgar).toMatchObject({ done: 0, nextPosition: 307 });
        expect(polgar?.courseName).toBeUndefined();
    });

    it('clamps done to the cohort target', () => {
        const ahead = user({
            dojoCohort: '1000-1100',
            progress: {
                polgar: {
                    requirementId: 'polgar',
                    counts: { ALL_COHORTS: 800 },
                    minutesSpent: {},
                    updatedAt: '',
                },
            },
        });
        const model = buildOverview({ ...input, user: ahead });
        const polgar = model.cohortStudies.find((s) => s.task.id === 'polgar');
        expect(polgar).toMatchObject({ done: 344, total: 344 });
        expect(polgar?.nextPosition).toBeUndefined();
    });

    it("uses the selected cohort's target in browse mode", () => {
        const model = buildOverview({ ...input, viewCohort: '1500-1600' });
        expect(model.cohortStudies.map((s) => s.task.id)).toEqual(['study-1500-1600', 'polgar']);
        expect(model.cohortStudies[1]).toMatchObject({
            cohort: '1500-1600',
            done: 114,
            total: 1244,
            browse: true,
        });
        expect(model.cohortStudies[0]).toMatchObject({
            cohort: '1500-1600',
            done: 0,
            browse: true,
        });
    });

    it('has no next position once the target is reached', () => {
        const done = user({
            dojoCohort: '1000-1100',
            progress: {
                polgar: {
                    requirementId: 'polgar',
                    counts: { ALL_COHORTS: 650 },
                    minutesSpent: {},
                    updatedAt: '',
                },
            },
        });
        const model = buildOverview({ ...input, user: done });
        const polgar = model.cohortStudies.find((s) => s.task.id === 'polgar');
        expect(polgar).toMatchObject({ done: 344, total: 344 });
        expect(polgar?.nextPosition).toBeUndefined();
    });
});
