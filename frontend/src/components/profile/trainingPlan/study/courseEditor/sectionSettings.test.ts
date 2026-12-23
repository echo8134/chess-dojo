import { Course, CourseModule, CourseModuleType, CourseType } from '@/database/course';
import { Chess } from '@jackstenglein/chess';
import { describe, expect, it } from 'vitest';
import {
    adopt,
    AdoptedCourse,
    applyOp,
    LoggedOp,
    PendingOp,
    readCourse,
    rebase,
    sealOp,
    storedBytes,
} from './courseDoc';
import { escapeText, readPgnImport, readTags, writeTags } from './itemPgn';
import {
    EditOp,
    ItemId,
    SECTION_DESCRIPTION_LIMIT,
    SectionId,
    SectionSettings,
    SectionView,
} from './model';

const TAG = 'StudySectionSettings';
const PUZZLE = '[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]\n[SetUp "1"]\n\n1. Rd8# { mate } *';
const TEXT = 'Say "hi" [%csl] {50%}  twice \\ then\n\n  new line — ♘ é';

const sid = (value: string) => value as SectionId;
const iid = (value: string) => value as ItemId;

function pgnModule(id: string, pgns: string[]): CourseModule {
    return {
        id,
        name: '',
        type: CourseModuleType.PgnViewer,
        description: '',
        postscript: '',
        coach: '',
        videoUrls: [],
        pgns,
        positions: [],
        boardOrientation: 'white',
    };
}

/** Sections a, b and c with items a/0, a/1, b/0, b/1 and c/0. */
function raw(fields: Partial<Course> = {}): Course {
    return {
        type: CourseType.Study,
        id: 'x',
        owner: 'owner',
        ownerDisplayName: '',
        stripeId: '',
        name: 'Course',
        description: 'Course',
        color: 'None',
        cohorts: [],
        cohortRange: '',
        includedWithSubscription: true,
        availableForFreeUsers: false,
        chapters: [
            { name: 'A', modules: [pgnModule('a', ['1. e4 { king } *', '1. d4 *'])] },
            { name: 'B', modules: [pgnModule('b', ['1. c4 *', PUZZLE])] },
            { name: 'C', modules: [pgnModule('c', ['1. Nf3 *'])] },
        ],
        ...fields,
    };
}

let minted = 0;
const mint = {
    itemId: () => iid(`item${String(++minted).padStart(6, '0')}`),
    moduleId: () => `module-${++minted}`,
};

function run(course: AdoptedCourse, ...ops: EditOp[]) {
    const effects: PendingOp[] = [];
    for (const op of ops) {
        const result = applyOp(course, sealOp(op, mint, course));
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        effects.push(...result.effects);
        course = result.course;
    }
    return { course, effects };
}

const edit = (course: AdoptedCourse, ...ops: EditOp[]) => run(course, ...ops).course;

function set(section: string, settings: Partial<SectionSettings>): EditOp {
    return { type: 'setSectionSettings', section: sid(section), settings };
}

function view(course: Course, section: string): SectionView {
    const found = readCourse(course).sections.find((s) => s.id === section);
    if (!found) throw new Error(`no section ${section}`);
    return found;
}

function settings(course: Course, section: string): SectionSettings {
    const { description, defaultMode, offeredModes } = view(course, section);
    return { description, defaultMode, offeredModes };
}

const modes = (course: Course) =>
    readCourse(course).sections.map((s) => s.items.map((i) => i.plan.mode));

const pgns = (course: Course) =>
    (course.chapters ?? []).flatMap((c) => c.modules.flatMap((m) => m.pgns ?? []));

/** The StudyKey of each game that carries the settings tag. */
const carriers = (course: Course) =>
    pgns(course).flatMap((pgn) => {
        const tags = readTags(pgn);
        return tags.has(TAG) ? [tags.get('StudyKey')] : [];
    });

const full: SectionSettings = {
    description: TEXT,
    defaultMode: 'solve',
    offeredModes: ['read', 'memorize', 'lesson', 'book'],
};

describe('section settings storage', () => {
    it('round-trips every setting through one tag that the chess library keeps', () => {
        const course = edit(adopt(raw()), set('b', full), set('c', { offeredModes: [] }));

        expect(settings(course, 'b')).toEqual(full);
        expect(settings(course, 'c')).toEqual({ offeredModes: [] });
        expect(settings(course, 'a')).toEqual({});
        expect(carriers(course)).toEqual(['a/0']);

        const rendered = new Chess({ pgn: pgns(course)[0] }).renderPgn();
        expect(readTags(rendered).get(TAG)).toBe(readTags(pgns(course)[0]).get(TAG));
        expect(rendered).toContain('king');
        // The server returns the same JSON without fields it does not know.
        expect(settings(adopt(JSON.parse(JSON.stringify(course)) as Course), 'b')).toEqual(full);
    });

    it('keeps the fields independent and removes the tag with the last setting', () => {
        const before = adopt(raw());
        const course = edit(before, set('a', full));
        const cleared = edit(course, set('a', { defaultMode: undefined }));
        expect(settings(cleared, 'a')).toEqual({ ...full, defaultMode: undefined });
        const own = edit(cleared, set('a', { offeredModes: [] }));
        expect(settings(own, 'a')).toEqual({ description: TEXT, offeredModes: [] });
        const empty = edit(own, set('a', { description: '  ', offeredModes: undefined }));
        expect(empty).toEqual(before);
    });

    it('writes nothing on opening and hides the tag from every item', () => {
        const course = edit(adopt(raw()), set('b', full));
        expect(adopt(course)).toEqual(course);
        expect(pgns(adopt(raw())).join()).not.toContain(TAG);
        for (const section of readCourse(course).sections)
            for (const item of section.items) expect(item.pgn).not.toContain(TAG);
        expect(storedBytes(course)).toBeGreaterThan(storedBytes(adopt(raw())));
    });

    it('leaves milestones, item tags, item keys and movetext alone', () => {
        const milestone = { description: 'Practice', tasks: 'Annotate' };
        const before = edit(
            adopt(raw()),
            { type: 'setSectionMilestone', section: sid('a'), milestone },
            { type: 'setItemMilestone', item: iid('a/0'), milestone },
            { type: 'renameItem', item: iid('a/0'), title: 'First' },
        );
        const after = edit(before, set('a', full));
        const facts = (course: Course) =>
            readCourse(course).sections.map((s) => [
                s.milestone,
                s.items.map(({ id, key, title, settings, milestone, pgn }) => {
                    return { id, key, title, settings, milestone, pgn };
                }),
            ]);
        expect(facts(after)).toEqual(facts(before));
    });

    it('refuses long text, a missing section and a course without games', () => {
        const course = adopt(raw());
        const refuse = (target: AdoptedCourse, op: EditOp) => {
            const result = applyOp(target, op as LoggedOp);
            return result.ok ? undefined : result.error.kind;
        };
        const long = 'x'.repeat(SECTION_DESCRIPTION_LIMIT + 1);
        expect(refuse(course, set('a', { description: long }))).toBe('invalid');
        expect(refuse(course, set('gone', { defaultMode: 'read' }))).toBe('missingSection');
        const bare = adopt(raw({ chapters: [{ name: 'A', modules: [pgnModule('a', [])] }] }));
        expect(refuse(bare, set('a', { defaultMode: 'read' }))).toBe('invalid');
    });
});

describe('section settings precedence', () => {
    it('resolves the item, then the section, then the course, then the position', () => {
        const start = adopt(raw());
        expect(modes(start)).toEqual([['read', 'read'], ['read', 'solve'], ['read']]);

        const course = edit(
            start,
            { type: 'setCourseSettings', settings: { defaultMode: 'memorize' } },
            set('b', { defaultMode: 'lesson' }),
            { type: 'setItemSettings', items: [iid('b/1')], settings: { mode: 'book' } },
        );
        expect(modes(course)).toEqual([['memorize', 'memorize'], ['lesson', 'book'], ['memorize']]);
        // The section default is not copied to its items.
        expect(view(course, 'b').items.map((i) => i.settings.mode)).toEqual(['inherit', 'book']);

        const reset = edit(course, set('b', { defaultMode: undefined }));
        expect(modes(reset)[1]).toEqual(['memorize', 'book']);
    });

    it('applies the default of the section an item moves to', () => {
        const course = edit(adopt(raw()), set('b', { defaultMode: 'lesson' }), {
            type: 'moveItems',
            items: [iid('a/1')],
            to: { section: sid('b') },
        });
        expect(modes(course)).toEqual([['read'], ['lesson', 'lesson', 'lesson'], ['read']]);
    });
});

describe('section settings survive other edits', () => {
    const start = edit(adopt(raw()), set('a', full), set('c', { defaultMode: 'book' }));
    const kept = (course: Course) => {
        expect(settings(course, 'a')).toEqual(full);
        expect(settings(course, 'c')).toEqual({ defaultMode: 'book' });
        expect(carriers(course)).toHaveLength(1);
    };

    it('stays byte for byte through renames, reordering and new items', () => {
        const course = edit(
            start,
            { type: 'renameSection', section: sid('a'), name: 'Renamed' },
            { type: 'moveSection', section: sid('c'), before: sid('a') },
            { type: 'moveSection', section: sid('a') },
            { type: 'renameItem', item: iid('b/0'), title: 'English' },
            {
                type: 'addItems',
                to: { section: sid('c'), before: iid('c/0') },
                games: [{ pgn: '1. g3 *', settings: {} }],
                untitled: 'Game',
            },
        );
        kept(course);
        expect(readCourse(course).sections.map((s) => s.id)).toEqual(['c', 'b', 'a']);
        const tag = (c: Course) =>
            pgns(c)
                .map((pgn) => readTags(pgn).get(TAG))
                .find(Boolean);
        expect(tag(course)).toBe(tag(start));
        expect(carriers(course)).toEqual(['a/0']);
    });

    it('keeps the tag when a stale board replaces the moves', () => {
        const stale = `[${TAG} "${escapeText('{"v":1,"s":{"a":{"m":"read"}}}')}"]\n\n1. h4 *`;
        for (const item of ['a/0', 'b/0']) {
            const op: LoggedOp = { type: 'boardEdit', item: iid(item), pgn: stale };
            const result = applyOp(start, op);
            if (!result.ok) throw new Error('refused');
            kept(result.course);
            expect(pgns(result.course).join('\n')).toContain('1. h4');
        }
    });

    it('moves the tag with its game and rehomes it when the game or its section goes', () => {
        const moved = edit(start, {
            type: 'moveItems',
            items: [iid('a/0')],
            to: { section: sid('b') },
        });
        kept(moved);
        expect(carriers(moved)).toEqual(['a/0']);

        const deleted = edit(moved, { type: 'deleteItems', items: [iid('a/0')] });
        kept(deleted);
        expect(carriers(deleted)).toEqual(['a/1']);

        const gone = edit(start, { type: 'deleteSection', section: sid('a') });
        expect(carriers(gone)).toEqual(['b/0']);
        expect(settings(gone, 'c')).toEqual({ defaultMode: 'book' });
        expect(pgns(gone).join('\n')).not.toContain(escapeText('"a"'));

        const last = edit(gone, { type: 'deleteSection', section: sid('c') });
        expect(carriers(last)).toEqual([]);
    });

    it('follows the chapter when repeated module IDs make section IDs depend on order', () => {
        const chapters = [
            { name: 'First', modules: [pgnModule('dup', ['1. e4 *'])] },
            { name: 'Second', modules: [pgnModule('dup', ['1. d4 *'])] },
        ];
        const course = edit(adopt(raw({ chapters })), set('dup~2', { defaultMode: 'book' }));
        const reordered = edit(course, {
            type: 'moveSection',
            section: sid('dup~2'),
            before: sid('dup'),
        });
        const found = readCourse(reordered).sections.map((s) => [s.name, s.defaultMode]);
        expect(found).toEqual([
            ['Second', 'book'],
            ['First', undefined],
        ]);
    });

    it('drops the settings a pasted game brings along', () => {
        const pasted = pgns(start)[0];
        expect(readPgnImport(pasted).games[0].pgn).not.toContain(TAG);
        const course = edit(adopt(raw()), {
            type: 'addItems',
            to: { section: sid('b') },
            games: [{ pgn: pasted, settings: {} }],
            untitled: 'Game',
        });
        expect(carriers(course)).toEqual([]);
    });
});

describe('unexpected section settings tags', () => {
    const tagged = (value: string, extra?: string) => {
        const course = adopt(raw());
        const [first, second] = course.chapters?.[0].modules[0].pgns ?? [];
        if (course.chapters) {
            course.chapters[0].modules[0].pgns = [
                writeTags(first, { [TAG]: value }),
                extra === undefined ? second : writeTags(second, { [TAG]: extra }),
            ];
        }
        return course;
    };
    const json = (data: unknown) => escapeText(JSON.stringify(data));
    const rename: EditOp = { type: 'renameItem', item: iid('b/0'), title: 'English' };

    it('ignores unknown values and modes without failing', () => {
        const course = tagged(
            json({
                v: 1,
                s: { a: { d: 5, m: 'race', o: 'race' }, b: 'x', c: { o: 'book,read,x' } },
            }),
        );
        expect(settings(course, 'a')).toEqual({});
        expect(settings(course, 'b')).toEqual({});
        expect(settings(course, 'c')).toEqual({ offeredModes: ['read', 'book'] });
        for (const value of ['', 'x', '%7B', json([]), json({ v: 1 }), json({ s: {} })])
            expect(settings(tagged(value), 'a')).toEqual({});
    });

    it('leaves a damaged tag alone until the author sets something', () => {
        const course = tagged('damaged');
        const renamed = edit(course, rename);
        expect(readTags(pgns(renamed)[0]).get(TAG)).toBe('damaged');
        const fixed = edit(renamed, set('b', { defaultMode: 'book' }));
        expect(settings(fixed, 'b')).toEqual({ defaultMode: 'book' });
        expect(carriers(fixed)).toEqual(['a/0']);
    });

    it('keeps the settings of a newer editor and refuses to replace them', () => {
        const newer = json({ v: 2, s: { a: { z: 1 } } });
        const course = tagged(newer);
        const result = applyOp(course, set('a', { defaultMode: 'book' }) as LoggedOp);
        expect(result).toMatchObject({ ok: false, error: { kind: 'invalid' } });
        const next = edit(course, rename, { type: 'deleteItems', items: [iid('a/0')] });
        expect(carriers(next)).toEqual(['a/1']);
        expect(readTags(pgns(next)[0]).get(TAG)).toBe(newer);
    });

    it('settles on the first of two tags', () => {
        const value = (mode: string) => json({ v: 1, s: { b: { m: mode } } });
        const course = tagged(value('book'), value('lesson'));
        expect(settings(course, 'b')).toEqual({ defaultMode: 'book' });
        const next = edit(course, rename);
        expect(settings(next, 'b')).toEqual({ defaultMode: 'book' });
        expect(carriers(next)).toEqual(['a/0']);
    });
});

describe('section settings after a save conflict', () => {
    const base = edit(adopt(raw()), set('b', { description: 'Old' }));

    it('merges different fields and sections and replays without changes', () => {
        const theirs = edit(base, set('b', { defaultMode: 'solve' }), set('c', full));
        const mine = run(base, set('b', { description: 'Mine' }), set('a', { offeredModes: [] }));
        const result = rebase(base, theirs, mine.effects);
        expect(result.report).toEqual({ skipped: [], overwritten: [] });
        expect(settings(result.course, 'a')).toEqual({ offeredModes: [] });
        expect(settings(result.course, 'b')).toEqual({ description: 'Mine', defaultMode: 'solve' });
        expect(settings(result.course, 'c')).toEqual(full);
        expect(rebase(theirs, result.course, result.kept).course).toEqual(result.course);
    });

    it('names a setting both editors changed', () => {
        const theirs = edit(base, set('b', { description: 'Theirs' }));
        const mine = run(base, set('b', { description: 'Mine' }));
        expect(rebase(base, theirs, mine.effects).report.overwrittenMilestones).toEqual([
            {
                target: { kind: 'section', section: 'b' },
                title: 'B',
                field: 'sectionDescription',
            },
        ]);
    });

    it('does not mistake moved settings for a changed game or section', () => {
        // The first game stores the settings of section c, which the other editor changed.
        const theirs = edit(base, set('c', { defaultMode: 'book' }));
        const item = run(base, { type: 'deleteItems', items: [iid('a/0')] });
        const removed = rebase(base, theirs, item.effects);
        expect(removed.report.skipped).toEqual([]);
        expect(settings(removed.course, 'c')).toEqual({ defaultMode: 'book' });

        const section = run(base, { type: 'deleteSection', section: sid('a') });
        const without = rebase(base, theirs, section.effects);
        expect(without.report.skipped).toEqual([]);
        expect(settings(without.course, 'b')).toEqual({ description: 'Old' });
        expect(settings(without.course, 'c')).toEqual({ defaultMode: 'book' });
    });

    it('keeps a deleted section whose settings someone else changed', () => {
        const theirs = edit(base, set('b', { description: 'Theirs' }));
        const mine = run(base, { type: 'deleteSection', section: sid('b') });
        const { report, course } = rebase(base, theirs, mine.effects);
        expect(report.skipped).toMatchObject([{ error: { kind: 'sectionChanged', section: 'b' } }]);
        expect(settings(course, 'b')).toEqual({ description: 'Theirs' });
    });
});
