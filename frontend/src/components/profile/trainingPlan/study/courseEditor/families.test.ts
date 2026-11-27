import { CourseStatus, CourseType } from '@/database/course';
import { SubscriptionStatus, User } from '@/database/user';
import { describe, expect, it } from 'vitest';
import { canCreateCourse, canEditCourse, FAMILIES, familyOf } from './families';

function user(username: string, fields: Partial<User> = {}): User {
    return {
        username,
        displayName: username,
        isAdmin: false,
        subscriptionStatus: SubscriptionStatus.Subscribed,
        ...fields,
    } as User;
}

const admin = user('admin', { isAdmin: true });
const memberA = user('memberA');
const memberB = user('memberB');
const lapsedA = user('memberA', { subscriptionStatus: SubscriptionStatus.Canceled });
const freeA = user('memberA', { subscriptionStatus: SubscriptionStatus.NotSubscribed });

const memberCourse = { type: CourseType.Member, id: 'memberA.draft-0001', owner: 'memberA' };
const studyCourse = { type: CourseType.Study, id: 'study-1', owner: 'jesse' };

describe('familyOf', () => {
    it('reads MEMBER as personal and every other type as dojo', () => {
        expect(familyOf('MEMBER')).toBe('personal');
        expect(familyOf('STUDY')).toBe('dojo');
        expect(familyOf('OPENING')).toBe('dojo');
        expect(familyOf('SOMETHING_NEW')).toBe('dojo');
    });
});

describe('canEditCourse', () => {
    it('lets an admin edit a STUDY course and nobody else', () => {
        expect(canEditCourse(admin, studyCourse)).toBe(true);
        expect(canEditCourse(memberA, studyCourse)).toBe(false);
        expect(canEditCourse(user('jesse'), studyCourse)).toBe(false);
    });

    it('opens no other Dojo course type in this version, not even for an admin', () => {
        for (const type of [CourseType.Opening, CourseType.Endgame, CourseType.Workshop]) {
            expect(canEditCourse(admin, { type, id: 'x', owner: 'admin' }), type).toBe(false);
        }
    });

    it('lets the subscribed owner edit their member course', () => {
        expect(canEditCourse(memberA, memberCourse)).toBe(true);
    });

    it('refuses the owner once the subscription has ended', () => {
        expect(canEditCourse(lapsedA, memberCourse)).toBe(false);
        expect(canEditCourse(freeA, memberCourse)).toBe(false);
    });

    it('refuses the owner of a member course whose id is not under their name, as the server does (A10, A12)', () => {
        for (const id of ['opening-repertoire', 'memberAx.draft-0001', 'memberB.draft-0001']) {
            expect(canEditCourse(memberA, { ...memberCourse, id }), id).toBe(false);
            expect(canEditCourse(admin, { ...memberCourse, id }), id).toBe(true);
        }
    });

    it("refuses another member, and lets an admin edit any member's course", () => {
        expect(canEditCourse(memberB, memberCourse)).toBe(false);
        expect(canEditCourse(admin, memberCourse)).toBe(true);
    });

    it('refuses a visitor who is not signed in', () => {
        expect(canEditCourse(undefined, memberCourse)).toBe(false);
        expect(canEditCourse(undefined, studyCourse)).toBe(false);
    });
});

describe('canCreateCourse', () => {
    it('offers a new member course to a subscriber or an admin, and a Dojo course to an admin', () => {
        expect(canCreateCourse(memberA, 'personal')).toBe(true);
        expect(canCreateCourse(admin, 'personal')).toBe(true);
        expect(canCreateCourse(lapsedA, 'personal')).toBe(false);
        expect(canCreateCourse(freeA, 'personal')).toBe(false);
        expect(canCreateCourse(admin, 'dojo')).toBe(true);
        expect(canCreateCourse(memberA, 'dojo')).toBe(false);
    });

    it('offers nothing to a visitor who is not signed in', () => {
        expect(canCreateCourse(undefined, 'personal')).toBe(false);
    });
});

describe('FAMILIES', () => {
    it('lets a subscriber or an admin create a member course, and only an admin a Dojo course', () => {
        expect(FAMILIES.personal.canCreate(memberA)).toBe(true);
        expect(FAMILIES.personal.canCreate(admin)).toBe(true);
        expect(FAMILIES.personal.canCreate(lapsedA)).toBe(false);
        expect(FAMILIES.personal.canCreate(freeA)).toBe(false);
        expect(FAMILIES.dojo.canCreate(admin)).toBe(true);
        expect(FAMILIES.dojo.canCreate(memberA)).toBe(false);
    });

    it("puts a new member course under the owner's username with a suffix the server accepts", () => {
        const suffix = '3b241101-e2bb-4255-8caf-4136c566a962';
        const courseId = FAMILIES.personal.newId(memberA, suffix);
        expect(courseId).toBe(`memberA.${suffix}`);
        expect(courseId.slice('memberA.'.length)).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
        expect(FAMILIES.dojo.newId(admin, suffix)).toBe(suffix);
    });

    it('starts a member course as a private draft owned by the user', () => {
        const blank = FAMILIES.personal.blank(memberA, 'memberA.x1234567', 'Untitled course');
        expect(blank).toMatchObject({
            type: CourseType.Member,
            id: 'memberA.x1234567',
            owner: 'memberA',
            name: 'Untitled course',
            status: CourseStatus.Draft,
            chapters: [],
        });
        expect(blank.purchaseOptions ?? []).toEqual([]);
    });

    it('starts a Dojo course as a draft STUDY course with the catalogue fields filled', () => {
        const blank = FAMILIES.dojo.blank(admin, 'study-1', 'Polgar');
        expect(blank).toMatchObject({
            type: CourseType.Study,
            id: 'study-1',
            status: CourseStatus.Draft,
            description: 'Polgar',
            includedWithSubscription: true,
            availableForFreeUsers: false,
        });
        expect(blank.cohorts.length).toBeGreaterThan(0);
        expect(blank.cohortRange).not.toBe('');
    });

    it('names what the server would refuse in a member course', () => {
        const blank = FAMILIES.personal.blank(memberA, 'memberA.x1234567', 'Fine');
        expect(FAMILIES.personal.problems(blank)).toEqual([]);
        expect(FAMILIES.personal.problems({ ...blank, name: 'ö'.repeat(100) })).toEqual([]);
        // utf8.RuneCountInString counts a character outside the BMP once, as two UTF-16 units.
        expect(FAMILIES.personal.problems({ ...blank, name: '♞😀'.repeat(50) })).toEqual([]);
        expect(
            FAMILIES.personal.problems({
                ...blank,
                chapters: [{ name: '😀'.repeat(100), modules: [] }],
            }),
        ).toEqual([]);
        expect(FAMILIES.personal.problems({ ...blank, name: '' })).toEqual([
            'The course needs a name of 1 to 100 characters.',
        ]);
        expect(FAMILIES.personal.problems({ ...blank, name: 'ö'.repeat(101) })).toEqual([
            'The course needs a name of 1 to 100 characters.',
        ]);
        const longSection = {
            ...blank,
            chapters: [{ name: 'x'.repeat(101), modules: [] }],
        };
        expect(FAMILIES.personal.problems(longSection)).toEqual([
            'A section name can have at most 100 characters.',
        ]);
    });

    it('names an empty name in a Dojo course', () => {
        const blank = FAMILIES.dojo.blank(admin, 'study-1', 'Polgar');
        expect(FAMILIES.dojo.problems(blank)).toEqual([]);
        expect(FAMILIES.dojo.problems({ ...blank, name: '' })).toEqual([
            'The course needs a name.',
        ]);
    });
});
