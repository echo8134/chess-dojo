import { CourseEditor, CourseRef } from '../courseEditor';

/**
 * A new course exists only in its session until its first save, so the management page cannot
 * read it from the server. New course hands the session over here before it routes to the page.
 * The session stays here for the tab's lifetime, so returning to an unsaved new course finds it.
 */
const handed = new Map<string, CourseEditor>();

const keyOf = (ref: CourseRef) => `${ref.type}/${ref.id}`;

export function handOver(editor: CourseEditor) {
    handed.set(keyOf(editor.ref), editor);
}

export function handedOver(ref: CourseRef): CourseEditor | undefined {
    return handed.get(keyOf(ref));
}
