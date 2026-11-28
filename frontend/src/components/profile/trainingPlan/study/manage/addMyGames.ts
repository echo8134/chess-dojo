import { ApplyResult, CourseEditor, EditError, ItemSettings, SectionId } from '../courseEditor';
import { addImportSections, SectionSizeError } from './addImportSections';
import { MyGamesImport } from './myGames';

/** Where the loose games go: a section the author chose, or a new one by this name. */
export type LooseTarget = { section: SectionId } | { newSection: string };

/**
 * Adds games read from My Games: the loose ones to the target, each folder as a new section
 * after the existing ones. All of it is added or nothing is.
 */
export function addMyGames(
    editor: CourseEditor,
    { loose, sections }: Pick<MyGamesImport, 'loose' | 'sections'>,
    target: LooseTarget,
    defaults: ItemSettings,
    untitled: string,
): Extract<ApplyResult, { ok: true }> | { ok: false; error: EditError | SectionSizeError } {
    if ('newSection' in target) {
        const all = loose.length
            ? [{ name: target.newSection, games: loose }, ...sections]
            : sections;
        return addImportSections(editor, all, defaults, untitled);
    }
    const added: ApplyResult = loose.length
        ? editor.apply({ type: 'addItems', to: target, games: loose, defaults, untitled })
        : { ok: true, created: { items: [] } };
    if (!added.ok) return added;
    // Added after the loose games, so a size refusal ranks them among the largest chapters too.
    const folders = addImportSections(editor, sections, defaults, untitled);
    if (!folders.ok) {
        if (added.created.items.length) {
            editor.apply({ type: 'deleteItems', items: added.created.items });
        }
        return folders;
    }
    return { ok: true, created: { items: [...added.created.items, ...folders.created.items] } };
}
