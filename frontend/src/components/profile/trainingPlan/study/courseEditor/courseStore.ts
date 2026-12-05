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

type Listener = (course: Course | undefined) => void;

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
     * and the working copies still match. With includeCurrent, a held course is delivered at
     * subscription, or when first read. This lets a list row use the book without opening it.
     */
    subscribe(
        ref: CourseRef,
        listener: Listener,
        options?: { refreshOnVisible?: boolean; includeCurrent?: boolean },
    ): () => void;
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
     * listeners, unless a newer save already won. Other tabs receive this confirmation.
     * Reads started before the confirmation cannot bring the course back.
     */
    drop(ref: CourseRef, mark: number): void;
}

/** Existing save notices carry the revision (if available). A delete is explicit. */
export type CourseNotice = CourseRef & ({ revision?: string; deleted?: never } | { deleted: true });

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

interface Entry {
    held?: { course: Course; fetchedAt: number };
    /** Start of the request whose result the store accepted. */
    mark: number;
    /** Reads can overlap a delete. Only a later write can supersede its confirmation. */
    lastWrite: number;
    /** A read already in flight when a delete was confirmed may still return the old course. */
    deletedAt: number;
}

type Change =
    { kind: 'read'; course?: Course } | { kind: 'save'; course: Course } | { kind: 'delete' };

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
    const entries = new Map<string, Entry>();
    const listeners = new Map<
        string,
        Set<{ listener: Listener; refreshOnVisible: boolean; includeCurrent: boolean }>
    >();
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

    function notify(listener: Listener, course: Course | undefined) {
        try {
            listener(course);
        } catch (error) {
            logger.error?.('The course store caught an error', error);
        }
    }

    function tell(key: string, course: Course | undefined, firstRead: boolean) {
        for (const subscription of listeners.get(key) ?? []) {
            if (!firstRead || subscription.includeCurrent) notify(subscription.listener, course);
        }
    }

    function record(ref: CourseRef, mark: number, change: Change): boolean {
        const key = keyOf(ref);
        const previous = entries.get(key);
        if (previous) {
            const winner = change.kind === 'delete' ? previous.lastWrite : previous.mark;
            if (mark < winner || (change.kind === 'read' && mark < previous.deletedAt))
                return false;
        }
        const course = change.kind === 'delete' ? undefined : change.course;
        entries.set(key, {
            mark,
            lastWrite: change.kind === 'read' ? (previous?.lastWrite ?? 0) : mark,
            deletedAt: change.kind === 'delete' ? ++sequence : (previous?.deletedAt ?? 0),
            held: course && { course, fetchedAt: now() },
        });
        const old = previous?.held?.course;
        if (old ? !course || !sameVersion(old, course) : change.kind === 'save') {
            tell(key, course, false);
        } else if (!old && (!previous || course)) {
            tell(key, course, true);
        }
        return true;
    }

    async function fetchInto(
        api: CourseReader,
        ref: CourseRef,
        mark = ++sequence,
    ): Promise<GetCourseResponse> {
        reader = api;
        let data: GetCourseResponse;
        try {
            ({ data } = await api.getCourse(ref.type, ref.id));
        } catch (error) {
            const status = readCourseRequestError(error)?.status;
            if (status === 404 || status === 403) record(ref, mark, { kind: 'read' });
            throw error;
        }
        if (!data?.course) throw new Error('The course response is missing its course');
        record(ref, mark, { kind: 'read', course: data.isBlocked ? undefined : data.course });
        return data;
    }

    function refreshQuietly(ref: CourseRef) {
        if (reader) {
            fetchInto(reader, ref).catch(() => undefined);
        } else {
            // Without a way to fetch it, the copy would go stale: the next load reads it.
            record(ref, ++sequence, { kind: 'read' });
        }
    }

    function onNotice(notice: CourseNotice) {
        if (notice.deleted) {
            record(notice, ++sequence, { kind: 'delete' });
            return;
        }
        const current = entries.get(keyOf(notice))?.held;
        if (
            current &&
            (notice.revision === undefined || notice.revision !== current.course.revision)
        ) {
            refreshQuietly(notice);
        }
    }

    function onVisible() {
        for (const [key, { held }] of entries) {
            if (
                held &&
                now() - held.fetchedAt >= STALE_MS &&
                Array.from(listeners.get(key) ?? []).some((s) => s.refreshOnVisible)
            ) {
                refreshQuietly(held.course);
            }
        }
    }

    function publish(ref: CourseRef, mark: number, change: Exclude<Change, { kind: 'read' }>) {
        try {
            if (!record(ref, mark, change)) return;
            wire();
            const { type, id } = ref;
            channel?.post(
                change.kind === 'delete'
                    ? { type, id, deleted: true }
                    : { type, id, revision: change.course.revision },
            );
        } catch (error) {
            logger.error?.('The course store caught an error', error);
        }
    }

    const store: WritableCourseStore = {
        async load(api, ref) {
            wire();
            reader = api;
            const key = keyOf(ref);
            const hit = entries.get(key)?.held;
            if (hit) return { course: hit.course, isBlocked: false };
            const mark = ++sequence;
            let data: GetCourseResponse;
            try {
                data = await fetchInto(api, ref, mark);
            } catch (error) {
                const latest = entries.get(key)?.held;
                if (latest) return { course: latest.course, isBlocked: false };
                throw error;
            }
            const entry = entries.get(key);
            if (entry?.held) return { course: entry.held.course, isBlocked: false };
            if (entry?.mark === mark && data.isBlocked) return data;
            throw new Error('The course became unavailable while loading');
        },

        async refresh(api, ref) {
            wire();
            await fetchInto(api, ref);
        },

        subscribe(ref, listener, options) {
            wire();
            const key = keyOf(ref);
            const set = listeners.get(key) ?? new Set();
            const subscription = {
                listener,
                refreshOnVisible: options?.refreshOnVisible ?? true,
                includeCurrent: options?.includeCurrent ?? false,
            };
            set.add(subscription);
            listeners.set(key, set);
            const held = entries.get(key)?.held;
            if (subscription.includeCurrent && held) notify(listener, held.course);
            return () => set.delete(subscription);
        },

        mark: () => ++sequence,

        put(course, mark) {
            publish(course, mark, { kind: 'save', course });
        },

        drop(ref, mark) {
            publish(ref, mark, { kind: 'delete' });
        },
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
    subscribe: (ref, listener, options) => tabStore.subscribe(ref, listener, options),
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
