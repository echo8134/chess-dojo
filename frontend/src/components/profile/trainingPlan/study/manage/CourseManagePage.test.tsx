import { Course, CourseModuleType, CourseStatus, CourseType } from '@/database/course';
import { SubscriptionStatus, User } from '@/database/user';
import { renderWithIntl } from '@/i18n/intl.test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newCourse, readCourse } from '../courseEditor';
import { createFakeCourseServer, FakeCourseServer } from '../courseEditor/testing/fakeCourseServer';
import { CourseManagePage } from './CourseManagePage';
import { handOver } from './sessionHandoff';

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
vi.mock('@/auth/Auth', () => ({
    AuthStatus: { Loading: 'Loading', Authenticated: 'Authenticated' },
    useAuth: () => ({ user: mocks.user, status: 'Authenticated' }),
}));
vi.mock('@/hooks/useRouter', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/navigation/Link', () => ({
    Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...rest}>
            {children}
        </a>
    ),
}));

const member = {
    username: 'member',
    displayName: 'Member',
    isAdmin: false,
    subscriptionStatus: SubscriptionStatus.Subscribed,
} as User;
const admin = { ...member, username: 'admin', isAdmin: true } as User;

const REF = { type: 'MEMBER', id: 'member.polgar-0001' };

function item(key: string, title: string, moves = '1. e4 e5 *'): string {
    return `[StudyKey "${key}"]\n[StudyTitle "${title}"]\n\n${moves}`;
}

function module(id: string, pgns: string[]) {
    return {
        id,
        name: '',
        type: CourseModuleType.PgnViewer,
        description: '',
        postscript: '',
        pgns,
        coach: '',
        boardOrientation: 'white' as const,
    };
}

function polgar(): Course {
    return {
        type: CourseType.Member,
        id: REF.id,
        owner: 'member',
        ownerDisplayName: 'Member',
        stripeId: '',
        name: 'Polgar mates',
        description: '',
        color: 'None',
        cohorts: [],
        cohortRange: '',
        includedWithSubscription: false,
        availableForFreeUsers: false,
        status: CourseStatus.Draft,
        itemsKeyed: true,
        chapters: [
            {
                name: 'Mate in one',
                modules: [
                    module('s1', [
                        item('p1', 'Problem 1'),
                        item('p2', 'Problem 2'),
                        item('p3', 'Problem 3'),
                    ]),
                ],
            },
            { name: 'Mate in two', modules: [module('s2', [item('p4', 'Problem 4')])] },
        ],
    };
}

/** The stored course as the reader reads it. */
function stored() {
    const course = mocks.server.stored(REF.type, REF.id);
    if (!course) throw new Error('not stored');
    return readCourse(course);
}

function storedItem(title: string) {
    const found = stored()
        .sections.flatMap((s) => s.items)
        .find((view) => view.title === title);
    if (!found) throw new Error(`no item ${title}`);
    return found;
}

function rowOf(title: string): HTMLElement {
    const row = screen.getByText(title).closest<HTMLElement>('[role="row"]');
    if (!row) throw new Error(`no row for ${title}`);
    return row;
}

function choose(combobox: HTMLElement, option: string) {
    fireEvent.mouseDown(combobox);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }));
}

async function openPage() {
    renderWithIntl(<CourseManagePage courseRef={REF} />);
    await screen.findByText('Problem 1');
}

async function done() {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
}

describe('CourseManagePage', () => {
    beforeEach(() => {
        mocks.server = createFakeCourseServer();
        mocks.user = member;
        mocks.push.mockReset();
        const seeded = mocks.server.put(member, polgar());
        if (seeded.status !== 200) throw new Error(JSON.stringify(seeded.body));
    });

    afterEach(() => {
        cleanup();
    });

    it('opens a course and shows its sections and items', async () => {
        await openPage();

        expect(screen.getByText('Mate in one')).toBeTruthy();
        expect(screen.getByText('Mate in two')).toBeTruthy();
        for (const title of ['Problem 1', 'Problem 2', 'Problem 3', 'Problem 4']) {
            expect(screen.getByText(title)).toBeTruthy();
        }
        expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Course name' }).value).toBe(
            'Polgar mates',
        );
        expect(screen.getByTestId('course-save-state').textContent).toBe('Saved');
    });

    it('renames the course from the header', async () => {
        await openPage();

        const title = screen.getByRole('textbox', { name: 'Course name' });
        fireEvent.change(title, { target: { value: 'Polgar, mate in one and two' } });
        fireEvent.blur(title);
        expect(screen.getByTestId('course-save-state').textContent).toBe('Unsaved changes');
        await done();

        expect(stored().settings.name).toBe('Polgar, mate in one and two');
    });

    it("changes one item's mode", async () => {
        await openPage();

        choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Solve');
        await done();

        expect(storedItem('Problem 2').settings.mode).toBe('solve');
        expect(storedItem('Problem 1').settings.mode).toBe('inherit');
    });

    it('sets the side of three selected items', async () => {
        await openPage();

        for (const title of ['Problem 1', 'Problem 3', 'Problem 4']) {
            fireEvent.click(within(rowOf(title)).getByRole('checkbox'));
        }
        const bar = screen.getByTestId('contents-selection');
        expect(within(bar).getByText('3 selected')).toBeTruthy();
        choose(within(bar).getByRole('combobox', { name: 'Set side' }), 'Black');
        await done();

        expect(storedItem('Problem 1').settings.side).toBe('black');
        expect(storedItem('Problem 3').settings.side).toBe('black');
        expect(storedItem('Problem 4').settings.side).toBe('black');
        expect(storedItem('Problem 2').settings.side).toBe('auto');
    });

    it('adds items from pasted PGN and says which game was left out', async () => {
        await openPage();

        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        const dialog = screen.getByRole('dialog');
        fireEvent.change(within(dialog).getByRole('textbox', { name: 'PGN' }), {
            target: {
                value: [
                    '[White "Anand"]\n[Black "Carlsen"]\n\n1. e4 c5 *',
                    '[White "Broken"]\n[Black "Game"]\n\n1. e4 e5 2. Ke3 *',
                    '[White "Polgar"]\n[Black "Kasparov"]\n\n1. d4 d5 *',
                ].join('\n\n'),
            },
        });

        expect(within(dialog).getByTestId('add-read-line').textContent).toMatch(
            /2 games read\. Game 2 left out/,
        );
        fireEvent.click(within(dialog).getByRole('button', { name: 'Add 2 chapters' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByText('Anand vs Carlsen')).toBeTruthy();
        expect(screen.getByText('Polgar vs Kasparov')).toBeTruthy();
        await done();
        expect(
            stored()
                .sections.at(-1)
                ?.items.map((view) => view.title),
        ).toEqual(['Problem 4', 'Anand vs Carlsen', 'Polgar vs Kasparov']);
    });

    async function upload(name: string, content: string) {
        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        const dialog = within(screen.getByRole('dialog'));
        fireEvent.click(dialog.getByRole('tab', { name: 'Upload file' }));
        fireEvent.change(dialog.getByTestId('add-file'), {
            target: { files: [new File([content], name)] },
        });
        await dialog.findByText(/games? read\./);
        return dialog;
    }

    const study = [
        '[ChapterName "Opening game"]\n\n1. e4 *',
        '[ChapterName "Endgames"]\n\n{ Start here. } *',
        '[ChapterName "Example"]\n\n1. d4 *',
        '[ChapterName "Exercises"]\n\n*',
    ]
        .map((pgn) => '[StudyName "My study"]\n' + pgn)
        .join('\n\n');
    const splitLabel = 'Start a new section at each game without moves';

    it('adds the preface, a commented heading and a trailing empty section from a file', async () => {
        await openPage();
        const dialog = await upload('example.pgn', study);
        expect(dialog.getByRole('checkbox', { name: splitLabel })).toBeChecked();
        expect(dialog.getByRole('textbox', { name: 'Section name' })).toHaveValue('My study');
        fireEvent.click(dialog.getByRole('button', { name: 'Add 3 chapters' }));
        await done();
        const added = stored().sections.slice(2);
        expect(added.map((s) => [s.name, s.items.map((i) => i.title)])).toEqual([
            ['My study', ['Opening game']],
            ['Endgames', ['Endgames', 'Example']],
            ['Exercises', []],
        ]);
        expect(added[1].items[0].pgn).toContain('{ Start here. }');
    });

    it('keeps all games together when grouping is unchecked', async () => {
        await openPage();
        const dialog = await upload('fallback.PGN', study.replace('[StudyName "My study"]', ''));
        fireEvent.click(dialog.getByRole('checkbox', { name: splitLabel }));
        choose(dialog.getByRole('combobox', { name: 'Add to' }), 'A new section');
        expect(dialog.getByRole('textbox', { name: 'Section name' })).toHaveValue('fallback');
        fireEvent.click(dialog.getByRole('button', { name: 'Add 4 chapters' }));
        await done();
        expect(
            stored()
                .sections.at(-1)
                ?.items.map((i) => i.title),
        ).toEqual(['Opening game', 'Endgames', 'Example', 'Exercises']);
    });

    it('offers no heading option for games with moves and imports a heading-only file', async () => {
        await openPage();
        const dialog = await upload('games.pgn', '1. e4 *');
        expect(dialog.queryByRole('checkbox', { name: splitLabel })).toBeNull();
        fireEvent.change(dialog.getByTestId('add-file'), {
            target: { files: [new File(['[ChapterName "Only heading"]\n\n*'], 'other.pgn')] },
        });
        expect(await dialog.findByRole('checkbox', { name: splitLabel })).toBeChecked();
        fireEvent.click(dialog.getByRole('button', { name: 'Add 1 section' }));
        await done();
        expect(stored().sections.at(-1)).toMatchObject({ name: 'Only heading', items: [] });
    });

    it('refuses the whole grouped file, names its largest chapters and leaves the original sections intact', async () => {
        await openPage();
        const content = [1, 2, 3, 4]
            .map(
                (i) =>
                    `[ChapterName "Heading ${i}"]\n\n*\n\n[ChapterName "Large ${i}"]\n\n1. e4 { ${'x'.repeat(i * 90_000)} } *`,
            )
            .join('\n\n');
        const dialog = await upload('large.pgn', content);
        fireEvent.click(dialog.getByRole('button', { name: 'Add 4 chapters' }));
        const notice = await dialog.findByTestId('add-too-large');
        expect(notice.textContent).toContain(`${Math.ceil(new Blob([content]).size / 1000)} KB`);
        expect(notice.textContent).toMatch(/Large 4.*Large 3.*Large 2/);
        fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
        await done();
        expect(stored().sections.map((s) => s.name)).toEqual(['Mate in one', 'Mate in two']);
    });

    it('still identifies the whole upload when even its section names exceed the course limit', async () => {
        await openPage();
        const content = `[ChapterName "${'h'.repeat(401_000)}"]\n\n*\n\n[ChapterName "Endgame example"]\n\n1. e4 e5 *`;
        const dialog = await upload('long-heading.pgn', content);
        fireEvent.click(dialog.getByRole('button', { name: 'Add 1 chapter' }));
        const refusal = await dialog.findByTestId('add-too-large');
        expect(refusal).toHaveTextContent('Endgame example');
        expect(refusal).toHaveTextContent('402 KB');
    });

    it('shows the automatic mode and lets the author restore it after choosing a fixed mode', async () => {
        await openPage();
        const field = screen.getByRole('combobox', { name: 'Chapters open in' });
        expect(field).toHaveTextContent('Automatic');
        expect(screen.getByText(/Read for games and Solve for positions/)).toBeTruthy();
        choose(field, 'Lesson');
        expect(field).toHaveTextContent('Lesson');
        choose(field, 'Automatic');
        await done();
        expect(stored().settings.defaultMode).toBeUndefined();
    });

    it('refuses chapters that would take the course over the size limit', async () => {
        await openPage();

        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        const dialog = screen.getByRole('dialog');
        fireEvent.change(within(dialog).getByRole('textbox', { name: 'PGN' }), {
            target: {
                value: `[White "Long"]\n[Black "Comment"]\n\n1. e4 { ${'x'.repeat(450_000)} } e5 *`,
            },
        });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 chapter' }));

        const refusal = await within(dialog).findByTestId('add-too-large');
        expect(refusal.textContent).toMatch(/400 KB/);
        expect(refusal.textContent).toMatch(/Long vs Comment/);
        expect(refusal.textContent).toMatch(/more than one course/);
        expect(screen.queryByText('Long vs Comment')).toBeNull();
    });

    it('shows a save that fails and keeps the change', async () => {
        await openPage();
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'PUT');

        choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Memorize');
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));

        await waitFor(() =>
            expect(screen.getByTestId('course-save-state').textContent).toBe(
                'Not saved, trying again',
            ),
        );
        expect(screen.getByTestId('course-notice').textContent).toMatch(/cannot reach the server/i);
        expect(mocks.push).not.toHaveBeenCalled();
    });

    describe('a conflict', () => {
        /** Another editor deletes Problem 2 and renames Problem 1 while the page is open. */
        function theirEdit() {
            const course = mocks.server.stored(REF.type, REF.id);
            if (!course) throw new Error('not stored');
            const pgns = course.chapters?.[0].modules[0].pgns ?? [];
            pgns.splice(0, 2, item('p1', 'Theirs'));
            const answer = mocks.server.put(admin, course);
            if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
        }

        async function conflicted() {
            await openPage();
            theirEdit();
            choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Solve');
            fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            const notice = await screen.findByTestId('course-notice');
            await waitFor(() => expect(notice.textContent).toMatch(/someone else changed/i));
            return notice;
        }

        it('keeps my changes on top of theirs and says what could not be applied', async () => {
            const notice = await conflicted();

            fireEvent.click(within(notice).getByRole('button', { name: 'Keep my changes' }));

            await waitFor(() =>
                expect(screen.getByTestId('course-save-state').textContent).toBe('Saved'),
            );
            expect(screen.getByTestId('course-notice').textContent).toMatch(
                /1 change could not be applied/i,
            );
            expect(screen.getByText('Theirs')).toBeTruthy();
            expect(screen.queryByText('Problem 2')).toBeNull();
        });

        it('takes their version and drops my unsaved changes', async () => {
            const notice = await conflicted();

            fireEvent.click(within(notice).getByRole('button', { name: 'Take their version' }));

            await waitFor(() =>
                expect(screen.getByTestId('course-save-state').textContent).toBe('Saved'),
            );
            expect(screen.queryByTestId('course-notice')).toBeNull();
            expect(screen.getByText('Theirs')).toBeTruthy();
            expect(stored().sections[0].items.map((view) => view.title)).toEqual([
                'Theirs',
                'Problem 3',
            ]);
        });
    });

    it('shows the empty state of a new course', async () => {
        const created = newCourse({ api: api(), user: member }, { family: 'personal', name: '' });
        if (!created.ok) throw new Error(created.error);
        handOver(created.editor);

        renderWithIntl(<CourseManagePage courseRef={created.editor.ref} />);

        expect(await screen.findByText(/Each game becomes a chapter\./)).toBeTruthy();
        expect(
            screen.getByRole<HTMLInputElement>('textbox', { name: 'Course name' }).placeholder,
        ).toBe('Untitled course');
        // The reader cannot open a course the server does not hold yet.
        expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
    });
});
