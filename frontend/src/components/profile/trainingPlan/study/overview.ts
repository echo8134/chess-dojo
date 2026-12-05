import { canOpenCourse, Course, CourseType } from '@/database/course';
import {
    CustomTask,
    getCurrentCount,
    hasMaterial,
    Requirement,
    TaskMaterial,
} from '@/database/requirement';
import { TimelineEntry } from '@/database/timeline';
import { ALL_COHORTS, compareCohorts, dojoCohorts, User } from '@/database/user';
import { itemsOf, sliceBook, StudyBook, StudyItem } from './book';
import type { CourseSummary } from './courseEditor';
import { buildMilestones, MilestoneModel, taskMilestonePath } from './milestoneModel';
import {
    bookMapping,
    cohortSlice,
    doneKeys,
    isWorkbook,
    pointerDone,
    studyEntry,
    StudyEntry,
    taskCohort,
    taskTitle,
} from './selectors';

/** A prefetched prefix can supply the next item before the full path is known. */
export type OverviewBook = StudyBook & {
    partial?: boolean;
    /** A saved course can be newer than the summary index, even before it has any chapters. */
    firstCourse?: Pick<Course, 'type' | 'id' | 'owner' | 'name' | 'kind' | 'coverUrl'>;
};

export interface OverviewInput {
    user: User;
    requirements: Requirement[];
    courses: Course[];
    ownCourses?: CourseSummary[];
    /** Timeline entries in any order. The newest entries determine the last activity. */
    entries: TimelineEntry[];
    /**
     * The cohort the page shows, the member's own by default. Another cohort's studies open in
     * browse mode.
     */
    viewCohort?: string;
    /**
     * Loaded books keyed by task ID, used to find the next item's name.
     */
    books?: Map<string, OverviewBook>;
    historyComplete?: boolean;
}

/** A training plan task with material for the cohort the page shows. */
export interface CohortStudy {
    task: Requirement;
    courseParts: ({ type: string; id: string; owner: string } & Pick<
        Course,
        'coverUrl' | 'kind'
    >)[];
    milestones?: MilestoneModel & { needsHistory?: boolean };
    cohort: string;
    /** For a workbook, done and total count from the task's start, in its unit. */
    done: number;
    total: number;
    minutes: number;
    courseName?: string;
    lastEntry?: StudyEntry;
    /** The task's name with the cohort's count in it. */
    name: string;
    /** For a set, the item after the last studied one, or the first. A workbook names a position. */
    next?: StudyItem;
    /** True when the page shows another cohort. The tile then opens in browse mode. */
    browse: boolean;
    /** True for a workbook, which the member reads in order with one count across cohorts. */
    workbook: boolean;
    /** The count's unit, which is the task's suffix in lower case. Empty means games. */
    unit: string;
    /**
     * For a workbook, the position after the pointer. The tile names it before the book has loaded.
     */
    nextPosition?: number;
}

/** A custom task with material. */
export interface StudyRow {
    task: CustomTask;
    milestones?: MilestoneModel & { needsHistory?: boolean };
    done: number;
    total: number;
    source: TaskMaterial;
    course?: Pick<Course, 'name' | 'coverUrl' | 'kind'>;
    lastEntry?: TimelineEntry;
}

export interface CourseRow {
    course: Course;
    /** Whether the course includes the member's cohort. Other courses require Show more. */
    inCohort: boolean;
}

export interface OverviewModel {
    cohortStudies: CohortStudy[];
    studies: StudyRow[];
    courses: CourseRow[];
    /** Every cohort a study covers, in order, for the cohort switch. */
    cohorts: string[];
}

function newestFirst(entries: TimelineEntry[]): TimelineEntry[] {
    return [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function total(task: Requirement | CustomTask, cohort: string): number {
    return task.counts[cohort] ?? task.counts[ALL_COHORTS] ?? 0;
}

function courseOf(input: OverviewInput, material: TaskMaterial | undefined, taskId: string) {
    if (material?.kind !== 'COURSE') return undefined;
    const first = input.books?.get(taskId)?.firstCourse;
    if (first?.type === material.courseType && first.id === material.courseId) return first;
    const course = input.courses.find(
        (c) => c.type === material.courseType && c.id === material.courseId,
    );
    if (course) return course;
    const own = input.ownCourses?.find(
        (c) => c.ref.type === material.courseType && c.ref.id === material.courseId,
    );
    return own && { ...own, owner: input.user.username };
}

function nextItem(book: StudyBook | undefined, lastEntry: StudyEntry | undefined) {
    if (!book) {
        return undefined;
    }
    const items = itemsOf(book);
    const lastKey = lastEntry?.studyInfo.items.at(-1)?.key;
    const index = lastKey ? items.findIndex((item) => item.key === lastKey) : -1;
    return items[index + 1] ?? items[0];
}

function taskMilestones(
    input: OverviewInput,
    task: Requirement | CustomTask,
    cohort: string,
    pointer: number,
    browse = false,
) {
    const book = input.books?.get(task.id);
    if (!book?.chapters.some((chapter) => chapter.milestones) || book.partial) return undefined;
    const all = itemsOf(book);
    const mapping = bookMapping(task, all.length);
    const items = cohortSlice(all, task, cohort, mapping);
    const visible = sliceBook(book, items);
    if (browse) return buildMilestones(visible);
    const marks = doneKeys(input.entries, task.id);
    for (const key of pointerDone(items, pointer, mapping, marks)) marks.add(key);
    return taskMilestonePath(
        visible,
        { task, mapping, currentCount: pointer },
        marks,
        input.historyComplete === true,
    );
}

/** Build the Reader overview from loaded data without making requests. */
export function buildOverview(input: OverviewInput): OverviewModel {
    const { user, requirements, courses } = input;
    const entries = newestFirst(input.entries);
    const studied = entries.map(studyEntry).filter((entry) => entry !== undefined);
    const withMaterial = requirements.filter(hasMaterial);
    const viewCohort = input.viewCohort ?? user.dojoCohort;
    const browse = viewCohort !== user.dojoCohort;

    const cohortStudies: CohortStudy[] = withMaterial
        .filter((task) => task.counts[viewCohort] !== undefined || task.counts[ALL_COHORTS])
        .map((task) => {
            const cohort = browse ? viewCohort : taskCohort(task, user);
            const progress = user.progress[task.id];
            const lastEntry = studied.find((entry) => entry.requirementId === task.id);
            const workbook = isWorkbook(task);
            const start = workbook ? task.startCount : 0;
            const pointer = getCurrentCount({
                cohort,
                requirement: task,
                progress,
                timeline: entries,
            });
            const target = total(task, cohort);
            const totalUnits = Math.max(0, target - start);
            return {
                task,
                courseParts: (task.material ?? []).flatMap((material) => {
                    if (material.kind !== 'COURSE') return [];
                    const loaded =
                        input.books
                            ?.get(task.id)
                            ?.chapters.find(
                                (chapter) =>
                                    chapter.course?.type === material.courseType &&
                                    chapter.course.id === material.courseId,
                            )?.course ?? courseOf(input, material, task.id);
                    return [
                        {
                            type: material.courseType,
                            id: material.courseId,
                            owner: loaded?.owner ?? '',
                            coverUrl: loaded?.coverUrl,
                            kind: loaded?.kind,
                        },
                    ];
                }),
                cohort,
                milestones: taskMilestones(input, task, cohort, pointer, browse),
                name: taskTitle(task, cohort),
                done: Math.min(totalUnits, Math.max(0, pointer - start)),
                total: totalUnits,
                minutes: progress?.minutesSpent?.[cohort] ?? 0,
                // The task names a book in several parts; one part's name would mislead.
                courseName:
                    task.material?.length === 1
                        ? courseOf(input, task.material[0], task.id)?.name
                        : undefined,
                lastEntry,
                // The study page holds the whole book and the mapping, so it picks a workbook's item.
                next: workbook ? undefined : nextItem(input.books?.get(task.id), lastEntry),
                browse,
                workbook,
                unit: task.progressBarSuffix.trim().toLowerCase(),
                // A count below the task's start still starts at the first position of the book.
                nextPosition:
                    workbook && pointer < target ? Math.max(pointer, start) + 1 : undefined,
            };
        });

    // The plan lists a custom task only when its counts name the member's cohort; so does the Reader.
    const customTasks = (user.customTasks ?? []).filter(
        (task) => hasMaterial(task) && task.counts[user.dojoCohort] !== undefined,
    );
    const studies: StudyRow[] = customTasks
        .flatMap((task): StudyRow[] => {
            const source = task.material?.[0];
            if (!source) return [];
            const cohort = taskCohort(task, user);
            const progress = user.progress[task.id];
            const done = getCurrentCount({
                cohort,
                requirement: task,
                progress,
                timeline: entries,
            });
            return [
                {
                    task,
                    done,
                    milestones: taskMilestones(input, task, cohort, done),
                    total: total(task, cohort),
                    source,
                    course: courseOf(
                        input,
                        task.material?.find((part) => part.kind === 'COURSE'),
                        task.id,
                    ),
                    lastEntry: entries.find((e) => e.requirementId === task.id),
                },
            ];
        })
        .sort((a, b) => {
            if (a.lastEntry && b.lastEntry) {
                return b.lastEntry.createdAt.localeCompare(a.lastEntry.createdAt);
            }
            return a.lastEntry ? -1 : b.lastEntry ? 1 : 0;
        });

    const studiedCourses = new Set(
        customTasks.flatMap((task) =>
            (task.material ?? []).flatMap((m) => (m.kind === 'COURSE' ? [m.courseId] : [])),
        ),
    );
    const courseRows: CourseRow[] = courses
        .filter(
            (course) =>
                course.type !== CourseType.Study &&
                !studiedCourses.has(course.id) &&
                canOpenCourse(user, course),
        )
        .map((course) => ({ course, inCohort: course.cohorts.includes(user.dojoCohort) }));

    const cohorts = [
        ...new Set(
            withMaterial.flatMap((task) =>
                task.counts[ALL_COHORTS] ? dojoCohorts : Object.keys(task.counts),
            ),
        ),
    ]
        .filter((cohort) => cohort !== ALL_COHORTS)
        .sort(compareCohorts);

    return { cohortStudies, studies, courses: courseRows, cohorts };
}
