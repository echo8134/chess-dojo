import { CourseStatus, CourseType } from '@/database/course';
import { SubscriptionStatus, User } from '@/database/user';
import { renderWithIntl } from '@/i18n/intl.test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeCourseServer, FakeCourseServer } from './courseEditor/testing/fakeCourseServer';
import { MyCoursesBlock } from './MyCoursesBlock';
import { user } from './overviewFixtures';

const mocks = vi.hoisted(() => ({
    server: undefined as unknown as FakeCourseServer,
    user: undefined as unknown as User,
    push: vi.fn(),
}));

const api = () => mocks.server.api(() => mocks.user);

vi.mock('@/api/Api', () => ({ useApi: () => api() }));
vi.mock('@/api/courseApi', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    deleteCourse: (type: string, id: string) => api().deleteCourse(type, id),
    listMemberCoursePage: (owner?: string, startKey?: string) =>
        api().listMemberCoursePage(owner, startKey),
}));
vi.mock('@/hooks/useRouter', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/navigation/Link', () => ({
    Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...rest}>
            {children}
        </a>
    ),
}));

const subscriber = user({ username: 'student', displayName: 'Student' });
const lapsed = user({
    username: 'student',
    displayName: 'Student',
    subscriptionStatus: SubscriptionStatus.Canceled,
});

function seed(id: string, name: string, status: CourseStatus) {
    const answer = mocks.server.put(subscriber, {
        type: CourseType.Member,
        id: `student.${id}`,
        name,
        status,
        chapters: [],
    });
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
}

describe('MyCoursesBlock', () => {
    beforeEach(() => {
        mocks.server = createFakeCourseServer();
        mocks.push.mockReset();
        seed('openings-0001', 'My openings', CourseStatus.Draft);
        seed('endgames-0001', 'Endgames I teach', CourseStatus.Published);
    });

    afterEach(() => {
        cleanup();
    });

    it("lists the member's courses with Read and Manage, and starts a new one", async () => {
        mocks.user = subscriber;
        renderWithIntl(<MyCoursesBlock user={subscriber} />);

        const rows = await screen.findAllByTestId('reader-own-course');
        const openings = rows.find((row) => row.textContent?.includes('My openings'));
        const endgames = rows.find((row) => row.textContent?.includes('Endgames I teach'));
        if (!openings || !endgames) throw new Error('a course is missing');
        expect(within(openings).getByText('Private')).toBeTruthy();
        expect(within(endgames).getByText('Visible to other members')).toBeTruthy();
        expect(within(openings).getByRole('link', { name: 'Read' }).getAttribute('href')).toBe(
            '/study/course/MEMBER/student.openings-0001',
        );
        expect(within(openings).getByRole('link', { name: 'Manage' }).getAttribute('href')).toBe(
            '/study/course/MEMBER/student.openings-0001/manage',
        );

        fireEvent.click(screen.getByRole('button', { name: 'New course' }));
        await waitFor(() =>
            expect(mocks.push).toHaveBeenCalledWith(
                expect.stringMatching(/^\/study\/course\/MEMBER\/student\.[\w-]{8,40}\/manage$/),
            ),
        );
    });

    it('offers neither a new course nor Manage to a member who may not create one', async () => {
        mocks.user = lapsed;
        renderWithIntl(<MyCoursesBlock user={lapsed} />);

        const rows = await screen.findAllByTestId('reader-own-course');
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getByRole('link', { name: 'Read' })).toBeTruthy();
        expect(within(rows[0]).queryByRole('link', { name: 'Manage' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New course' })).toBeNull();
    });
});
