import type { CourseApiContextType } from '@/api/courseApi';
import { Course, CourseModuleType, CourseStatus, CourseType } from '@/database/course';
import { Requirement } from '@/database/requirement';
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
import { allowSubscriberCourses } from '../courseEditor/testing/memberCourses';
import { polgarTask } from '../overviewFixtures';
import { CourseManagePage } from './CourseManagePage';
import { handOver } from './sessionHandoff';

beforeEach(allowSubscriberCourses);

type GuardOptions = Parameters<typeof useNavigationGuard>[0];

const mocks = vi.hoisted(() => ({
    server: undefined as unknown as FakeCourseServer,
    user: undefined as unknown as User,
    push: vi.fn(),
    cover: vi.fn<CourseApiContextType['setCourseCover']>(),
    guard: undefined as GuardOptions | undefined,
    grid: undefined as RefObject<GridApiPro | null> | undefined,
    query: '',
    tasks: [] as Requirement[],
}));

vi.mock('next/navigation', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock('@/api/cache/requirements', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useRequirements: () => ({ requirements: mocks.tasks }),
}));

vi.mock('next-navigation-guard', () => ({
    useNavigationGuard: (options: GuardOptions) => {
        mocks.guard = options;
        return { active: false, accept: vi.fn(), reject: vi.fn() };
    },
}));
// Simulate a drop through the grid API.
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

const api = () => ({ ...mocks.server.api(() => mocks.user), setCourseCover: mocks.cover });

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

/** Read the saved course in the Reader's format. */
function stored() {
    const course = mocks.server.stored(REF.type, REF.id);
    if (!course) throw new Error('not stored');
    return readCourse(course);
}

/** Return the raw course from the server. */
function serverCourse(ref: { type: string; id: string } = REF): Course {
    const course = mocks.server.stored(ref.type, ref.id);
    if (!course) throw new Error('not stored');
    return course;
}

/** Simulate a request to navigate to the games page. */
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

function toggleAdvanced() {
    fireEvent.click(screen.getByRole('switch', { name: 'Advanced' }));
}

async function openPage(ref = REF) {
    renderWithIntl(<CourseManagePage courseRef={ref} />);
    await screen.findByText('Problem 1');
}

const COVER_PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1bcAAAAASUVORK5CYII=';

const COVER_WEBP =
    'UklGRlwAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAgFZQOCA0AAAA8AEAnQEqAQABAAEAHCWgAnS6AfgABEwAAP71uH/+mkeNI8aR8XD/7oE/dAn7oE/9zaAAAA==';

/** Happy DOM has no image decoder or canvas encoder. */
function decodedCover(width: number, height: number) {
    const drawImage = vi.fn();
    vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
        this: HTMLImageElement,
    ) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        vi.fn().mockReturnValue({ drawImage }),
    );
    const encoded = new Blob([Uint8Array.from(atob(COVER_WEBP), (c) => c.charCodeAt(0))], {
        type: 'image/webp',
    });
    const encode = vi
        .spyOn(HTMLCanvasElement.prototype, 'toBlob')
        .mockImplementation((callback) => callback(encoded));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:course-cover-input');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.stubGlobal(
        'Image',
        class extends Image {
            get naturalWidth() {
                return width;
            }
            get naturalHeight() {
                return height;
            }
            decode() {
                return Promise.resolve();
            }
        },
    );
    return { drawImage, encode };
}

function selectCover(name = 'Upload cover') {
    const bytes = Uint8Array.from(atob(COVER_PNG), (char) => char.charCodeAt(0));
    fireEvent.change(screen.getByLabelText(name, { selector: 'input' }), {
        target: { files: [new File([bytes], 'cover.png', { type: 'image/png' })] },
    });
}

async function done() {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/study'));
}

describe('CourseManagePage', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mocks.server = createFakeCourseServer();
        mocks.user = member;
        mocks.push.mockReset();
        mocks.cover.mockReset();
        mocks.query = '';
        mocks.tasks = [];
        const seeded = mocks.server.put(member, polgar());
        if (seeded.status !== 200) throw new Error(JSON.stringify(seeded.body));
    });

    it('puts chapters first and offers the advanced controls from the last switch', async () => {
        await openPage();
        const add = screen.getByRole('button', { name: 'Add chapters' });
        const about = screen.getByRole('button', { name: 'About this course' });
        const advanced = screen.getByRole('switch', { name: 'Advanced' });
        const before = (first: Element, second: Element) =>
            expect(
                first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
            ).toBeTruthy();
        before(add, about);
        before(about, screen.getByText('Course settings'));
        before(screen.getByText('Selected chapter'), advanced);
        expect(advanced).not.toBeChecked();
        expect(advanced).not.toHaveAccessibleDescription();
        expect(screen.getByRole('textbox', { name: 'What will the reader study?' })).toBeVisible();
        expect(screen.getByRole('combobox', { name: 'Who can open it' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Upload cover' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Delete course' })).toBeVisible();
        const optional = () => [
            screen.queryByRole('tab', { name: 'Milestones' }),
            screen.queryByRole('textbox', { name: 'Reference 1' }),
            screen.queryByRole('combobox', { name: 'Kind' }),
            screen.queryByRole('combobox', { name: 'Chapters open in' }),
            screen.queryByRole('switch', { name: 'Students can switch modes' }),
            screen.queryByRole('switch', { name: 'Students may export and copy the PGN' }),
        ];
        for (const field of optional()) expect(field).toBeNull();
        expect(screen.queryByText('Display options')).toBeNull();
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.queryByRole('tabpanel')).toBeNull();
        toggleAdvanced();
        for (const field of optional()) expect(field).toBeInTheDocument();
        before(add, about);
        fireEvent.click(screen.getByRole('tab', { name: 'Milestones' }));
        toggleAdvanced();
        expect(screen.getByRole('button', { name: 'Add chapters' })).toBeVisible();
        expect(screen.getByText('Selected chapter')).toBeVisible();
    });

    it.each([
        { settings: {}, count: 0 },
        { settings: { allowExport: true }, count: 1 },
        { settings: { milestoneMode: 'chapter', allowExport: true }, count: 2 },
    ] as const)(
        'reports $count advanced course settings and preserves them on a simple edit',
        async ({ settings, count }) => {
            mocks.server.seed({ ...polgar(), ...settings });
            await openPage();
            const advanced = screen.getByRole('switch', { name: 'Advanced' });
            if (count === 0) expect(advanced).not.toHaveAccessibleDescription();
            else
                expect(advanced).toHaveAccessibleDescription(
                    count === 1
                        ? '1 advanced setting is set in this course.'
                        : '2 advanced settings are set in this course.',
                );
            fireEvent.change(titleField(), { target: { value: 'Rook endings' } });
            fireEvent.blur(titleField());
            await done();
            expect(serverCourse()).toMatchObject({ name: 'Rook endings', ...settings });
        },
    );

    it('starts simple for an admin and remembers one preference for the page and dialog', async () => {
        mocks.user = admin;
        await openPage();
        expect(screen.getByRole('switch', { name: 'Advanced' })).not.toBeChecked();
        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        toggleAdvanced();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        cleanup();
        await openPage();
        expect(
            await screen.findByRole('switch', { name: 'Advanced', checked: true }),
        ).toBeChecked();
        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        expect(
            within(screen.getByRole('dialog')).getByRole('switch', { name: 'Advanced' }),
        ).toBeChecked();
        toggleAdvanced();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('tablist')).toBeNull();
    });

    it('opens the empty About guide below Chapters and saves the five answers', async () => {
        await openPage();
        toggleAdvanced();
        const toggle = screen.getByRole('button', { name: 'About this course' });
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(
            screen.getByRole('tab', { name: 'Chapters' }).compareDocumentPosition(toggle) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        const type = (label: string, text: string) => {
            const field = screen.getByRole('textbox', { name: label });
            fireEvent.change(field, { target: { value: text } });
            fireEvent.blur(field);
            return field;
        };
        type('What will the reader study?', 'Study two endgames.');
        type(
            'How should the reader work through one item?',
            'Set up the position.\nPlay for a draw.',
        );
        type(
            'How long should readers try before checking their work or moving on?',
            'Check after two minutes.',
        );
        type(
            'What should the reader be able to spot, explain or do afterward?',
            'Find the opposition.',
        );
        type('Reference 1', 'Workbook');
        expect(type('Link 1 (optional)', 'javascript:alert(1)')).toHaveAttribute(
            'aria-invalid',
            'true',
        );
        type('Link 1 (optional)', 'https://example.org/collection');
        const kind = screen.getByRole('combobox', { name: 'Kind' });
        choose(kind, 'Middlegame & Strategy');
        expect(
            screen.getByText(/Which plans or candidate moves should they compare/),
        ).toBeVisible();
        await done();
        expect(serverCourse()).toMatchObject({
            kind: 'middlegame',
            about: [
                { key: 'introduction', text: 'Study two endgames.' },
                { key: 'steps', steps: ['Set up the position.', 'Play for a draw.'] },
                { key: 'whenToCheck', text: 'Check after two minutes.' },
                { key: 'outcomes', outcomes: ['Find the opposition.'] },
                {
                    key: 'references',
                    references: [{ label: 'Workbook', url: 'https://example.org/collection' }],
                },
            ],
        });
    });

    it('collapses a saved guide to one summary that the author can reopen', async () => {
        mocks.server.seed({
            ...polgar(),
            about: [{ key: 'introduction', text: 'Study the rook ending.' }],
        });
        await openPage();
        const toggle = screen.getByRole('button', { name: /About this course/ });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveTextContent('Study the rook ending.');
        expect(screen.queryByRole('textbox', { name: 'What will the reader study?' })).toBeNull();
        fireEvent.click(toggle);
        expect(screen.getByRole('textbox', { name: 'What will the reader study?' })).toHaveValue(
            'Study the rook ending.',
        );
    });

    it('retains field titles, visibility, order and hidden answers when the course is saved', async () => {
        mocks.server.seed({
            ...polgar(),
            about: [
                { key: 'introduction', text: 'Rook endings' },
                { key: 'steps', steps: ['Set up both kings.'] },
                { key: 'outcomes', outcomes: ['Recognize opposition.'] },
            ],
        });
        await openPage();
        toggleAdvanced();
        fireEvent.click(screen.getByRole('button', { name: /About this course/ }));
        const question = screen.getByRole('textbox', {
            name: 'What should the reader be able to spot, explain or do afterward?',
        });
        const section = question.closest('section');
        if (!section) throw new Error('Missing outcome editor');
        const region = within(section);
        fireEvent.click(region.getByText('Display options'));
        const rename = region.getByRole('textbox', { name: 'Title shown to readers' });
        fireEvent.change(rename, { target: { value: 'Endgame skills' } });
        fireEvent.blur(rename);
        fireEvent.click(region.getByRole('button', { name: 'Move Endgame skills up' }));
        fireEvent.click(region.getByRole('button', { name: 'Move Endgame skills up' }));
        fireEvent.click(region.getByRole('checkbox', { name: 'Hide from Contents' }));
        expect(question).toHaveValue('Recognize opposition.');
        await done();
        expect(serverCourse()).toMatchObject({
            about: [
                { key: 'introduction' },
                {
                    key: 'outcomes',
                    title: 'Endgame skills',
                    hidden: true,
                    outcomes: ['Recognize opposition.'],
                },
                { key: 'steps' },
                { key: 'whenToCheck' },
                { key: 'references' },
            ],
        });
    });

    it('offers a cover to the owner and rejects oversized and corrupt files before upload', async () => {
        await openPage();
        const input = screen.getByLabelText('Upload cover', { selector: 'input' });
        fireEvent.change(input, {
            target: {
                files: [
                    new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'large.png', {
                        type: 'image/png',
                    }),
                ],
            },
        });
        expect(await screen.findByText(/choose an image of 25 MiB or less/i)).toBeInTheDocument();
        fireEvent.change(input, {
            target: { files: [new File(['hello'], 'invalid.png', { type: 'image/png' })] },
        });
        expect(await screen.findByText(/valid PNG, JPEG or WebP/i)).toBeInTheDocument();
        expect(serverCourse().coverUrl).toBeUndefined();
        expect(mocks.cover).not.toHaveBeenCalled();
    });

    it.each([
        [16_385, 1],
        [1, 16_385],
        [8001, 8000],
    ])('rejects a %i × %i cover before sending its bytes', async (width, height) => {
        decodedCover(width, height);
        const decode = vi.spyOn(Image.prototype, 'decode');
        try {
            await openPage();
            selectCover();
            expect(
                await screen.findByText(/choose an image no larger than 16,384 pixels per side/i),
            ).toBeInTheDocument();
            expect(decode).not.toHaveBeenCalled();
            expect(mocks.cover).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('uploads the encoded cover from a 50 MP phone photo larger than 2 MiB', async () => {
        const { drawImage } = decodedCover(8192, 6144);
        const photo = new File(
            [new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(4 * 1024 * 1024)],
            'phone.jpg',
            { type: 'image/jpeg' },
        );
        try {
            await openPage();
            fireEvent.change(screen.getByLabelText('Upload cover', { selector: 'input' }), {
                target: { files: [photo] },
            });
            await waitFor(() => expect(mocks.cover).toHaveBeenCalledTimes(1));
            expect(mocks.cover.mock.calls[0]?.[3]).toBe(COVER_WEBP);
            expect(drawImage).toHaveBeenCalledWith(
                expect.any(Image),
                1024,
                0,
                6144,
                6144,
                0,
                0,
                768,
                768,
            );
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('explains a size refusal without offering to retry the same image', async () => {
        decodedCover(4096, 4096);
        mocks.cover.mockRejectedValue({ isAxiosError: true, response: { status: 413, data: {} } });
        try {
            await openPage();
            selectCover();
            expect(await screen.findByText(/server rejected the size/i)).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
            expect(mocks.cover).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('retries the encoded centered square bytes after a lost response', async () => {
        const { drawImage, encode } = decodedCover(2400, 1200);
        mocks.cover.mockRejectedValue(new Error('offline'));
        try {
            await openPage();
            selectCover();
            const retry = await screen.findByRole('button', { name: 'Try again' });
            expect(mocks.cover.mock.calls[0]?.[3]).toBe(COVER_WEBP);
            expect(drawImage).toHaveBeenCalledWith(
                expect.any(Image),
                600,
                0,
                1200,
                1200,
                0,
                0,
                768,
                768,
            );
            fireEvent.click(retry);
            await waitFor(() => expect(mocks.cover).toHaveBeenCalledTimes(2));
            expect(mocks.cover.mock.calls[1]?.[3]).toBe(COVER_WEBP);
            expect(encode).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it.each(['decode', 'encode'])(
        'keeps the old cover when a valid-looking file fails to %s',
        async (failure) => {
            const { encode } = decodedCover(20, 16);
            if (failure === 'decode')
                vi.spyOn(Image.prototype, 'decode').mockRejectedValue(new Error());
            else encode.mockImplementation((done) => done(null));
            try {
                mocks.server.seed({ ...serverCourse(), coverUrl: '/old.png' });
                await openPage();
                selectCover('Replace cover');
                expect(await screen.findByText(/valid PNG, JPEG or WebP/i)).toBeInTheDocument();
                expect(screen.getByRole('button', { name: 'Replace cover' })).toBeEnabled();
                expect(mocks.cover).not.toHaveBeenCalled();
            } finally {
                vi.unstubAllGlobals();
            }
        },
    );

    it('uploads, replaces and removes the cover against the latest saved revision', async () => {
        const { drawImage } = decodedCover(9, 13);
        let changes = 0;
        mocks.cover.mockImplementation(async (type, id, revision, body) => {
            const current = serverCourse({ type, id });
            expect(current.revision).toBe(revision);
            expect(body === null || body === COVER_WEBP).toBe(true);
            const updated = {
                ...current,
                coverUrl: body === null ? undefined : `/covers/${changes + 1}`,
                revision: `cover-${++changes}`,
            };
            mocks.server.seed(updated);
            return { ...(await api().getCourse(type, id)), data: updated };
        });
        try {
            await openPage();
            toggleAdvanced();
            const text = screen.getByRole('textbox', { name: 'Reference 1' });
            fireEvent.change(text, { target: { value: 'Club archive' } });
            fireEvent.blur(text);
            for (const [index, name] of ['Upload cover', 'Replace cover'].entries()) {
                selectCover(name);
                await waitFor(() =>
                    expect(
                        document.querySelector(`img[src="/covers/${index + 1}"]`),
                    ).toBeInTheDocument(),
                );
                expect(serverCourse().about).toContainEqual({
                    key: 'references',
                    references: [{ label: 'Club archive' }],
                });
            }
            expect(drawImage).toHaveBeenCalledWith(expect.any(Image), 0, 2, 9, 9, 0, 0, 9, 9);
            fireEvent.click(screen.getByRole('button', { name: 'Remove cover' }));
            await screen.findByRole('button', { name: 'Upload cover' });
            expect(serverCourse().coverUrl).toBeUndefined();
            expect(mocks.cover.mock.calls.map((call) => call[2]).slice(1)).toEqual([
                'cover-1',
                'cover-2',
            ]);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('hides cover and About controls from admins editing a course they do not own', async () => {
        mocks.user = admin;
        await openPage();
        expect(screen.queryByRole('button', { name: 'Upload cover' })).not.toBeInTheDocument();
        expect(screen.queryByTestId('manager-course-about')).toBeNull();
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('shows the read-only message when a subscriber opens Manage while member courses are closed', async () => {
        vi.stubEnv('NEXT_PUBLIC_MEMBER_COURSES', 'admins');
        renderWithIntl(<CourseManagePage courseRef={REF} />);
        expect(await screen.findByTestId('course-open-failed')).toHaveTextContent(
            'You may read this course but not change it.',
        );
        expect(screen.queryByRole('button', { name: 'Add chapters' })).toBeNull();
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

    it('opens the chosen task part in one click after saving the current part', async () => {
        mocks.query = 'task=polgar';
        for (const id of ['member.first-part', 'member.last-part'])
            mocks.server.seed({ ...polgar(), id });
        mocks.tasks = [
            {
                ...polgarTask,
                material: ['member.first-part', REF.id, 'member.last-part'].map((courseId) => ({
                    kind: 'COURSE',
                    courseType: 'MEMBER',
                    courseId,
                })),
            },
        ];
        await openPage();
        const switcher = within(screen.getByRole('navigation', { name: 'Part 2 of 3' }));
        expect(switcher.getByRole('link', { name: 'Part 1' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/member.first-part/manage?task=polgar',
        );
        expect(switcher.getByText('The task uses the cover and About from Part 1.')).toBeVisible();
        expect(switcher.getByRole('link', { name: 'View Contents for this part' })).toHaveAttribute(
            'href',
            '/study/course/MEMBER/' + REF.id + '?view=contents',
        );
        const last = switcher.getByRole('link', { name: 'Part 3' });
        const field = screen.getByRole('textbox', { name: 'Course name' });
        fireEvent.change(field, { target: { value: '' } });
        fireEvent.blur(field);
        fireEvent.click(last);
        await waitFor(() =>
            expect(screen.getByTestId('course-notice')).toHaveTextContent(
                /Enter a name of 1 to 100 characters/,
            ),
        );
        expect(mocks.push).not.toHaveBeenCalled();

        fireEvent.change(field, { target: { value: 'Revised middle part' } });
        fireEvent.blur(field);
        fireEvent.click(last);
        await waitFor(() =>
            expect(mocks.push).toHaveBeenCalledWith(
                '/study/course/MEMBER/member.last-part/manage?task=polgar',
            ),
        );
        expect(serverCourse().name).toBe('Revised middle part');
    });

    it('ignores another task when it does not contain the open course', async () => {
        mocks.query = 'task=polgar';
        mocks.tasks = [polgarTask];
        await openPage();
        expect(screen.queryByRole('navigation', { name: /Part/ })).toBeNull();
    });

    it('offers links only to parts the member can edit', async () => {
        mocks.server.seed({
            ...polgar(),
            id: 'member.unowned',
            owner: 'another-user',
            status: CourseStatus.Published,
        });
        mocks.server.seed({ ...polgar(), id: 'member.own-part' });
        mocks.query = 'task=polgar';
        mocks.tasks = [
            {
                ...polgarTask,
                material: [REF.id, 'member.unowned', 'member.own-part'].map((courseId) => ({
                    kind: 'COURSE',
                    courseType: 'MEMBER',
                    courseId,
                })),
            },
        ];
        await openPage();
        expect(await screen.findByRole('link', { name: 'Part 3' })).toBeVisible();
        expect(screen.queryByRole('link', { name: 'Part 2' })).toBeNull();
    });

    it('saves two chapter milestones and reloads their descriptions and student tasks', async () => {
        await openPage();
        toggleAdvanced();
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
        fireEvent.click(await screen.findByRole('tab', { name: 'Milestones' }));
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

    it('opens the active milestone control from Settings and keeps instructions when switched off', async () => {
        await openPage();
        toggleAdvanced();
        fireEvent.click(screen.getByRole('button', { name: 'Milestones: Off' }));
        expect(screen.getByRole('tab', { name: 'Milestones', selected: true })).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'Each section' }));
        expect(screen.getByText('2 milestones')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Milestones: Each section' })).toBeVisible();
        const tasks = screen.getByRole('textbox', { name: 'Student tasks' });
        expect(tasks).toHaveAttribute('maxlength', '2000');
        fireEvent.change(tasks, { target: { value: 'Sketch the final position.' } });
        fireEvent.blur(tasks);
        fireEvent.click(screen.getByRole('button', { name: 'Off' }));
        expect(screen.queryByRole('combobox', { name: 'Edit milestone' })).toBeNull();
        await done();
        cleanup();
        await openPage();
        fireEvent.click(await screen.findByRole('tab', { name: 'Milestones' }));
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

    it('edits the mode of a move-less chapter individually and in a mixed selection', async () => {
        mocks.server.seed({
            ...polgar(),
            chapters: [
                {
                    name: 'Chapters',
                    modules: [
                        module('s1', [
                            item('p1', 'Problem 1'),
                            '[StudyMode "lesson"]\n' + item('p2', 'Introduction', '{Welcome.} *'),
                        ]),
                    ],
                },
            ],
        });
        await openPage();
        const row = rowOf('Introduction');
        fireEvent.click(row);
        const rowMode = within(row).getByRole('combobox', { name: 'Mode' });
        const selectedMode = within(screen.getByTestId('selected-item')).getByRole('combobox', {
            name: 'Mode',
        });
        for (const select of [rowMode, selectedMode]) {
            expect(select).toHaveTextContent('Lesson');
            expect(select).not.toHaveAttribute('aria-disabled', 'true');
        }
        fireEvent.mouseDown(rowMode);
        const choices = within(screen.getByRole('listbox')).getAllByRole('option');
        expect(choices.map((choice) => choice.textContent)).toEqual([
            'Course default',
            'Read',
            'Solve',
            'Memorize',
            'Lesson',
            'Book',
        ]);
        fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Read' }));
        expect(selectedMode).toHaveTextContent('Read');
        await done();
        expect(storedItem('Introduction').settings.mode).toBe('read');
        cleanup();
        mocks.push.mockClear();
        await openPage();
        fireEvent.click(within(rowOf('Introduction')).getByRole('checkbox'));
        const setMode = screen.getByRole('combobox', { name: 'Set mode' });
        expect(setMode).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(within(rowOf('Problem 1')).getByRole('checkbox'));
        choose(setMode, 'Book');
        await done();
        expect(storedItem('Introduction').settings.mode).toBe('book');
        expect(storedItem('Problem 1').settings.mode).toBe('book');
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

    it('imports pasted PGN and identifies the skipped game', async () => {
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

    const textPageLabel = 'Chapters without moves are text pages';

    it.each([true, false])('stores the text-page choice (%s) for pasted PGN', async (checked) => {
        await openPage();
        toggleAdvanced();
        fireEvent.click(screen.getByRole('button', { name: 'Add chapters' }));
        const dialog = within(screen.getByRole('dialog'));
        const pasted = [
            '[ChapterName "Introduction"]\n[ChapterMode "gamebook"]\n\n{ Intro. } *',
            '[StudyTitle "Notes"]\n[StudyMode "solve"]\n\n{ Notes. } *',
            '[StudyTitle "Preface"]\n\n{ Preface. } *',
            '[ChapterName "Example"]\n[ChapterMode "gamebook"]\n\n1. e4 *',
            '[StudyTitle "Exercise"]\n[SetUp "1"]\n[FEN "7k/6pp/8/8/8/8/6PP/4R1K1 w - - 0 1"]\n\n*',
        ].join('\n\n');
        fireEvent.change(dialog.getByRole('textbox', { name: 'PGN' }), {
            target: { value: pasted },
        });
        const checkbox = dialog.getByRole('checkbox', { name: textPageLabel });
        expect(checkbox).toBeChecked();
        expect(checkbox).toHaveAccessibleDescription(/3 chapters have no moves/);
        choose(dialog.getByRole('combobox', { name: 'Mode' }), 'Read');
        if (!checked) fireEvent.click(checkbox);
        fireEvent.click(dialog.getByRole('button', { name: 'Add 5 chapters' }));
        await done();
        expect(storedItem('Introduction').settings.mode).toBe(checked ? 'book' : 'lesson');
        expect(storedItem('Notes').settings.mode).toBe(checked ? 'book' : 'solve');
        expect(storedItem('Preface').settings.mode).toBe(checked ? 'book' : 'read');
        expect(storedItem('Example').settings.mode).toBe('lesson');
        expect(storedItem('Exercise').settings.mode).toBe('read');
    });

    it('uses the mode select alone for a new empty board or position', async () => {
        await openPage();
        toggleAdvanced();
        const dialog = await upload('pages.pgn', study);
        expect(dialog.getByRole('checkbox', { name: textPageLabel })).toBeChecked();
        fireEvent.click(dialog.getByRole('tab', { name: 'Position (FEN)' }));
        fireEvent.change(dialog.getByRole('textbox', { name: 'FEN' }), {
            target: { value: '7k/6pp/8/8/8/8/6PP/4R1K1 w - - 0 1' },
        });
        expect(dialog.queryByRole('checkbox', { name: textPageLabel })).toBeNull();
        fireEvent.click(dialog.getByRole('tab', { name: 'Empty board' }));
        expect(dialog.queryByRole('checkbox', { name: textPageLabel })).toBeNull();
        choose(dialog.getByRole('combobox', { name: 'Mode' }), 'Lesson');
        fireEvent.click(dialog.getByRole('button', { name: 'Add 1 chapter' }));
        await done();
        expect(stored().sections.at(-1)?.items.at(-1)?.settings.mode).toBe('lesson');
    });

    it('adds the preface, a commented heading and a trailing empty section from a file', async () => {
        await openPage();
        toggleAdvanced();
        const dialog = await upload('example.pgn', study);
        expect(dialog.getByRole('checkbox', { name: splitLabel })).toBeChecked();
        expect(dialog.getByRole('checkbox', { name: textPageLabel })).toHaveAccessibleDescription(
            /1 chapter has no moves/,
        );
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
        expect(added[1].items[0].settings.mode).toBe('book');
    });

    it('keeps all games together when grouping is unchecked', async () => {
        await openPage();
        toggleAdvanced();
        const dialog = await upload('fallback.PGN', study.replace('[StudyName "My study"]', ''));
        fireEvent.click(dialog.getByRole('checkbox', { name: splitLabel }));
        expect(dialog.getByRole('checkbox', { name: textPageLabel })).toHaveAccessibleDescription(
            /2 chapters have no moves/,
        );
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
        toggleAdvanced();
        const dialog = await upload('games.pgn', '1. e4 *');
        expect(dialog.queryByRole('checkbox', { name: splitLabel })).toBeNull();
        expect(dialog.queryByRole('checkbox', { name: textPageLabel })).toBeNull();
        fireEvent.change(dialog.getByTestId('add-file'), {
            target: { files: [new File(['[ChapterName "Only heading"]\n\n*'], 'other.pgn')] },
        });
        expect(await dialog.findByRole('checkbox', { name: splitLabel })).toBeChecked();
        expect(dialog.queryByRole('checkbox', { name: textPageLabel })).toBeNull();
        fireEvent.click(dialog.getByRole('button', { name: 'Add 1 section' }));
        await done();
        expect(stored().sections.at(-1)).toMatchObject({ name: 'Only heading', items: [] });
    });

    it('previews a grouped upload before confirming the parts and saves the sections in order', async () => {
        await openPage();
        toggleAdvanced();
        const content = [1, 2, 3, 4]
            .map(
                (i) =>
                    `[ChapterName "Heading ${i}"]\n[ChapterMode "gamebook"]\n\n{ Intro. } *\n\n[ChapterName "Game ${i}"]\n\n1. e4 { ${'x'.repeat(i * 90_000)} } *`,
            )
            .join('\n\n');
        const writes = mocks.server.writes;
        const dialog = await upload('large.pgn', content);
        const preview = await dialog.findByTestId('add-import-preview');
        expect(preview).toHaveTextContent(
            'The import will split them into the following courses in order.',
        );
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
                .map(({ name, items }) => {
                    expect(items.map((item) => item.settings.mode)).toEqual(['book', 'inherit']);
                    return [name, ...items.map((item) => item.title)];
                }),
        }));
        expect(sections.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            {
                name: 'Polgar mates',
                headings: [
                    ['Heading 1', 'Heading 1', 'Game 1'],
                    ['Heading 2', 'Heading 2', 'Game 2'],
                ],
            },
            { name: 'Polgar mates (2)', headings: [['Heading 3', 'Heading 3', 'Game 3']] },
            { name: 'Polgar mates (3)', headings: [['Heading 4', 'Heading 4', 'Game 4']] },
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
        toggleAdvanced();
        expect(dialog.getByText(/19 courses.*2 new courses.*limit is 20/)).toBeVisible();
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
        toggleAdvanced();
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
            expect(message).toHaveTextContent(/import stopped at "Polgar mates \(3\)"/i);
            const failureDetails = message.textContent;
            toggleAdvanced();
            expect(dialog.getByRole('alert').textContent).toBe(failureDetails);
            const rows = within(dialog.getByRole('alert')).getAllByRole('listitem');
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
        toggleAdvanced();
        const field = screen.getByRole('combobox', { name: 'Chapters open in' });
        expect(field).toHaveTextContent('Automatic');
        expect(screen.getByText(/Read for games.*Solve for positions/)).toBeTruthy();
        choose(field, 'Book');
        expect(field).toHaveTextContent('Book');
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
            const group = { name: 'Modes students can choose' };
            const modes = () => screen.getByRole('group', group);
            const reopenWithModes = async () => {
                cleanup();
                await openPage(ref);
                await screen.findByRole('group', group);
            };
            const checkbox = (name: string) => within(modes()).getByRole('checkbox', { name });
            const modeSwitch = () =>
                screen.getByRole('switch', { name: 'Students can switch modes' });
            const exportSwitch = () =>
                screen.getByRole('switch', { name: 'Students may export and copy the PGN' });
            await openPage(ref);
            toggleAdvanced();
            expect(modeSwitch()).toBeChecked();
            expect(checkbox('Read')).toBeChecked();
            expect(checkbox('Solve')).toBeChecked();
            expect(checkbox('Book')).not.toBeChecked();
            expect(exportSwitch()).not.toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch from the chapter mode to Read or practice.',
            );
            expect(exportSwitch()).toHaveAccessibleDescription(
                'The Reader hides PGN export and copy tools from students.',
            );

            fireEvent.click(checkbox('Book'));
            await done();
            expect(serverCourse(ref).offeredModes).toEqual(['read', 'solve', 'book']);

            await reopenWithModes();
            expect(checkbox('Book')).toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch from the chapter mode to any checked mode. Book reveals practice solutions and lets students mark a task chapter Done without trying it.',
            );
            fireEvent.click(checkbox('Book'));
            fireEvent.click(checkbox('Read'));
            fireEvent.click(exportSwitch());
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref)).toMatchObject({ offeredModes: ['solve'], allowExport: true });

            await reopenWithModes();
            expect(checkbox('Read')).not.toBeChecked();
            expect(checkbox('Solve')).toBeChecked();
            expect(exportSwitch()).toBeChecked();
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch to Solve from a Read or Book chapter.',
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

            await reopenWithModes();
            expect(modes()).toHaveAccessibleDescription('Every chapter stays in its own mode.');
            expect(modeSwitch()).not.toBeChecked();
            expect(within(modes()).queryAllByRole('checkbox')).toHaveLength(0);
            fireEvent.click(modeSwitch());
            expect(checkbox('Read')).toBeChecked();
            expect(checkbox('Solve')).toBeChecked();
            fireEvent.click(checkbox('Solve'));
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch to Read from a practice or Book chapter.',
            );
            fireEvent.click(checkbox('Solve'));
            expect(modes()).toHaveAccessibleDescription(
                'Students can switch from the chapter mode to Read or practice.',
            );
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref)).not.toHaveProperty('offeredModes');

            await reopenWithModes();
            fireEvent.click(modeSwitch());
            mocks.push.mockClear();
            await done();
            expect(serverCourse(ref).offeredModes).toEqual([]);
        },
    );

    it('shows the course modes on the selected chapter and saves a change to that chapter only', async () => {
        await openPage();
        toggleAdvanced();
        const course = () =>
            within(screen.getByRole('group', { name: 'Modes students can choose' }));
        const chapter = () =>
            within(
                screen.getByRole('group', { name: 'Modes students can choose in this chapter' }),
            );
        const book = () => chapter().getByRole('checkbox', { name: 'Book' });
        expect(book()).not.toBeChecked();
        fireEvent.click(course().getByRole('checkbox', { name: 'Book' }));
        expect(book()).toBeChecked();
        fireEvent.click(book());
        expect(book()).not.toBeChecked();
        expect(course().getByRole('checkbox', { name: 'Book' })).toBeChecked();

        fireEvent.click(rowOf('Problem 2'));
        expect(book()).toBeChecked();
        expect(chapter().getByText('Course default')).toBeVisible();
        // The course's switch leaves out the modes the server does not accept yet.
        expect(course().getAllByRole('checkbox')).toHaveLength(3);
        expect(chapter().getAllByRole('checkbox')).toHaveLength(5);
        expect(
            within(screen.getByTestId('selected-item')).getByRole('combobox', { name: 'Mode' }),
        ).toHaveTextContent('Course default (Read)');
        await done();
        expect(serverCourse().offeredModes).toEqual(['read', 'solve', 'book']);
        expect(storedItem('Problem 1').settings.offeredModes).toEqual(['solve']);
        expect(storedItem('Problem 2').settings.offeredModes).toBeUndefined();
    });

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
        expect(preview).toHaveTextContent(/The import will skip.*Long comment.*451 KB/);
        expect(preview).toHaveTextContent(/shorten its comments or split the chapter/i);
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
        expect(screen.getByTestId('course-notice').textContent).toMatch(
            /Cannot save while the server is unreachable/i,
        );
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

        it('names the competing About field and lets its author choose the saved version', async () => {
            await openPage();
            const remote = serverCourse();
            remote.about = [{ key: 'introduction', text: 'Their introduction' }];
            expect(mocks.server.put(member, remote).status).toBe(200);
            const intro = screen.getByRole('textbox', { name: 'What will the reader study?' });
            fireEvent.change(intro, { target: { value: 'My introduction' } });
            fireEvent.blur(intro);
            fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            const notice = await screen.findByTestId('course-notice');
            expect(notice).toHaveTextContent(
                'For About this course, keeping your version would replace their edits to Introduction.',
            );
            fireEvent.click(within(notice).getByRole('button', { name: 'Take their version' }));
            await waitFor(() => expect(intro).toHaveValue('Their introduction'));
            expect(serverCourse().about).toContainEqual({
                key: 'introduction',
                text: 'Their introduction',
            });
        });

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
        // The Reader needs a saved course.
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
        // An unrelated save picks up another editor's changes while the title field has a draft.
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
            expect(screen.getByTestId('course-notice').textContent).toMatch(
                /Enter a name of 1 to 100 characters/,
            ),
        );
        expect(mocks.push).not.toHaveBeenCalled();
        expect(
            within(rowOf('Problem 2')).getByRole('combobox', { name: 'Mode' }),
        ).toHaveTextContent('Solve');

        fireEvent.change(field, { target: { value: 'Polgar mates' } });
        fireEvent.blur(field);
        fireEvent.click(screen.getByRole('link', { name: 'Preview' }));
        await waitFor(() =>
            expect(mocks.push).toHaveBeenCalledWith(
                '/study/course/MEMBER/member.polgar-0001?view=read',
            ),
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
            '/study/course/MEMBER/member.polgar-0001?view=read',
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
        'explains why %s exceeds the size limit',
        async (action) => {
            mocks.server.seed({ ...polgar(), description: 'x'.repeat(410000) });
            await openPage();
            toggleAdvanced();
            if (action === 'Add section') {
                fireEvent.click(screen.getByRole('button', { name: action }));
                const dialog = within(screen.getByRole('dialog'));
                const name = dialog.getByRole('textbox', { name: 'Section name' });
                fireEvent.change(name, { target: { value: 'E' } });
                fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
                expect(dialog.getByRole('alert')).toHaveTextContent(
                    /shorten chapters or move them to another course/i,
                );
                expect(name).toHaveValue('E');
            } else {
                choose(screen.getByRole('combobox', { name: action }), 'Memorize');
                const refusal = screen.getByTestId('course-notice').textContent;
                toggleAdvanced();
                expect(screen.getByTestId('course-notice').textContent).toBe(refusal);
            }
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
        expect(await dialog.findByRole('alert')).toHaveTextContent(
            /Wait for the current save to finish/i,
        );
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
