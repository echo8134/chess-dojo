/**
 * The one place where a Dojo course and a member's own course differ. Ops, the PGN codec, item
 * identity, the size guard and saving are the same for both and never ask which family a
 * course belongs to.
 *
 * The answers here are for the UI and for the session's guard before a save. The server
 * decides again on every request, see backend/courseService/set/main.go.
 */
import { Course, CourseStatus, CourseType } from '@/database/course';
import { dojoCohorts, SubscriptionStatus, User } from '@/database/user';
import { CourseFamily, CourseSummary } from './model';

/**
 * The stored fields the edit rule reads. A reader passes its loaded course as it is. The type is
 * a plain string, as in CourseRef and TaskMaterial.
 */
export type CourseIdentity = Pick<Course, 'id' | 'owner'> & { type: string };

export interface FamilyRules {
    /** The type a new course of the family is stored under. */
    type: CourseType;

    /** Whether the user may open the course in the editor. */
    canEdit(user: User, course: CourseIdentity): boolean;

    /** Whether the user may start a new course of this family. */
    canCreate(user: User): boolean;

    /** The id of a new course, from a random suffix of 8 to 40 of `A-Z a-z 0-9 _ -`. */
    newId(user: Pick<User, 'username'>, suffix: string): string;

    /**
     * A new course without content that the server accepts as it is. The caller chooses the
     * id, so saving it twice creates one course.
     */
    blank(user: User, id: string, name: string): Course;

    /** Why the server would refuse the course, as sentences. Empty means the save may go out. */
    problems(course: Course): string[];

    /**
     * The course as a save sends it: with the fields the server requires that the editor does
     * not edit.
     */
    completed(course: Course): Course;
}

/** `MEMBER` is personal. Every other type is a Dojo course, including types this build does not know. */
export function familyOf(type: string): CourseFamily {
    return type === CourseType.Member ? 'personal' : 'dojo';
}

/** Whether to show the edit controls for a course. */
export function canEditCourse(user: User | undefined, course: CourseIdentity): boolean {
    return !!user && FAMILIES[familyOf(course.type)].canEdit(user, course);
}

/** Whether to offer a new course of the family. */
export function canCreateCourse(user: User | undefined, family: CourseFamily): boolean {
    return !!user && FAMILIES[family].canCreate(user);
}

function isSubscribed(user: User): boolean {
    return user.subscriptionStatus === SubscriptionStatus.Subscribed;
}

/** The limit the server puts on a member course's name and section names, in characters. */
const MEMBER_TEXT_LIMIT = 100;

function numberedPart(name: string) {
    const match = / \(([1-9]\d*)\)$/.exec(name);
    return match ? { stem: name.slice(0, match.index), number: BigInt(match[1]) } : undefined;
}

/** The catalogue contains the source author's courses, including earlier continuations. */
export function continuationOf(source: Course, courses: CourseSummary[]) {
    const family = familyOf(source.type);
    const names = courses.filter(({ ref }) => ref.id !== source.id).map(({ name }) => name);
    function partName(stem: string, number: bigint) {
        const suffix = ` (${number})`;
        if (family === 'personal')
            stem = Array.from(stem)
                .slice(0, MEMBER_TEXT_LIMIT - suffix.length)
                .join('');
        return stem + suffix;
    }

    const numbered = numberedPart(source.name);
    let stem = source.name;
    if (numbered) {
        if (names.includes(numbered.stem)) stem = numbered.stem;
        else if (family === 'personal') {
            // A full-length member name loses its last code points to the suffix.
            const parent = names.find((name) => {
                const sibling = numberedPart(name);
                return (
                    (!sibling || partName(numbered.stem, sibling.number) !== name) &&
                    partName(name, numbered.number) === source.name
                );
            });
            if (parent) stem = parent;
        }
    }
    let highest = BigInt(1);
    for (const name of [...names, source.name]) {
        const parsed = numberedPart(name);
        if (
            parsed &&
            parsed.number > highest &&
            partName(stem, parsed.number) === name &&
            name !== stem
        ) {
            highest = parsed.number;
        }
    }
    return (part: number, idSuffix: string): Course => ({
        ...source,
        id: FAMILIES[family].newId({ username: source.owner }, idSuffix),
        name: partName(stem, highest + BigInt(part - 1)),
        status: family === 'dojo' ? CourseStatus.Draft : source.status,
        revision: undefined,
        coverUrl: undefined,
        chapters: [],
    });
}

/** Characters as Go's utf8.RuneCountInString counts them: code points, not UTF-16 units. */
function characters(text: string): number {
    return [...text].length;
}

export const FAMILIES: Record<CourseFamily, FamilyRules> = {
    dojo: {
        type: CourseType.Study,
        // The editor opens only STUDY among the Dojo types in this version. The admin form
        // keeps editing the others.
        canEdit: (user, course) => course.type === CourseType.Study && user.isAdmin,
        canCreate: (user) => user.isAdmin,
        newId: (_user, suffix) => suffix,
        blank: (user, id, name) => ({
            type: CourseType.Study,
            id,
            owner: user.username,
            ownerDisplayName: user.displayName,
            stripeId: '',
            name,
            // checkCourse refuses a non-member course without description, cohorts and a range.
            description: name,
            color: 'None',
            cohorts: [...dojoCohorts],
            cohortRange: '0+',
            includedWithSubscription: true,
            availableForFreeUsers: false,
            purchaseOptions: [],
            chapters: [],
            status: CourseStatus.Draft,
        }),
        problems: (course) => (course.name ? [] : ['The course needs a name.']),
        // checkCourse refuses an empty description. `blank` copies the name, which is empty for a
        // course started without one.
        completed: (course) =>
            course.description ? course : { ...course, description: course.name },
    },
    personal: {
        type: CourseType.Member,
        // An owner whose subscription ended may still read the course but not save it. The
        // server refuses a member's write to an id outside `{username}.` (A10), and an id under
        // the owner's name is what it gives every member course (A12).
        canEdit: (user, course) =>
            user.isAdmin ||
            (course.owner === user.username &&
                course.id.startsWith(`${user.username}.`) &&
                isSubscribed(user)),
        canCreate: (user) => user.isAdmin || isSubscribed(user),
        newId: (user, suffix) => `${user.username}.${suffix}`,
        blank: (user, id, name) => ({
            type: CourseType.Member,
            id,
            owner: user.username,
            ownerDisplayName: user.displayName,
            stripeId: '',
            name,
            description: '',
            color: 'None',
            cohorts: [],
            cohortRange: '',
            includedWithSubscription: false,
            availableForFreeUsers: false,
            chapters: [],
            status: CourseStatus.Draft,
        }),
        problems: (course) => {
            const problems: string[] = [];
            const length = characters(course.name);
            if (length === 0 || length > MEMBER_TEXT_LIMIT) {
                problems.push(`The course needs a name of 1 to ${MEMBER_TEXT_LIMIT} characters.`);
            }
            if (
                (course.chapters ?? []).some((c) => characters(c?.name ?? '') > MEMBER_TEXT_LIMIT)
            ) {
                problems.push(`A section name can have at most ${MEMBER_TEXT_LIMIT} characters.`);
            }
            return problems;
        },
        completed: (course) => course,
    },
};
