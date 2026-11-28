/**
 * The tab's copy of each course the caller may open. It will replace study/courseCache.ts as
 * the cache the reader loads through, and a save puts the new version into it and tells the
 * open readers. Two writers exist and both end in one place: a load and a save.
 *
 * The reader keeps standing at the boundary it stands at today. `load` returns the
 * repository's `GetCourseResponse`, as `loadCourse` does, and the reader hands the course to
 * `readCourse`.
 */
import { CourseApiContextType, GetCourseResponse, readCourseRequestError } from '@/api/courseApi';
import { Course } from '@/database/course';
import { logger } from '@/logging/logger';
import { CourseRef } from './model';

type CourseReader = Pick<CourseApiContextType, 'getCourse'>;

export interface CourseStore {
    /**
     * As `loadCourse` today: the held course, or one request. A blocked course is not held.
     * An answer of 404 or 403, or a blocked one, drops the held course, see `drop`.
     */
    load(api: CourseReader, ref: CourseRef): Promise<GetCourseResponse>;

    /**
     * Fetches the course again and stores it when it is another version. The store calls it
     * itself when the tab becomes visible and its copy is five minutes old, and when another
     * tab announces a save. That is how a reader elsewhere sees a saved edit without a reload.
     * It drops the course as `load` does, and keeps it on any other failure.
     */
    refresh(api: CourseReader, ref: CourseRef): Promise<void>;

    /**
     * Calls the listener after each newer version of the course, and after the course was
     * dropped. The reader hooks then build their book from `load` again, which answers from the
     * store or reads the course again. Item keys are stable, so the open item, the done marks
     * and the working copies still match.
     */
    subscribe(ref: CourseRef, listener: () => void): () => void;
}

/** The store as the editing session sees it: it also puts what a save returned. */
export interface WritableCourseStore extends CourseStore {
    /**
     * The store's request sequence now. The session takes it when it sends a request and
     * passes it back to `put` with what the request returned.
     */
    mark(): number;

    /**
     * Stores a version, tells its listeners and announces it to other tabs, unless the store
     * holds what a later request returned. Never throws.
     */
    put(course: Course, mark: number): void;

    /**
     * Forgets the course after the server said it is gone or closed to the caller, and tells its
     * listeners, unless the store holds what a later request returned. An answer to a request
     * that went out before the drop does not bring the course back.
     */
    drop(ref: CourseRef, mark: number): void;
}

/** What one tab tells the others after a save. */
export interface CourseNotice {
    type: string;
    id: string;
    revision?: string;
}

/** A BroadcastChannel as the store uses it. It never delivers a tab's notice to itself. */
export interface CourseChannel {
    post(notice: CourseNotice): void;
    listen(listener: (notice: CourseNotice) => void): () => void;
}

export interface Visibility {
    onVisible(callback: () => void): () => void;
}

/** How old a held course may be before the tab refreshes it on becoming visible. */
const STALE_MS = 5 * 60_000;

interface Held {
    course: Course;
    fetchedAt: number;
    /** The request sequence when the request that returned `course` went out. */
    mark: number;
}

/**
 * @param options.channel The channel to other tabs. Undefined opens the browser's
 *     `dojo-course` BroadcastChannel on first use, null means none.
 * @param options.visibility Undefined follows `document.visibilityState`, null means never.
 */
export function createCourseStore(
    options: {
        channel?: CourseChannel | null;
        visibility?: Visibility | null;
        now?: () => number;
    } = {},
): WritableCourseStore {
    const now = options.now ?? Date.now;
    const held = new Map<string, Held>();
    /** The request sequence at which each course was last dropped. */
    const dropped = new Map<string, number>();
    const listeners = new Map<string, Set<{ listener: () => void }>>();
    const keyOf = (ref: CourseRef) => `${ref.type}/${ref.id}`;
    let sequence = 0;
    // The latest reader API a caller handed in. Every held course is refreshed through it,
    // whether a load, a refresh or a save first brought the course here.
    let reader: CourseReader | undefined;

    // Opened on first use, so importing the store during a server render touches no browser API.
    let channel: CourseChannel | null | undefined = options.channel;
    let wired = false;
    function wire() {
        if (wired) return;
        wired = true;
        if (channel === undefined) channel = browserChannel();
        channel?.listen(onNotice);
        const visibility =
            options.visibility === undefined ? browserVisibility() : options.visibility;
        visibility?.onVisible(onVisible);
    }

    function tell(key: string) {
        for (const subscription of listeners.get(key) ?? []) {
            try {
                subscription.listener();
            } catch (error) {
                logger.error?.('The course store caught an error', error);
            }
        }
    }

    /**
     * Holds `course` unless the store holds what a later request returned, and tells the
     * listeners when it is another version than the one held.
     */
    function accept(course: Course, mark: number, isFirstPut = false): boolean {
        const key = keyOf(course);
        const previous = held.get(key);
        if (previous && previous.mark > mark) return false;
        if ((dropped.get(key) ?? -1) > mark) return false;
        dropped.delete(key);
        held.set(key, { course, fetchedAt: now(), mark });
        if (previous ? !sameVersion(previous.course, course) : isFirstPut) tell(key);
        return true;
    }

    function drop(ref: CourseRef, mark: number) {
        const key = keyOf(ref);
        const previous = held.get(key);
        if (previous && previous.mark > mark) return;
        if ((dropped.get(key) ?? -1) > mark) return;
        dropped.set(key, mark);
        if (!previous) return;
        held.delete(key);
        tell(key);
    }

    async function fetchInto(api: CourseReader, ref: CourseRef): Promise<GetCourseResponse> {
        reader = api;
        const mark = ++sequence;
        let data: GetCourseResponse;
        try {
            ({ data } = await api.getCourse(ref.type, ref.id));
        } catch (error) {
            const status = readCourseRequestError(error)?.status;
            if (status === 404 || status === 403) drop(ref, mark);
            throw error;
        }
        if (data.isBlocked || !data.course) {
            drop(ref, mark);
            return data;
        }
        if (accept(data.course, mark)) return data;
        return { course: held.get(keyOf(ref))?.course ?? data.course, isBlocked: false };
    }

    function refreshQuietly(ref: CourseRef) {
        if (reader) {
            fetchInto(reader, ref).catch(() => undefined);
        } else {
            // Without a way to fetch it, the copy would go stale: the next load reads it.
            held.delete(keyOf(ref));
        }
    }

    function onNotice(notice: CourseNotice) {
        const current = held.get(keyOf(notice));
        if (
            current &&
            (notice.revision === undefined || notice.revision !== current.course.revision)
        ) {
            refreshQuietly(notice);
        }
    }

    function onVisible() {
        for (const [key, entry] of held) {
            if (listeners.get(key)?.size && now() - entry.fetchedAt >= STALE_MS) {
                refreshQuietly(entry.course);
            }
        }
    }

    const store: WritableCourseStore = {
        async load(api, ref) {
            wire();
            reader = api;
            const hit = held.get(keyOf(ref));
            if (hit) return { course: hit.course, isBlocked: false };
            return fetchInto(api, ref);
        },

        async refresh(api, ref) {
            wire();
            await fetchInto(api, ref);
        },

        subscribe(ref, listener) {
            wire();
            const key = keyOf(ref);
            const set = listeners.get(key) ?? new Set();
            const subscription = { listener };
            set.add(subscription);
            listeners.set(key, set);
            return () => set.delete(subscription);
        },

        mark: () => ++sequence,

        put(course, mark) {
            try {
                wire();
                accept(course, mark, true);
                channel?.post({ type: course.type, id: course.id, revision: course.revision });
            } catch (error) {
                logger.error?.('The course store caught an error', error);
            }
        },

        drop,
    };
    return store;
}

/**
 * Two copies are one version when their revisions match. A course from a server without
 * revisions is compared by content.
 */
function sameVersion(a: Course, b: Course): boolean {
    if (a.revision || b.revision) return a.revision === b.revision;
    return JSON.stringify(a) === JSON.stringify(b);
}

function browserChannel(): CourseChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    const channel = new BroadcastChannel('dojo-course');
    return {
        post: (notice) => channel.postMessage(notice),
        listen(listener) {
            const handler = (event: MessageEvent<CourseNotice>) => listener(event.data);
            channel.addEventListener('message', handler);
            return () => channel.removeEventListener('message', handler);
        },
    };
}

function browserVisibility(): Visibility | null {
    if (typeof document === 'undefined') return null;
    return {
        onVisible(callback) {
            const handler = () => {
                if (document.visibilityState === 'visible') callback();
            };
            document.addEventListener('visibilitychange', handler);
            return () => document.removeEventListener('visibilitychange', handler);
        },
    };
}

const tabStore = createCourseStore();

/** The store the reader loads courses through in this tab. */
export const courseStore: CourseStore = {
    load: (api, ref) => tabStore.load(api, ref),
    refresh: (api, ref) => tabStore.refresh(api, ref),
    subscribe: (ref, listener) => tabStore.subscribe(ref, listener),
};

/**
 * The tab's store as the editing session writes into it. Only the session uses it, so it is not
 * part of `CourseStore` and index.ts does not export it.
 */
export const sessionCourseStore: Pick<WritableCourseStore, 'mark' | 'put' | 'drop'> = {
    mark: () => tabStore.mark(),
    put: (course, mark) => tabStore.put(course, mark),
    drop: (ref, mark) => tabStore.drop(ref, mark),
};
