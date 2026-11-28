import { Course, CourseModuleType, CourseStatus, CourseType } from '@/database/course';
import { renderWithIntl } from '@/i18n/intl.test';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudyCoursesPage from './page';

const api = vi.hoisted(() => ({
    listCourses: vi.fn(),
    getCourse:
        vi.fn<
            (
                type: CourseType,
                id: string,
            ) => Promise<{ data: { course: Course; isBlocked: boolean } }>
        >(),
    setCourse: vi.fn<(course: Course) => Promise<{ data: Course }>>(),
    listMemberCoursePage: vi.fn(),
    push: vi.fn(),
}));
vi.mock('@/api/Api', () => ({ useApi: () => api }));
vi.mock('@/api/courseApi', async (load) => ({
    ...(await load<object>()),
    listMemberCoursePage: api.listMemberCoursePage,
}));
vi.mock('@/auth/Auth', () => ({
    useAuth: () => ({ user: { username: 'admin', isAdmin: true } }),
}));
vi.mock('@/hooks/useRouter', () => ({ useRouter: () => ({ push: api.push }) }));
vi.mock('@/components/navigation/Link', () => ({
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));

const draft: Course = {
    type: CourseType.Study,
    id: 'draft',
    name: 'Alpha',
    status: CourseStatus.Draft,
    owner: 'admin',
    ownerDisplayName: 'Admin',
    stripeId: '',
    description: 'A study',
    includedWithSubscription: true,
    availableForFreeUsers: false,
    color: 'None',
    cohorts: [],
    cohortRange: '',
    kind: 'lesson',
    chapters: [
        {
            name: 'Section',
            modules: [
                {
                    id: 'first',
                    name: '',
                    description: '',
                    postscript: '',
                    coach: '',
                    type: CourseModuleType.PgnViewer,
                    boardOrientation: 'white',
                    pgns: ['1. e4 *', '1. d4 *'],
                },
            ],
        },
    ],
};
const published = {
    ...draft,
    id: 'legacy',
    name: 'Bravo',
    kind: undefined,
    status: undefined,
    chapters: [],
};

function row(name: string) {
    const element = screen.getByText(name).closest<HTMLElement>('[role="row"]');
    if (!element) throw new Error('Missing row for ' + name);
    return within(element);
}

function select(label: string, option: string) {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('Study course administration', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        api.listCourses.mockResolvedValue(
            [draft, published].map(({ id, type, status, name }) => ({ id, type, status, name })),
        );
        api.getCourse.mockImplementation((_type, id) =>
            Promise.resolve({
                data: { course: id === 'draft' ? draft : published, isBlocked: false },
            }),
        );
        api.setCourse.mockImplementation((course) =>
            Promise.resolve({
                data: { ...course, revision: 'saved' },
            }),
        );
    });
    afterEach(cleanup);

    it('lists study summaries with reader chapter counts, legacy audiences and both destinations', async () => {
        renderWithIntl(<StudyCoursesPage />);
        await screen.findByText('Lesson');
        expect(api.listCourses).toHaveBeenCalledWith(CourseType.Study);
        expect(row('Alpha').getByText('2')).toBeVisible();
        expect(row('Alpha').getByText('Editors only')).toBeVisible();
        expect(row('Bravo').getByText('Members')).toBeVisible();
        expect(row('Bravo').getByText('0')).toBeVisible();
        expect(row('Alpha').getByRole('link', { name: 'Manage' })).toHaveAttribute(
            'href',
            '/study/course/STUDY/draft/manage',
        );
        expect(row('Alpha').getByRole('link', { name: 'Read' })).toHaveAttribute(
            'href',
            '/study/course/STUDY/draft',
        );
    });

    it('searches names and combines kind and audience filters', async () => {
        renderWithIntl(<StudyCoursesPage />);
        await screen.findByText('Lesson');
        const search = screen.getByRole('textbox', { name: 'Search by name' });
        fireEvent.change(search, { target: { value: 'rAv' } });
        expect(screen.queryByText('Alpha')).toBeNull();
        expect(screen.getByText('Bravo')).toBeVisible();
        fireEvent.change(search, { target: { value: '' } });
        select('Kind', 'Lesson');
        expect(screen.queryByText('Bravo')).toBeNull();
        expect(screen.getByText('Alpha')).toBeVisible();
        select('Who can open it', 'Members');
        expect(screen.queryByText('Alpha')).toBeNull();
    });

    it('keeps both links and marks missing detail when one course cannot load', async () => {
        api.getCourse.mockRejectedValueOnce(new Error('Unavailable'));
        renderWithIntl(<StudyCoursesPage />);
        await screen.findByRole('alert');
        expect(row('Alpha').getByRole('link', { name: 'Manage' })).toBeVisible();
        expect(row('Alpha').queryByText('0')).toBeNull();
        expect(row('Bravo').getByText('0')).toBeVisible();
    });

    it('lists every page for the submitted member and shows private drafts', async () => {
        api.listMemberCoursePage
            .mockResolvedValueOnce({ data: { courses: null, lastEvaluatedKey: 'next' } })
            .mockResolvedValueOnce({
                data: {
                    courses: [
                        {
                            ...draft,
                            type: CourseType.Member,
                            id: 'member.draft',
                            name: 'Private lesson',
                        },
                    ],
                },
            });
        api.getCourse.mockImplementation((type, id) =>
            Promise.resolve({
                data: { course: { ...draft, type, id, name: 'Private lesson' }, isBlocked: false },
            }),
        );
        renderWithIntl(<StudyCoursesPage />);
        fireEvent.click(screen.getByRole('tab', { name: 'Member courses' }));
        expect(api.listMemberCoursePage).not.toHaveBeenCalled();
        fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), {
            target: { value: ' member ' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Find courses' }));
        await screen.findByText('Private lesson');
        expect(api.listMemberCoursePage.mock.calls).toEqual([
            ['member', undefined],
            ['member', 'next'],
        ]);
        expect(row('Private lesson').getByText('Private')).toBeVisible();
        expect(row('Private lesson').getByRole('link', { name: 'Manage' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/member.draft/manage',
        );
    });

    it('sorts by reader chapter count', async () => {
        renderWithIntl(<StudyCoursesPage />);
        await screen.findByText('Lesson');
        const header = screen.getByRole('columnheader', { name: 'Chapters' });
        fireEvent.click(header);
        await waitFor(() => expect(header).toHaveAttribute('aria-sort', 'ascending'));
        const orderedNames = () =>
            screen
                .getAllByRole('row')
                .slice(1)
                .map((element) => within(element).getByText(/^(Alpha|Bravo)$/).textContent);
        expect(orderedNames()).toEqual(['Bravo', 'Alpha']);
        fireEvent.click(header);
        await waitFor(() => expect(orderedNames()).toEqual(['Alpha', 'Bravo']));
    });

    it('keeps the latest username lookup when earlier results arrive late', async () => {
        const first = Promise.withResolvers<{ data: { courses: Course[] } }>();
        api.listMemberCoursePage.mockReturnValueOnce(first.promise).mockResolvedValueOnce({
            data: {
                courses: [
                    { ...draft, type: CourseType.Member, id: 'current.draft', name: 'Current' },
                ],
            },
        });
        api.getCourse.mockImplementation((type, id) =>
            Promise.resolve({
                data: { course: { ...draft, type, id, name: 'Current' }, isBlocked: false },
            }),
        );
        renderWithIntl(<StudyCoursesPage />);
        fireEvent.click(screen.getByRole('tab', { name: 'Member courses' }));
        const username = screen.getByRole('textbox', { name: 'Username' });
        for (const value of ['first', 'current']) {
            fireEvent.change(username, { target: { value } });
            fireEvent.click(screen.getByRole('button', { name: 'Find courses' }));
        }
        await screen.findByText('Current');
        await act(async () => {
            first.resolve({
                data: {
                    courses: [
                        { ...draft, type: CourseType.Member, id: 'first.draft', name: 'Earlier' },
                    ],
                },
            });
            await first.promise;
        });
        expect(screen.queryByText('Earlier')).toBeNull();
        expect(row('Current').getByRole('link', { name: 'Manage' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/current.draft/manage',
        );
        expect(api.getCourse).not.toHaveBeenCalledWith(CourseType.Member, 'first.draft');
    });

    it('requires a name and saves a draft Dojo course at its management URL', async () => {
        renderWithIntl(<StudyCoursesPage />);
        fireEvent.click(screen.getByRole('button', { name: 'New course' }));
        const dialog = within(screen.getByRole('dialog'));
        const field = dialog.getByRole('textbox', { name: 'Course name' });
        const create = dialog.getByRole('button', { name: 'Create' });
        fireEvent.change(field, { target: { value: '   ' } });
        expect(create).toBeDisabled();
        expect(api.setCourse).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: '  New lessons  ' } });
        fireEvent.click(create);
        await waitFor(() => expect(api.setCourse).toHaveBeenCalledTimes(1));
        const [saved] = api.setCourse.mock.calls[0];
        expect(saved).toMatchObject({
            type: CourseType.Study,
            name: 'New lessons',
            status: CourseStatus.Draft,
            description: 'New lessons',
        });
        expect(api.push).toHaveBeenCalledWith(`/study/course/STUDY/${saved.id}/manage`);
    });
});
