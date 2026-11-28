import type { CourseStore } from './courseEditor';
import { createCourseStore } from './courseEditor/courseStore';

const fresh = () => createCourseStore({ channel: null, visibility: null });
let store = fresh();

/**
 * Stands in for the tab's course store in tests, as `vi.mock('./courseEditor')` installs it.
 * The real store holds a course for the tab's lifetime, so without a reset one test would read
 * the course an earlier test loaded.
 */
export const testCourseStore: CourseStore = {
    load: (api, ref) => store.load(api, ref),
    refresh: (api, ref) => store.refresh(api, ref),
    subscribe: (ref, listener, options) => store.subscribe(ref, listener, options),
};

/** Empties the store, as a page load does. */
export function resetCourseStore() {
    store = fresh();
}
