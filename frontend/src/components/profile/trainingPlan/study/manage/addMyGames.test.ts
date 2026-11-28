import { SubscriptionStatus, User } from '@/database/user';
import { describe, expect, it } from 'vitest';
import { CourseEditor, newCourse, NewGame, readCourse } from '../courseEditor';
import { createFakeCourseServer } from '../courseEditor/testing/fakeCourseServer';
import { addMyGames } from './addMyGames';

const member = {
    username: 'member',
    displayName: 'Member',
    isAdmin: false,
    subscriptionStatus: SubscriptionStatus.Subscribed,
} as User;

function game(title: string, comment = ''): NewGame {
    return { pgn: `1. e4 ${comment ? `{ ${comment} } ` : ''}e5 *`, title, settings: {} };
}

function course() {
    const server = createFakeCourseServer();
    const made = newCourse(
        { api: server.api(() => member), user: member },
        { family: 'personal', name: 'From my games' },
    );
    if (!made.ok) throw new Error(made.error);
    const added = made.editor.apply({ type: 'addSection', name: 'Mine' });
    if (!added.ok || !added.created.section) throw new Error('no section');
    const filled = made.editor.apply({
        type: 'addItems',
        to: { section: added.created.section },
        games: [game('Already here')],
        untitled: 'Chapter',
    });
    if (!filled.ok) throw new Error('not filled');
    return { server, editor: made.editor, mine: added.created.section };
}

function outline(editor: CourseEditor) {
    return editor
        .getState()
        .outline.sections.map((section) => [section.name, section.items.map((i) => i.title)]);
}

const defaults = { mode: 'inherit', side: 'auto' } as const;

describe('addMyGames', () => {
    it('adds loose games to the chosen section and a new section for each folder', () => {
        const { editor, mine } = course();
        const result = addMyGames(
            editor,
            {
                loose: [game('Anand vs Carlsen')],
                sections: [
                    { name: 'Openings', games: [game('Tal vs Botvinnik')] },
                    {
                        name: 'Sicilian',
                        games: [game('Fischer vs Spassky'), game('Kasparov vs Karpov')],
                    },
                ],
            },
            { section: mine },
            defaults,
            'Chapter',
        );
        expect(result.ok && result.created.items).toHaveLength(4);
        expect(outline(editor)).toEqual([
            ['Mine', ['Already here', 'Anand vs Carlsen']],
            ['Openings', ['Tal vs Botvinnik']],
            ['Sicilian', ['Fischer vs Spassky', 'Kasparov vs Karpov']],
        ]);
    });

    it('starts the new section for loose games before the folder sections', () => {
        const { editor } = course();
        addMyGames(
            editor,
            {
                loose: [game('Anand vs Carlsen')],
                sections: [{ name: 'Openings', games: [game('Tal vs Botvinnik')] }],
            },
            { newSection: 'Loose games' },
            defaults,
            'Chapter',
        );
        expect(outline(editor)).toEqual([
            ['Mine', ['Already here']],
            ['Loose games', ['Anand vs Carlsen']],
            ['Openings', ['Tal vs Botvinnik']],
        ]);
    });

    it('starts no section for loose games when only folders were checked', () => {
        const { editor } = course();
        addMyGames(
            editor,
            { loose: [], sections: [{ name: 'Openings', games: [game('Tal vs Botvinnik')] }] },
            { newSection: 'Unused' },
            defaults,
            'Chapter',
        );
        expect(outline(editor).map(([name]) => name)).toEqual(['Mine', 'Openings']);
    });

    it('refuses a selection that does not fit, names its largest chapters and leaves no partial import after saving', async () => {
        const { editor, mine, server } = course();
        expect(await editor.flush()).toEqual({ status: 'saved' });
        const before = outline(editor);
        const result = addMyGames(
            editor,
            {
                loose: [game('Big loose', 'x'.repeat(250_000))],
                sections: [
                    {
                        name: 'Openings',
                        games: [game('Small'), game('Big folder', 'y'.repeat(200_000))],
                    },
                ],
            },
            { section: mine },
            defaults,
            'Chapter',
        );
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.kind).toBe('tooLarge');
        if (result.error.kind !== 'tooLarge') return;
        expect(result.error.largest.map((entry) => entry.title).slice(0, 2)).toEqual([
            'Big loose',
            'Big folder',
        ]);
        expect(outline(editor)).toEqual(before);
        expect(await editor.flush()).toEqual({ status: 'saved' });
        const saved = server.stored(editor.ref.type, editor.ref.id);
        if (!saved) throw new Error('course missing');
        expect(
            readCourse(saved).sections.map((s) => [s.name, s.items.map((i) => i.title)]),
        ).toEqual(before);
    });
});
