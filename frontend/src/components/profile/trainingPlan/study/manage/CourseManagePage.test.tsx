import { Course, CourseModuleType, CourseStatus, CourseType } from '@/database/course';
import { SubscriptionStatus, User } from '@/database/user';
import { renderWithIntl } from '@/i18n/intl.test';
import { GridApiPro, gridRowNodeSelector, useGridApiRef } from '@mui/x-data-grid-pro';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useNavigationGuard } from 'next-navigation-guard';
import { RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { courseStore, deleteCourse, newCourse, openCourse, readCourse } from '../courseEditor';
import { createFakeCourseServer, FakeCourseServer } from '../courseEditor/testing/fakeCourseServer';
import { CourseManagePage } from './CourseManagePage';
import { handOver } from './sessionHandoff';

type GuardOptions = Parameters<typeof useNavigationGuard>[0];

const mocks = vi.hoisted(() => ({
    server: undefined as unknown as FakeCourseServer,
    user: undefined as unknown as User,
    push: vi.fn(),
    guard: undefined as GuardOptions | undefined,
    grid: undefined as RefObject<GridApiPro | null> | undefined,
}));

vi.mock('next-navigation-guard', () => ({
    useNavigationGuard: (options: GuardOptions) => {
        mocks.guard = options;
        return { active: false, accept: vi.fn(), reject: vi.fn() };
    },
}));
// The contents grid's API, to drop rows the way a drag does.
vi.mock('@mui/x-data-grid-pro', async (importOriginal) => {
    const real = await importOriginal<{ useGridApiRef: typeof useGridApiRef }>();
    return {
        ...real,
        useGridApiRef: () => {
            const ref = real.useGridApiRef();
            mocks.grid = ref;
            return ref;
        },
    };
});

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

/** The stored course as the server holds it. */
function serverCourse(ref: { type: string; id: string } = REF): Course {
    const course = mocks.server.stored(ref.type, ref.id);
    if (!course) throw new Error('not stored');
    return course;
}

/** Another page of the app asks to open, through the page's navigation guard. */
function otherPage() {
    const confirm = mocks.guard?.confirm;
    if (!confirm) throw new Error('no navigation guard');
    return confirm({ to: '/games', type: 'push' });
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

async function openPage(ref = REF) {
    renderWithIntl(<CourseManagePage courseRef={ref} />);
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

    it('saves two chapter milestones and reloads their descriptions and student tasks', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('tab', { name: 'Milestones' }));
        expect(screen.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Each chapter' }));
        expect(screen.getByText('4 milestones')).toBeVisible();

        const write = (name: string, value: string) => {
            const field = screen.getByRole('textbox', { name });
            fireEvent.change(field, { target: { value } });
            fireEvent.blur(field);
        };
        const pick = async (name: string) => {
            const field = screen.getByRole('combobox', { name: 'Edit milestone' });
            await userEvent.click(field);
            await userEvent.clear(field);
            await userEvent.type(field, name);
            fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
        };
        write('Description', 'Recognize the back-rank pattern.');
        write('Student tasks', 'Find the check.\nExplain the reply.');
        await pick('Problem 4');
        expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('');
        write('Description', 'Compare the two checks.');
        await done();
        cleanup();
        await openPage();
        fireEvent.click(screen.getByRole('tab', { name: 'Milestones' }));
        expect(screen.getByRole('button', { name: 'Each chapter' })).toHaveAttribute(
            'aria-pressed',
            'true',
        );
        expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
            'Recognize the back-rank pattern.',
        );
        expect(screen.getByRole('textbox', { name: 'Student tasks' })).toHaveValue(
            'Find the check.\nExplain the reply.',
        );
        await pick('Problem 4');
        expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
            'Compare the two checks.',
        );
    });

    it('keeps section instructions when milestones switch off and back on', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('tab', { name: 'Milestones' }));
        fireEvent.click(screen.getByRole('button', { name: 'Each section' }));
        expect(screen.getByText('2 milestones')).toBeVisible();
        const tasks = screen.getByRole('textbox', { name: 'Student tasks' });
        expect(tasks).toHaveAttribute('maxlength', '2000');
        fireEvent.change(tasks, { target: { value: 'Sketch the final position.' } });
        fireEvent.blur(tasks);
        fireEvent.click(screen.getByRole('button', { name: 'Off' }));
        expect(screen.queryByRole('combobox', { name: 'Edit milestone' })).toBeNull();
        await done();
        cleanup();
        await openPage();
        fireEvent.click(screen.getByRole('tab', { name: 'Milestones' }));
        expect(screen.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(screen.getByRole('button', { name: 'Each section' }));
        expect(screen.getByRole('textbox', { name: 'Student tasks' })).toHaveValue(
            'Sketch the final position.',
        );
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

    it('previews a grouped upload before confirming the parts and saves the sections in order', async () => {
        await openPage();
        const content = [1, 2, 3, 4]
            .map(
                (i) =>
                    `[ChapterName "Heading ${i}"]\n\n*\n\n[ChapterName "Game ${i}"]\n\n1. e4 { ${'x'.repeat(i * 90_000)} } *`,
            )
            .join('\n\n');
        const writes = mocks.server.writes;
        const dialog = await upload('large.pgn', content);
        const preview = await dialog.findByTestId('add-import-preview');
        expect(preview).toHaveTextContent('They will be imported into these courses, in order.');
        expect(preview).toHaveTextContent('Polgar mates (2)');
        expect(preview).toHaveTextContent('Polgar mates (3)');
        expect(mocks.server.writes).toBe(writes);
        expect(screen.queryByText('Heading 1')).toBeNull();

        fireEvent.click(dialog.getByRole('button', { name: 'Import across 3 courses' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const { data } = await api().listMemberCoursePage();
        const sections = (data.courses ?? []).map(({ id, name }) => ({
            name,
            headings: readCourse(serverCourse({ type: REF.type, id }))
                .sections.filter((section) => section.name.startsWith('Heading'))
                .map((section) => [section.name, section.items.map((item) => item.title)]),
        }));
        expect(sections.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            {
                name: 'Polgar mates',
                headings: [
                    ['Heading 1', ['Game 1']],
                    ['Heading 2', ['Game 2']],
                ],
            },
            { name: 'Polgar mates (2)', headings: [['Heading 3', ['Game 3']]] },
            { name: 'Polgar mates (3)', headings: [['Heading 4', ['Game 4']]] },
        ]);
    });

    function largeChapters(count: number) {
        return Array.from({ length: count }, (_, i) =>
            item(`large-${i}`, `Game ${i + 1}`, `1. e4 { ${'x'.repeat(220_000)} } *`),
        ).join('\n\n');
    }

    it('blocks an import that would take a member from 19 to 21 courses before saving', async () => {
        for (let i = 2; i <= 19; i++) {
            mocks.server.seed({ ...polgar(), id: `member.course-${i}`, chapters: [] });
        }
        await openPage();
        const writes = mocks.server.writes;
        const dialog = await upload('three.pgn', largeChapters(3));
        expect(await dialog.findByText(/19 courses.*2 new courses.*limit is 20/)).toBeVisible();
        expect(dialog.getByRole('button', { name: 'Add 3 chapters' })).toBeDisabled();
        expect(mocks.server.writes).toBe(writes);
    });

    it('lists only the new destination when the original course has no room', async () => {
        const original = polgar();
        original.chapters?.[0].modules[0].pgns?.push(
            item('full', 'Filler', `1. e4 { ${'x'.repeat(300_000)} } *`),
        );
        mocks.server.seed(original);
        const before = serverCourse();
        mocks.server.seed({ ...polgar(), id: 'member.previous-part', name: 'Polgar mates (2)' });
        await openPage();
        const dialog = await upload('one.pgn', largeChapters(1));
        const preview = await dialog.findByTestId('add-import-preview');
        expect(
            within(preview)
                .getAllByRole('listitem')
                .map((row) => row.textContent),
        ).toEqual(['Polgar mates (3) · 1 chapter']);
        fireEvent.click(dialog.getByRole('button', { name: 'Import into 1 new course' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(serverCourse()).toEqual(before);
    });

    it('lets the author retry a failed course list before confirming a split', async () => {
        await openPage();
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'LIST');
        const writes = mocks.server.writes;
        const dialog = await upload('two.pgn', largeChapters(2));
        expect(await dialog.findByText(/could not load the course list/i)).toBeVisible();
        expect(dialog.getByRole('button', { name: 'Add 2 chapters' })).toBeDisabled();
        fireEvent.click(dialog.getByRole('button', { name: 'Retry' }));
        expect(
            await dialog.findByRole('button', { name: 'Import across 2 courses' }),
        ).toBeEnabled();
        expect(mocks.server.writes).toBe(writes);
    });

    it.each([
        { kind: 'fail', status: 400, label: 'Not created' },
        { kind: 'drop', label: 'Save unconfirmed' },
    ] as const)(
        'marks each course after a $kind and resumes from the failed part',
        async (fault) => {
            await openPage();
            const dialog = await upload('four.pgn', largeChapters(4));
            const confirm = await dialog.findByRole('button', { name: 'Import across 4 courses' });
            mocks.server.schedule({ kind: 'delay', ms: 0 }, 'PUT');
            mocks.server.schedule({ kind: 'delay', ms: 0 }, 'PUT');
            mocks.server.schedule(fault, 'PUT');
            fireEvent.click(confirm);
            const retry = await dialog.findByRole('button', { name: 'Retry' });
            const message = dialog.getByRole('alert');
            expect(message).toHaveTextContent(/import stopped at “Polgar mates \(3\)”/i);
            const rows = within(message).getAllByRole('listitem');
            expect(rows).toHaveLength(4);
            for (const [i, status] of ['Saved', 'Saved', fault.label, 'Not created'].entries()) {
                expect(rows[i]).toHaveTextContent(
                    i === 0 ? 'Polgar mates' : `Polgar mates (${i + 1})`,
                );
                expect(rows[i]).toHaveTextContent(status);
            }
            fireEvent.click(retry);
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            const { data } = await api().listMemberCoursePage();
            expect(data.courses).toHaveLength(4);
            expect(
                data.courses
                    ?.map((ref) =>
                        readCourse(serverCourse(ref))
                            .sections.flatMap((s) => s.items.map((item) => item.title))
                            .filter((title) => title.startsWith('Game ')),
                    )
                    .flat()
                    .sort(),
            ).toEqual(['Game 1', 'Game 2', 'Game 3', 'Game 4']);
        },
    );

    it('explains when a section heading itself exceeds the course limit', async () => {
        await openPage();
        const content = `[ChapterName "${'h'.repeat(401_000)}"]\n\n*\n\n[ChapterName "Endgame example"]\n\n1. e4 e5 *`;
        const dialog = await upload('long-heading.pgn', content);
        const refusal = await dialog.findByRole('alert');
        expect(refusal).toHaveTextContent('Shorten the section name');
        expect(dialog.getByRole('button', { name: 'Add 1 chapter' })).toBeDisabled();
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

    it.each([CourseType.Member, CourseType.Study])(
        'saves and reloads the student mode choices and PGN permission for a %s course',
        async (type) => {
            const ref = type === CourseType.Member ? REF : { type, id: 'dojo-positions' };
            if (type === CourseType.Study) {
                mocks.user = admin;
                const seeded = mocks.server.put(admin, {
                    ...polgar(),
                    type,
                    id: ref.id,
                    description: 'Mates for beginners',
                    cohorts: ['0-300'],
                    cohortRange: '0+',
                    includedWithSubscription: true,
                });
                expect(seeded.status).toBe(200);
            }
            const modes = () => screen.getByRole('group', { name: 'Modes students can choose' });
            const checkbox = (name: string) => within(modes()).getByRole('checkbox', { name });
            const exportSwitch = () =>
                screen.getByRole('switch', { name: 'Students may export and copy the PGN' });
            await openPage(ref);
            expect(checkbox('Read')).toBeChecked();
            expect(checkbox('Solve')).toBeChecked();
            expect(checkbox('Book')).not.toBeChecked();
            expect(exportSwitch()).not.toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch between Read and practice in every chapter.',
            );
            expect(exportSwitch()).toHaveAccessibleDescription(
                'The Reader hides PGN export and copy tools from students.',
            );

            fireEvent.click(checkbox('Book'));
            await done();
            expect(serverCourse(ref).offeredModes).toEqual(['read', 'solve', 'book']);

            cleanup();
            await openPage(ref);
            expect(checkbox('Book')).toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Book shows the full line in every chapter, including practice solutions. In a task, students can mark a chapter Done from Book without attempting it.',
            );
            fireEvent.click(checkbox('Book'));
            fireEvent.click(checkbox('Read'));
            fireEvent.click(exportSwitch());
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref)).toMatchObject({ offeredModes: ['solve'], allowExport: true });

            cleanup();
            await openPage(ref);
            expect(checkbox('Read')).not.toBeChecked();
            expect(checkbox('Solve')).toBeChecked();
            expect(exportSwitch()).toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch to Solve from a Read chapter. Practice chapters stay in their own mode.',
            );
            expect(exportSwitch()).toHaveAccessibleDescription(
                'Students can export and copy chapter PGNs in the Reader.',
            );

            fireEvent.click(checkbox('Solve'));
            fireEvent.click(exportSwitch());
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref).offeredModes).toEqual([]);
            expect(readCourse(serverCourse(ref)).settings.allowExport).toBe(false);

            cleanup();
            await openPage(ref);
            expect(modes()).toHaveAccessibleDescription(
                'Students see only the chapter’s own mode.',
            );
            expect(checkbox('Read')).not.toBeChecked();
            expect(checkbox('Solve')).not.toBeChecked();
            fireEvent.click(checkbox('Read'));
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch to Read from a practice chapter. Read chapters stay in Read.',
            );
            fireEvent.click(checkbox('Solve'));
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch between Read and practice in every chapter.',
            );
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref)).not.toHaveProperty('offeredModes');
        },
    );

    it('skips an oversized pasted chapter and imports its neighbours into the selected section', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        const dialog = within(screen.getByRole('dialog'));
        const games = [
            '[ChapterName "Before"]\n\n1. d4 *',
            `[ChapterName "Long comment"]\n\n1. e4 { ${'x'.repeat(450_000)} } *`,
            '[ChapterName "After"]\n\n1. c4 *',
        ];
        fireEvent.change(dialog.getByRole('textbox', { name: 'PGN' }), {
            target: { value: games.join('\n\n') },
        });
        const preview = await dialog.findByTestId('add-import-preview');
        expect(preview).toHaveTextContent(/Will be skipped.*Long comment.*451 KB/);
        expect(preview).toHaveTextContent(/shorten its comments or split the study chapter/i);
        fireEvent.click(dialog.getByRole('button', { name: 'Add 2 chapters' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await done();
        expect(
            stored()
                .sections.at(-1)
                ?.items.map((item) => item.title),
        ).toEqual(['Problem 4', 'Before', 'After']);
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
            expect(screen.getByTestId('course-notice').textContent).toMatch(/review the chapters/i);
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

    it('commits the course name on Enter and restores it on Escape', async () => {
        await openPage();
        const title = screen.getByRole<HTMLInputElement>('textbox', { name: 'Course name' });

        fireEvent.change(title, { target: { value: 'Not this' } });
        fireEvent.keyDown(title, { key: 'Escape' });
        expect(title.value).toBe('Polgar mates');
        expect(screen.getByTestId('course-save-state').textContent).toBe('Saved');

        title.focus();
        fireEvent.change(title, { target: { value: 'Polgar endgames' } });
        fireEvent.keyDown(title, { key: 'Enter' });
        expect(screen.getByTestId('course-save-state').textContent).toBe('Unsaved changes');
        await done();
        expect(stored().settings.name).toBe('Polgar endgames');
    });

    it('renames the selected chapter', async () => {
        await openPage();
        fireEvent.click(rowOf('Problem 3'));
        const name = within(screen.getByTestId('selected-item')).getByRole('textbox', {
            name: 'Name',
        });
        fireEvent.change(name, { target: { value: 'Back-rank mate' } });
        fireEvent.blur(name);
        await done();
        expect(stored().sections[0].items.map((view) => view.title)).toEqual([
            'Problem 1',
            'Problem 2',
            'Back-rank mate',
        ]);
    });

    it('counts a title being typed as unsaved until it is committed', async () => {
        await openPage();
        const title = screen.getByRole('textbox', { name: 'Course name' });
        title.focus();
        fireEvent.change(title, { target: { value: 'Edited title' } });

        expect(screen.getByTestId('course-save-state').textContent).toBe('Unsaved changes');
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
        expect(guards()).toBe(true);
    });

    it('keeps a title typed for a chapter another editor removed off every other chapter', async () => {
        await openPage();
        fireEvent.click(rowOf('Problem 2'));
        const name = within(screen.getByTestId('selected-item')).getByRole<HTMLInputElement>(
            'textbox',
            { name: 'Name' },
        );
        expect(name.value).toBe('Problem 2');
        const theirs = serverCourse();
        theirs.chapters?.[0].modules[0].pgns?.splice(1, 1);
        expect(mocks.server.put(admin, theirs).status).toBe(200);
        // An unrelated save meets their version and takes it in while the title is typed.
        const course = screen.getByRole('textbox', { name: 'Course name' });
        fireEvent.change(course, { target: { value: 'Other pending change' } });
        fireEvent.blur(course);
        name.focus();
        fireEvent.change(name, { target: { value: 'Meant for Problem 2' } });
        await waitFor(() => expect(screen.queryByText('Problem 2')).toBeNull(), { timeout: 6000 });

        expect(screen.getByTestId('course-notice').textContent).toMatch(/no longer exists/);
        fireEvent.blur(
            within(screen.getByTestId('selected-item')).getByRole('textbox', { name: 'Name' }),
        );
        await done();
        expect(stored().sections[0].items.map((view) => view.title)).toEqual([
            'Problem 1',
            'Problem 3',
        ]);
    }, 12_000);

    it('tells the author why a chapter title was refused and keeps it for correcting', async () => {
        await openPage();
        const name = within(screen.getByTestId('selected-item')).getByRole<HTMLInputElement>(
            'textbox',
            { name: 'Name' },
        );
        fireEvent.change(name, { target: { value: 'x'.repeat(450_000) } });
        fireEvent.blur(name);

        expect(screen.getByTestId('course-notice').textContent).toMatch(/400 KB/);
        expect(name.value).toHaveLength(450_000);
        fireEvent.keyDown(name, { key: 'Escape' });
        expect(name.value).toBe('Problem 1');
    });

    it('saves before Preview and stays on the page while the course cannot be saved', async () => {
        await openPage();
        choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Solve');
        const field = screen.getByRole('textbox', { name: 'Course name' });
        fireEvent.change(field, { target: { value: '' } });
        fireEvent.blur(field);

        fireEvent.click(screen.getByRole('link', { name: 'Preview' }));
        await waitFor(() =>
            expect(screen.getByTestId('course-notice').textContent).toMatch(/needs a name/),
        );
        expect(mocks.push).not.toHaveBeenCalled();
        expect(
            within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }),
        ).toHaveTextContent('Solve');

        fireEvent.change(field, { target: { value: 'Polgar mates' } });
        fireEvent.blur(field);
        fireEvent.click(screen.getByRole('link', { name: 'Preview' }));
        await waitFor(() =>
            expect(mocks.push).toHaveBeenCalledWith('/study/course/MEMBER/member.polgar-0001'),
        );
        expect(storedItem('Problem 2').settings.mode).toBe('solve');
    });

    it('saves before Edit moves and comments opens the chapter in the reader', async () => {
        await openPage();
        fireEvent.click(rowOf('Problem 2'));
        choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Memorize');

        fireEvent.click(screen.getByRole('link', { name: 'Edit moves and comments' }));
        await waitFor(() => expect(mocks.push).toHaveBeenCalled());
        const chapter = storedItem('Problem 2');
        expect(mocks.push).toHaveBeenCalledWith(
            `/study/course/MEMBER/member.polgar-0001?item=${encodeURIComponent(chapter.key)}&edit=1`,
        );
        expect(chapter.settings.mode).toBe('memorize');
    });

    it('asks before another page replaces changes that cannot be saved', async () => {
        await openPage();
        const field = screen.getByRole('textbox', { name: 'Course name' });
        fireEvent.change(field, { target: { value: '' } });
        fireEvent.blur(field);
        expect(guards()).toBe(true);

        let leaving = otherPage();
        let dialog = await screen.findByRole('dialog');
        expect(dialog.textContent).toMatch(/not saved/);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
        await expect(leaving).resolves.toBe(false);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        leaving = otherPage();
        dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Leave without saving' }));
        await expect(leaving).resolves.toBe(true);
    });

    it('lets another page open without asking once the changes are saved', async () => {
        await openPage();
        choose(within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }), 'Solve');

        await expect(otherPage()).resolves.toBe(true);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(storedItem('Problem 2').settings.mode).toBe('solve');
    });

    it('reads a course New course created from the server once it is saved and left', async () => {
        const created = newCourse({ api: api(), user: member }, { family: 'personal', name: '' });
        if (!created.ok) throw new Error(created.error);
        const { ref } = created.editor;
        handOver(created.editor);
        renderWithIntl(<CourseManagePage courseRef={ref} />);
        const input = await screen.findByRole('textbox', { name: 'Course name' });
        fireEvent.change(input, { target: { value: 'First' } });
        fireEvent.blur(input);
        await done();
        cleanup();

        const saved = serverCourse(ref);
        expect(mocks.server.put(admin, { ...saved, name: 'Changed elsewhere' }).status).toBe(200);
        renderWithIntl(<CourseManagePage courseRef={ref} />);
        const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Course name' });
        expect(field.value).toBe('Changed elsewhere');
    });

    it('retires a directly opened course after another tab deletes it', async () => {
        const ref = { ...REF, id: 'member.opened-directly' };
        mocks.server.seed({ ...polgar(), ...ref });
        await openPage(ref);
        expect(screen.getByRole('link', { name: 'Preview' })).toBeVisible();
        await act(async () => {
            expect(await deleteCourse({ api: api(), user: member }, ref)).toEqual({ ok: true });
        });
        expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
        expect(screen.getByTestId('course-save-state')).toBeEmptyDOMElement();
    });

    it.each([503, 403, 404, 'blocked'] as const)(
        'checks availability after a direct open when the next read answers %s',
        async (answer) => {
            const ref = { ...REF, id: `member.direct-${answer}` };
            mocks.server.seed({ ...polgar(), ...ref });
            const opened = mocks.server.get(member, ref.type, ref.id);
            const get = vi
                .spyOn(mocks.server, 'get')
                .mockReturnValueOnce(opened)
                .mockReturnValueOnce(
                    answer === 'blocked'
                        ? { status: 200, body: { course: serverCourse(ref), isBlocked: true } }
                        : { status: answer, body: {} },
                );
            try {
                await openPage(ref);
                await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
                if (answer === 503) {
                    expect(screen.getByRole('link', { name: 'Preview' })).toBeVisible();
                    expect(screen.getByTestId('course-save-state')).toHaveTextContent('Saved');
                } else {
                    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
                    expect(screen.getByTestId('course-save-state')).toBeEmptyDOMElement();
                }
            } finally {
                get.mockRestore();
            }
        },
    );

    it('keeps the draft but retires the reader links and delete action when the store drops its course', async () => {
        await courseStore.refresh(api(), REF);
        const page = renderWithIntl(<CourseManagePage courseRef={REF} />);
        await screen.findByText('Problem 1');
        fireEvent.change(chapterField(), { target: { value: 'My unfinished name' } });
        await act(async () => {
            expect(await deleteCourse({ api: api(), user: member }, REF)).toEqual({ ok: true });
        });
        expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Edit moves and comments' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Delete course' })).toBeNull();
        expect(chapterField()).toHaveValue('My unfinished name');
        expect(screen.getByTestId('course-save-state')).toHaveTextContent('Unsaved changes');
        expect(guards()).toBe(true);
        mocks.user = lapsed;
        page.rerender(<CourseManagePage courseRef={REF} />);
        expect(screen.getByRole('alert')).toHaveTextContent('This course does not exist');
        expect(screen.queryByText(/no saved version/)).toBeNull();
    });

    it.each([403, 'blocked'] as const)(
        'keeps reader actions through transient refresh errors and restores them after another save (%s)',
        async (denial) => {
            await courseStore.refresh(api(), REF);
            const remote = await openCourse({ api: api(), user: member }, REF);
            if (!remote.ok) throw Error(remote.error);
            await openPage();
            mocks.server.schedule({ kind: 'fail', status: 503 }, 'GET');
            await act(async () => {
                await expect(courseStore.refresh(api(), REF)).rejects.toBeDefined();
            });
            expect(screen.getByRole('link', { name: 'Preview' })).toBeVisible();
            const get = vi.spyOn(mocks.server, 'get');
            try {
                if (denial === 403) {
                    get.mockReturnValue({ status: 403, body: {} });
                } else {
                    get.mockReturnValue({
                        status: 200,
                        body: { course: serverCourse(), isBlocked: true },
                    });
                }
                await act(async () => {
                    const refresh = courseStore.refresh(api(), REF);
                    if (denial === 403) await expect(refresh).rejects.toBeDefined();
                    else await refresh;
                });
                expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
                expect(screen.getByTestId('course-save-state')).toBeEmptyDOMElement();
                expect(screen.queryByRole('button', { name: 'Delete course' })).toBeNull();
                await act(async () => {
                    remote.editor.apply({
                        type: 'setCourseSettings',
                        settings: { name: 'Saved again' },
                    });
                    expect((await remote.editor.flush()).status).toBe('saved');
                });
                expect(screen.getByRole('link', { name: 'Preview' })).toBeVisible();
                expect(screen.getByRole('link', { name: 'Edit moves and comments' })).toBeVisible();
            } finally {
                get.mockRestore();
            }
        },
    );

    it('offers discard and removes dead reader and delete actions after a remote deletion', async () => {
        await openPage();
        expect(mocks.server.delete(member, REF.type, REF.id).status).toBe(200);
        fireEvent.change(titleField(), { target: { value: 'My pending title' } });
        fireEvent.blur(titleField());
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        await screen.findByText('This course no longer exists');
        expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Delete course' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Discard changes and leave' }));
        expect(mocks.push).toHaveBeenCalledWith('/study');
        expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
    });

    it('offers to discard a new course the server refuses at the course limit', async () => {
        for (let i = 2; i <= 20; i++) {
            const answer = mocks.server.put(member, {
                ...polgar(),
                id: `member.course-${i}`,
                chapters: [],
            });
            expect(answer.status).toBe(200);
        }
        const created = newCourse({ api: api(), user: member }, { family: 'personal', name: '' });
        if (!created.ok) throw new Error(created.error);
        const { ref } = created.editor;
        handOver(created.editor);
        renderWithIntl(<CourseManagePage courseRef={ref} />);
        const input = await screen.findByRole('textbox', { name: 'Course name' });
        fireEvent.change(input, { target: { value: 'One too many' } });
        fireEvent.blur(input);
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));

        const notice = await screen.findByTestId('course-notice');
        await waitFor(() => expect(notice.textContent).toMatch(/at most 20 courses/));
        expect(mocks.push).not.toHaveBeenCalled();
        fireEvent.click(within(notice).getByRole('button', { name: 'Discard changes and leave' }));
        expect(mocks.push).toHaveBeenCalledWith('/study');
        cleanup();

        renderWithIntl(<CourseManagePage courseRef={ref} />);
        expect((await screen.findByTestId('course-open-failed')).textContent).toMatch(
            /does not exist/,
        );
    });

    it('deletes the course after confirmation', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('button', { name: 'Delete course' }));
        const dialog = screen.getByRole('dialog');
        expect(dialog.textContent).toMatch(/Delete Polgar mates\?/);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete course' }));

        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
        expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
    });

    it('keeps the delete dialog open with the reason when deleting fails, and tries again', async () => {
        await openPage();
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'DELETE');
        fireEvent.click(screen.getByRole('button', { name: 'Delete course' }));
        const dialog = screen.getByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete course' }));

        await waitFor(() => expect(dialog.textContent).toMatch(/confirm the deletion/i));
        expect(mocks.server.stored(REF.type, REF.id)).toBeTruthy();
        expect(mocks.push).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete course' }));
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
        expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
    });

    it('stops offering edits when the owner can no longer edit, and still offers Delete', async () => {
        const page = renderWithIntl(<CourseManagePage courseRef={REF} />);
        await screen.findByText('Problem 1');
        mocks.user = { ...member, subscriptionStatus: SubscriptionStatus.Canceled };
        page.rerender(<CourseManagePage courseRef={REF} />);

        expect(await screen.findByText(/can no longer edit this course/)).toBeTruthy();
        expect(screen.queryByRole('textbox', { name: 'Course name' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add chapters' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Delete course' }));
        fireEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete course' }),
        );
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
        expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
    });

    it('offers a drag handle on each chapter', async () => {
        await openPage();
        for (const title of ['Problem 1', 'Problem 2', 'Problem 3', 'Problem 4']) {
            expect(rowOf(title).querySelector('[data-field="__reorder__"]')).toBeTruthy();
        }
    });

    it('drops the checked chapters together before the row the dragged one landed on', async () => {
        const course = serverCourse();
        course.chapters?.[0].modules[0].pgns?.push(item('px', 'Fourth'), item('py', 'Fifth'));
        expect(mocks.server.put(member, course).status).toBe(200);
        await openPage();
        for (const title of ['Problem 1', 'Problem 2']) {
            fireEvent.click(within(rowOf(title)).getByRole('checkbox'));
        }
        const ref = mocks.grid;
        const grid = ref?.current;
        if (!ref || !grid) throw new Error('no grid');
        await act(async () => {
            await grid.setRowPosition('item:p1', 'item:px', 'above');
            const section = gridRowNodeSelector(ref, 'section:s1');
            const order = section && 'children' in section ? section.children : [];
            // The grid has moved only the dragged row.
            expect(order).toEqual(['item:p2', 'item:p3', 'item:p1', 'item:px', 'item:py']);
            const row = grid.getRow<object>('item:p1');
            if (!row) throw new Error('no row');
            grid.publishEvent('rowOrderChange', {
                row,
                oldIndex: 0,
                targetIndex: order.indexOf('item:p1'),
                oldParent: 'section:s1',
                newParent: 'section:s1',
            });
        });
        await done();
        expect(stored().sections[0].items.map((view) => view.id)).toEqual([
            'p3',
            'p1',
            'p2',
            'px',
            'py',
        ]);
    });

    const titleField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Course name' });
    const chapterField = () =>
        within(screen.getByTestId('selected-item')).getByRole<HTMLInputElement>('textbox', {
            name: 'Name',
        });
    const lapsed = { ...member, subscriptionStatus: SubscriptionStatus.Canceled };

    function guards(to = '/games', type: 'push' | 'beforeunload' = 'push') {
        const enabled = mocks.guard?.enabled;
        return typeof enabled === 'function' ? enabled({ to, type }) : enabled;
    }

    it('opens only the selected chapter in edit mode', async () => {
        await openPage();
        fireEvent.click(rowOf('Problem 2'));
        expect(screen.getByRole('link', { name: 'Edit moves and comments' })).toHaveAttribute(
            'href',
            `/study/course/MEMBER/member.polgar-0001?item=${encodeURIComponent(storedItem('Problem 2').key)}&edit=1`,
        );
        expect(screen.getByRole('link', { name: 'Preview' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/member.polgar-0001',
        );
    });

    it('allows clean navigation and leaves Ctrl-click and external new tabs to the browser', async () => {
        await openPage();
        expect(guards()).toBe(false);
        fireEvent.change(titleField(), { target: { value: 'Pending title' } });
        expect(guards()).toBe(true);
        expect(guards('https://shop.chessdojo.club')).toBe(false);
        expect(guards('/profile?view=progress')).toBe(false);
        expect(
            fireEvent.click(screen.getByRole('link', { name: 'Preview' }), { ctrlKey: true }),
        ).toBe(true);
        expect(mocks.push).not.toHaveBeenCalled();
    });

    it('keeps the remote rename after the author types and erases a typo', async () => {
        await openPage();
        const remote = serverCourse();
        const games = remote.chapters?.[0].modules[0].pgns;
        if (!games) throw Error('No games in fixture');
        games[0] = item('p1', 'Remote title');
        expect(mocks.server.put(admin, remote).status).toBe(200);
        fireEvent.change(titleField(), { target: { value: 'My course rename' } });
        fireEvent.blur(titleField());
        chapterField().focus();
        fireEvent.change(chapterField(), { target: { value: 'Mistype' } });
        fireEvent.change(chapterField(), { target: { value: 'Problem 1' } });
        await screen.findByText('Remote title', {}, { timeout: 6000 });
        expect(chapterField()).toHaveValue('Remote title');
        fireEvent.blur(chapterField());
        await done();
        expect(stored().sections[0].items[0].title).toBe('Remote title');
    }, 10000);

    it('retains refused text while editing a different chapter', async () => {
        await openPage();
        const huge = 'z'.repeat(450_000);
        fireEvent.change(chapterField(), { target: { value: huge } });
        fireEvent.blur(chapterField());
        fireEvent.click(rowOf('Problem 2'));
        expect(chapterField()).toHaveValue('Problem 2');
        expect(screen.getByTestId('course-save-state')).toHaveTextContent('Unsaved changes');
        fireEvent.click(rowOf('Problem 1'));
        expect(chapterField().value.length).toBe(huge.length);
        fireEvent.keyDown(chapterField(), { key: 'Escape' });
        expect(guards()).toBe(false);
    });

    it('cancels Add section without saving a section', async () => {
        await openPage();
        const writes = mocks.server.writes;
        fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Section name' }), {
            target: { value: 'Endgames' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await done();
        expect(stored().sections.map((section) => section.name)).toEqual([
            'Mate in one',
            'Mate in two',
        ]);
        expect(mocks.server.writes).toBe(writes);
    });

    it.each(['Endgames', 'Section 3'])('adds one section named %s on Save', async (name) => {
        await openPage();
        fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
        const dialog = within(screen.getByRole('dialog'));
        const input = dialog.getByRole('textbox', { name: 'Section name' });
        expect(input).toHaveValue('Section 3');
        fireEvent.change(input, { target: { value: name } });
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
        await done();
        expect(stored().sections.map((section) => section.name)).toEqual([
            'Mate in one',
            'Mate in two',
            name,
        ]);
    });

    it.each(['Add section', 'Chapters open in'])(
        'explains the size refusal from %s',
        async (action) => {
            mocks.server.seed({ ...polgar(), description: 'x'.repeat(410000) });
            await openPage();
            if (action === 'Add section') {
                fireEvent.click(screen.getByRole('button', { name: action }));
                const dialog = within(screen.getByRole('dialog'));
                const name = dialog.getByRole('textbox', { name: 'Section name' });
                fireEvent.change(name, { target: { value: 'E' } });
                fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
                expect(dialog.getByRole('alert')).toHaveTextContent(/shorten these chapters/i);
                expect(name).toHaveValue('E');
            } else choose(screen.getByRole('combobox', { name: action }), 'Memorize');
            expect(screen.queryByTestId('course-notice')).toHaveTextContent(/400 KB/);
            expect(stored().sections).toHaveLength(2);
            expect(stored().settings.defaultMode).toBeUndefined();
        },
    );

    it('keeps a refused section rename in its dialog and accepts a correction', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('button', { name: 'Actions for Mate in one' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const dialog = within(screen.getByRole('dialog'));
        const input = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Section name' });
        fireEvent.change(input, { target: { value: 'r'.repeat(450000) } });
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
        expect(screen.queryByRole('dialog')).toBeVisible();
        expect(input.value.length).toBe(450000);
        expect(dialog.getByRole('alert')).toHaveTextContent(/400 KB/);
        expect(dialog.getByRole('alert')).toHaveTextContent(/shorten the section name/i);
        fireEvent.change(input, { target: { value: 'Mates' } });
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
        await done();
        expect(stored().sections[0].name).toBe('Mates');
    });

    it('protects a changed section name until its dialog is cancelled', async () => {
        await openPage();
        fireEvent.click(screen.getByRole('button', { name: 'Actions for Mate in one' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Section name' }), {
            target: { value: 'New section title' },
        });
        expect(guards()).toBe(true);
        expect(screen.getByTestId('course-save-state')).toHaveTextContent('Unsaved changes');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(guards()).toBe(false);
    });

    it.each(['Discard', 'Back'])(
        'does not create a blocked course when choosing %s with a corrected title still focused',
        async (action) => {
            const created = newCourse(
                { api: api(), user: member },
                { family: 'personal', name: '' },
            );
            if (!created.ok) throw Error('Could not start course');
            const editor = created.editor;
            handOver(editor);
            editor.apply({ type: 'addSection', name: 'My section' });
            renderWithIntl(<CourseManagePage courseRef={editor.ref} />);
            const title = await screen.findByRole<HTMLInputElement>('textbox', {
                name: 'Course name',
            });
            fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            await screen.findByTestId('course-notice');
            title.focus();
            fireEvent.change(title, { target: { value: 'Discarded course' } });
            if (action === 'Discard') {
                await userEvent.click(
                    screen.getByRole('button', { name: 'Discard changes and leave' }),
                );
                expect(mocks.push).toHaveBeenCalledWith('/study');
            } else {
                const leaving = otherPage();
                const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
                await userEvent.click(
                    within(dialog).getByRole('button', { name: 'Leave without saving' }),
                );
                await expect(leaving).resolves.toBe(true);
            }
            cleanup();
            await act(async () => {
                await Promise.resolve();
            });
            expect(mocks.server.stored(editor.ref.type, editor.ref.id)).toBeUndefined();
        },
    );

    it('keeps focused text and asks after a flush with no outstanding course writes', async () => {
        await openPage();
        titleField().focus();
        fireEvent.change(titleField(), { target: { value: 'A pending name' } });
        const leaving = otherPage();
        const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
        expect(stored().settings.name).toBe('Polgar mates');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
        await expect(leaving).resolves.toBe(false);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(titleField()).toHaveValue('A pending name');
        expect(guards()).toBe(true);
    });

    it('keeps the page open while a failed write can still retry', async () => {
        await openPage();
        fireEvent.change(titleField(), { target: { value: 'Waiting for network' } });
        fireEvent.blur(titleField());
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'PUT');
        const leaving = otherPage();
        await screen.findByTestId('course-notice');
        expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull();
        await expect(leaving).resolves.toBe(false);
        expect(stored().settings.name).toBe('Polgar mates');
    });

    it('preserves a focused draft and the leave decision across a subscription lapse', async () => {
        const page = renderWithIntl(<CourseManagePage courseRef={REF} />);
        await screen.findByText('Problem 1');
        fireEvent.change(chapterField(), { target: { value: 'My unfinished name' } });
        const leaving = otherPage();
        await screen.findByRole('dialog', { name: 'Leave without saving?' });
        mocks.user = lapsed;
        page.rerender(<CourseManagePage courseRef={REF} />);
        expect(screen.getByText(/Changes you made after the last save/)).toBeTruthy();
        expect(guards()).toBe(true);
        const dialog = screen.getByRole('dialog', { name: 'Leave without saving?' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
        await expect(leaving).resolves.toBe(false);
        mocks.user = member;
        page.rerender(<CourseManagePage courseRef={REF} />);
        expect(chapterField()).toHaveValue('My unfinished name');
    });

    it('clears private course details immediately on account change and reopens with the new account', async () => {
        const page = renderWithIntl(<CourseManagePage courseRef={REF} />);
        await screen.findByText('Problem 1');
        mocks.user = { ...member, username: 'other' };
        page.rerender(<CourseManagePage courseRef={REF} />);
        expect(screen.queryByText('Problem 1')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Delete course' })).toBeNull();
        expect(await screen.findByTestId('course-open-failed')).toHaveTextContent(/does not exist/);
    });

    it.each([true, false])(
        'deletion stays final after unmount with pending edits, revision present %s',
        async (revision) => {
            if (!revision) mocks.server.seed(polgar());
            await openPage();
            fireEvent.change(titleField(), { target: { value: 'Pending rename' } });
            fireEvent.blur(titleField());
            fireEvent.click(screen.getByRole('button', { name: 'Delete course' }));
            fireEvent.click(
                within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete course' }),
            );
            await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
            cleanup();
            await act(async () => {
                await Promise.resolve();
            });
            expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
            expect(mocks.server.requests.at(-1)?.method).toBe('DELETE');
        },
    );

    it('defers deletion when the last write can retry and explains how to finish', async () => {
        await openPage();
        fireEvent.change(titleField(), { target: { value: 'Pending rename' } });
        fireEvent.blur(titleField());
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'PUT');
        fireEvent.click(screen.getByRole('button', { name: 'Delete course' }));
        const dialog = within(screen.getByRole('dialog'));
        fireEvent.click(dialog.getByRole('button', { name: 'Delete course' }));
        expect(await dialog.findByRole('alert')).toHaveTextContent(/still trying to save/i);
        expect(mocks.server.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
        fireEvent.click(dialog.getByRole('button', { name: 'Delete course' }));
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
        expect(mocks.server.stored(REF.type, REF.id)).toBeUndefined();
    });

    it('reads the latest stored title after a handed-over session retries an ordinary unmount save', async () => {
        const created = newCourse({ api: api(), user: member }, { family: 'personal', name: '' });
        if (!created.ok) throw Error('Could not start course');
        const editor = created.editor;
        handOver(editor);
        const open = () => renderWithIntl(<CourseManagePage courseRef={editor.ref} />);
        open();
        await screen.findByRole('textbox', { name: 'Course name' });
        fireEvent.change(titleField(), { target: { value: 'Saved on retry' } });
        fireEvent.blur(titleField());
        mocks.server.schedule({ kind: 'fail', status: 500 }, 'PUT');
        cleanup();
        await waitFor(() => expect(serverCourse(editor.ref).name).toBe('Saved on retry'), {
            timeout: 5000,
        });
        expect(
            mocks.server.put(admin, { ...serverCourse(editor.ref), name: 'Newer remote rename' })
                .status,
        ).toBe(200);
        open();
        expect(await screen.findByRole('textbox', { name: 'Course name' })).toHaveValue(
            'Newer remote rename',
        );
    }, 10000);

    it('appends checked chapters when dropped on the section itself', async () => {
        await openPage();
        for (const name of ['Problem 1', 'Problem 3'])
            fireEvent.click(within(rowOf(name)).getByRole('checkbox'));
        const ref = mocks.grid;
        const grid = ref?.current;
        if (!ref || !grid) throw Error('No grid');
        await act(async () => {
            grid.unstable_applyPipeProcessors('isRowReorderValid', false, {
                sourceRowId: 'item:p3',
                targetRowId: 'section:s2',
                dropPosition: 'inside',
                dragDirection: 'down',
            });
            await grid.setRowPosition('item:p3', 'section:s2', 'inside');
            const node = gridRowNodeSelector(ref, 'section:s2');
            if (!node || !('children' in node)) throw Error('No section');
            const row = grid.getRow<object>('item:p3');
            if (!row) throw Error('No dragged row');
            grid.publishEvent('rowOrderChange', {
                row,
                oldIndex: 2,
                targetIndex: node.children.indexOf('item:p3'),
                oldParent: 'section:s1',
                newParent: 'section:s2',
            });
        });
        await done();
        expect(stored().sections[1].items.map((i) => i.title)).toEqual([
            'Problem 4',
            'Problem 1',
            'Problem 3',
        ]);
    });
});
