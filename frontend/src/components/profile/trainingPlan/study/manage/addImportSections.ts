import {
    ApplyResult,
    CourseEditor,
    EditError,
    ItemSettings,
    NewGame,
    SectionId,
} from '../courseEditor';

interface ImportSection {
    name: string;
    games: NewGame[];
}

export interface SectionSizeError {
    kind: 'sectionSize';
    limit: number;
    largest: string[];
}

export function addImportSections(
    editor: CourseEditor,
    sections: ImportSection[],
    defaults: ItemSettings,
    untitled: string,
): Extract<ApplyResult, { ok: true }> | { ok: false; error: EditError | SectionSizeError } {
    const games = sections.flatMap((section) =>
        section.games.map((game, i) => ({ ...game, title: game.title || `${untitled} ${i + 1}` })),
    );
    const created: SectionId[] = [];
    const rollback = (error: EditError | SectionSizeError) => {
        for (const section of created) editor.apply({ type: 'deleteSection', section });
        return { ok: false as const, error };
    };
    for (const { name } of sections) {
        const result = editor.apply({ type: 'addSection', name });
        if (!result.ok) {
            if (result.error.kind !== 'tooLarge') return rollback(result.error);
            // The size guard has seen only section names at this point.
            const largest = games
                .map((game) => ({ title: game.title, bytes: new Blob([game.pgn]).size }))
                .sort((a, b) => b.bytes - a.bytes)
                .slice(0, 3)
                .map((game) => game.title);
            return rollback({ kind: 'sectionSize', limit: result.error.limit, largest });
        }
        if (!result.created.section) throw new Error('addSection returned no section ID');
        created.push(result.created.section);
    }
    if (!games.length) return { ok: true, created: { items: [] } };

    // One add lets the editor size the entire file and rank its largest chapters.
    const result = editor.apply({
        type: 'addItems',
        to: { section: created[0] },
        games,
        defaults,
        untitled,
    });
    if (!result.ok) return rollback(result.error);
    let offset = sections[0].games.length;
    for (let i = 1; i < sections.length; i++) {
        const items = result.created.items.slice(offset, offset + sections[i].games.length);
        if (!items.length) continue;
        const moved = editor.apply({ type: 'moveItems', items, to: { section: created[i] } });
        if (!moved.ok) return rollback(moved.error);
        offset += items.length;
    }
    return result;
}
