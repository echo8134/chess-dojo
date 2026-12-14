import { CourseEditor, CourseSummary, ImportSection, ItemSettings } from '../courseEditor';
import { MyGamesImport } from './myGames';

export function previewMyGames(
    editor: CourseEditor,
    { loose, sections }: Pick<MyGamesImport, 'loose' | 'sections'>,
    target: Pick<ImportSection, 'section' | 'name'>,
    defaults: ItemSettings,
    untitled: string,
    courses?: CourseSummary[],
) {
    return editor.previewImport(
        loose.length ? [{ ...target, games: loose }, ...sections] : sections,
        defaults,
        untitled,
        courses,
    );
}
