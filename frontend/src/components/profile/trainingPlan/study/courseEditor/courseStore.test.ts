import { GetCourseResponse } from '@/api/courseApi';
import { Course, CourseStatus, CourseType } from '@/database/course';
import { SubscriptionStatus, User } from '@/database/user';
import { logger } from '@/logging/logger';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { CourseChannel, CourseNotice, createCourseStore, Visibility } from './courseStore';
import { createFakeCourseServer } from './testing/fakeCourseServer';

const memberA = {
    username: 'memberA',
    displayName: 'Member A',
    isAdmin: false,
    subscriptionStatus: SubscriptionStatus.Subscribed,
} as User;

const REF = { type: 'MEMBER', id: 'memberA.draft-0001' };

function course(name: string): Course {
    return {
        type: CourseType.Member,
        id: REF.id,
        owner: 'memberA',
        ownerDisplayName: 'Member A',
        stripeId: '',
        name,
        description: '',
        color: 'None',
        cohorts: [],
        cohortRange: '',
        includedWithSubscription: false,
        availableForFreeUsers: false,
        status: CourseStatus.Draft,
        chapters: [],
    };
}

/** BroadcastChannel between stores in one test: a message reaches every other store. */
function channelHub() {
    const listeners = new Set<{ from: object; listener: (notice: CourseNotice) => void }>();
    const posted: CourseNotice[] = [];
    return {
        posted,
        channel(): CourseChannel {
            const self = {};
            return {
                post(notice) {
                    posted.push(notice);
                    for (const entry of listeners) if (entry.from !== self) entry.listener(notice);
                },
                listen(listener) {
                    const entry = { from: self, listener };
                    listeners.add(entry);
                    return () => listeners.delete(entry);
                },
            };
        },
    };
}

function visibilityHub(): Visibility & { show(): void } {
    const callbacks = new Set<() => void>();
    return {
        onVisible(callback) {
            callbacks.add(callback);
            return () => callbacks.delete(callback);
        },
        show() {
            for (const callback of callbacks) callback();
        },
    };
}

function fixture() {
    const server = createFakeCourseServer();
    server.put(memberA, course('First'));
    const api = server.api(() => memberA);
    /** A newer version on the server, as another device's save leaves it. */
    const saveElsewhere = (name: string) => {
        return server.put(memberA, { ...server.stored(REF.type, REF.id), name }).body as Course;
    };
    return { server, api, saveElsewhere };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('load', () => {
    it('reads a course once and answers later loads from the store', async () => {
        const { server, api } = fixture();
        const store = createCourseStore({ channel: null, visibility: null });

        const first = await store.load(api, REF);
        const second = await store.load(api, REF);

        expect(first.course.name).toBe('First');
        expect(second).toEqual({ course: first.course, isBlocked: false });
        expect(server.requests).toHaveLength(1);
    });

    it('does not keep a course the caller may not open in full', async () => {
        const server = createFakeCourseServer();
        server.seed({ ...course('Paid'), type: 'OPENING', id: 'paid', status: 'PUBLISHED' });
        const api = server.api(() => ({
            ...memberA,
            subscriptionStatus: SubscriptionStatus.NotSubscribed,
        }));
        const store = createCourseStore({ channel: null, visibility: null });

        expect((await store.load(api, { type: 'OPENING', id: 'paid' })).isBlocked).toBe(true);
        await store.load(api, { type: 'OPENING', id: 'paid' });

        expect(server.requests).toHaveLength(2);
    });
});

describe('put', () => {
    it('replaces the course, tells its subscribers and no others, and posts a notice', async () => {
        const { api, saveElsewhere } = fixture();
        const hub = channelHub();
        const store = createCourseStore({ channel: hub.channel(), visibility: null });
        await store.load(api, REF);
        const mine = vi.fn();
        const other = vi.fn();
        store.subscribe(REF, mine);
        store.subscribe({ type: 'MEMBER', id: 'memberA.other-0001' }, other);

        const saved = saveElsewhere('Saved');
        store.put(saved, store.mark());

        expect(mine).toHaveBeenCalledTimes(1);
        expect(other).not.toHaveBeenCalled();
        expect((await store.load(api, REF)).course.name).toBe('Saved');
        expect(hub.posted).toEqual([{ type: REF.type, id: REF.id, revision: saved.revision }]);
    });

    it('stops telling a listener that unsubscribed', () => {
        const { saveElsewhere } = fixture();
        const store = createCourseStore({ channel: null, visibility: null });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(REF, listener);
        unsubscribe();

        store.put(saveElsewhere('Saved'), store.mark());

        expect(listener).not.toHaveBeenCalled();
    });
});

describe('other tabs', () => {
    it('refreshes a course another tab saved, and only a course this tab holds', async () => {
        const { server, api, saveElsewhere } = fixture();
        const hub = channelHub();
        const editing = createCourseStore({ channel: hub.channel(), visibility: null });
        const reading = createCourseStore({ channel: hub.channel(), visibility: null });
        const unrelated = createCourseStore({ channel: hub.channel(), visibility: null });
        await reading.load(api, REF);
        const listener = vi.fn();
        reading.subscribe(REF, listener);
        unrelated.subscribe(REF, vi.fn());
        const before = server.requests.length;

        editing.put(saveElsewhere('Saved'), editing.mark());
        await flush();

        expect(listener).toHaveBeenCalledTimes(1);
        expect((await reading.load(api, REF)).course.name).toBe('Saved');
        expect(server.requests.length - before).toBe(1);
    });

    it('ignores a notice for the version it already holds', async () => {
        const { server, api } = fixture();
        const hub = channelHub();
        const reading = createCourseStore({ channel: hub.channel(), visibility: null });
        const held = (await reading.load(api, REF)).course;
        const before = server.requests.length;

        hub.channel().post({ type: REF.type, id: REF.id, revision: held.revision });
        await flush();

        expect(server.requests.length).toBe(before);
    });
});

describe('refresh', () => {
    it('stores and announces a newer version, and stays quiet for the same one', async () => {
        const { api, saveElsewhere } = fixture();
        const store = createCourseStore({ channel: null, visibility: null });
        await store.load(api, REF);
        const listener = vi.fn();
        store.subscribe(REF, listener);

        await store.refresh(api, REF);
        expect(listener).not.toHaveBeenCalled();

        saveElsewhere('Saved');
        await store.refresh(api, REF);
        expect(listener).toHaveBeenCalledTimes(1);
        expect((await store.load(api, REF)).course.name).toBe('Saved');
    });

    it('refreshes a watched course when the tab becomes visible and its copy is five minutes old', async () => {
        const { server, api, saveElsewhere } = fixture();
        let time = 0;
        const visibility = visibilityHub();
        const store = createCourseStore({ channel: null, visibility, now: () => time });
        await store.load(api, REF);
        const listener = vi.fn();
        store.subscribe(REF, listener);
        saveElsewhere('Saved');

        time = 5 * 60_000 - 1;
        visibility.show();
        await flush();
        expect(server.requests).toHaveLength(1);

        time = 5 * 60_000;
        visibility.show();
        await flush();
        expect(server.requests).toHaveLength(2);
        expect(listener).toHaveBeenCalledTimes(1);

        visibility.show();
        await flush();
        expect(server.requests).toHaveLength(2);
    });

    it('does not refresh a course nobody watches', async () => {
        const { server, api } = fixture();
        let time = 0;
        const visibility = visibilityHub();
        const store = createCourseStore({ channel: null, visibility, now: () => time });
        await store.load(api, REF);

        time = 60 * 60_000;
        visibility.show();
        await flush();

        expect(server.requests).toHaveLength(1);
    });

    it('keeps the held course when a refresh fails', async () => {
        const { server, api } = fixture();
        let time = 0;
        const visibility = visibilityHub();
        const store = createCourseStore({ channel: null, visibility, now: () => time });
        await store.load(api, REF);
        store.subscribe(REF, vi.fn());
        server.schedule({ kind: 'fail' });

        time = 10 * 60_000;
        visibility.show();
        await flush();

        expect((await store.load(api, REF)).course.name).toBe('First');
    });
});

/** A getCourse whose answers the test releases one by one, in any order. */
function heldAnswers() {
    const pending: ((course: Course) => void)[] = [];
    const api = {
        getCourse: vi.fn(
            () =>
                new Promise<AxiosResponse<GetCourseResponse>>((resolve) =>
                    pending.push((answer) => resolve(response(answer))),
                ),
        ),
    };
    return { api, answer: (index: number, answer: Course) => pending[index](answer) };
}

function response(answer: Course): AxiosResponse<GetCourseResponse> {
    return {
        data: { course: answer, isBlocked: false },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: { headers: new AxiosHeaders() },
    };
}

const version = (name: string, revision: string): Course => ({ ...course(name), revision });

describe('the order of answers (F6)', () => {
    it('keeps a version put after a refresh went out when the refresh answers later', async () => {
        const { api, answer } = heldAnswers();
        const store = createCourseStore({ channel: null, visibility: null });
        const refreshing = store.refresh(api, REF);

        store.put(version('Saved by the editor', 'r2'), store.mark());
        answer(0, version('Read before the save', 'r1'));
        await refreshing;

        expect((await store.load(api, REF)).course.revision).toBe('r2');
    });

    it('keeps the answer of the later of two refreshes that answer out of order', async () => {
        const { api, answer } = heldAnswers();
        const store = createCourseStore({ channel: null, visibility: null });
        const first = store.refresh(api, REF);
        const second = store.refresh(api, REF);

        answer(1, version('Newer', 'r2'));
        await second;
        answer(0, version('Older', 'r1'));
        await first;

        expect((await store.load(api, REF)).course.name).toBe('Newer');
    });

    it('ignores a put of what a request returned that went out before the version it holds', async () => {
        const { api, saveElsewhere } = fixture();
        const store = createCourseStore({ channel: null, visibility: null });
        const sentAt = store.mark();
        const older = (await api.getCourse(REF.type, REF.id)).data.course;
        saveElsewhere('Newer');
        await store.refresh(api, REF);
        const listener = vi.fn();
        store.subscribe(REF, listener);

        store.put(older, sentAt);

        expect((await store.load(api, REF)).course.name).toBe('Newer');
        expect(listener).not.toHaveBeenCalled();
    });
});

describe('listeners (F6)', () => {
    it('calls every listener and returns from put although one listener throws', () => {
        const store = createCourseStore({ channel: null, visibility: null });
        const error = vi.spyOn(logger, 'error').mockImplementation(() => null);
        const second = vi.fn();
        store.subscribe(REF, () => {
            throw new Error('reader hook failed');
        });
        store.subscribe(REF, second);

        expect(() => store.put(version('Saved', 'r1'), store.mark())).not.toThrow();

        expect(second).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);
        error.mockRestore();
    });

    it('tells the subscribers of a course on its first put', () => {
        const store = createCourseStore({ channel: null, visibility: null });
        const listener = vi.fn();
        store.subscribe(REF, listener);

        store.put(version('First save', 'r1'), store.mark());

        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('keeps two subscriptions of one function apart', () => {
        const store = createCourseStore({ channel: null, visibility: null });
        const listener = vi.fn();
        const first = store.subscribe(REF, listener);
        store.subscribe(REF, listener);

        first();
        store.put(version('Saved', 'r1'), store.mark());

        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe('every held course can be refreshed (F6)', () => {
    it('refreshes a course this tab put before a reader loaded it, when another tab saves', async () => {
        const { server, api, saveElsewhere } = fixture();
        const hub = channelHub();
        const tab = createCourseStore({ channel: hub.channel(), visibility: null });
        const other = createCourseStore({ channel: hub.channel(), visibility: null });
        tab.put(saveElsewhere('Saved here'), tab.mark());
        expect((await tab.load(api, REF)).course.name).toBe('Saved here');
        expect(server.requests).toHaveLength(0);
        const listener = vi.fn();
        tab.subscribe(REF, listener);

        other.put(saveElsewhere('Saved in the other tab'), other.mark());
        await flush();

        expect(listener).toHaveBeenCalledTimes(1);
        expect((await tab.load(api, REF)).course.name).toBe('Saved in the other tab');
    });

    it('refreshes a course this tab put when the tab becomes visible after five minutes', async () => {
        const { api, saveElsewhere } = fixture();
        let time = 0;
        const visibility = visibilityHub();
        const tab = createCourseStore({ channel: null, visibility, now: () => time });
        tab.put(saveElsewhere('Saved here'), tab.mark());
        await tab.load(api, REF);
        const listener = vi.fn();
        tab.subscribe(REF, listener);
        saveElsewhere('Saved on another device');

        time = 5 * 60_000;
        visibility.show();
        await flush();

        expect(listener).toHaveBeenCalledTimes(1);
        expect((await tab.load(api, REF)).course.name).toBe('Saved on another device');
    });

    it('drops a course it has no way to fetch when another tab saves it, so the next load reads it', async () => {
        const { server, api, saveElsewhere } = fixture();
        const hub = channelHub();
        const tab = createCourseStore({ channel: hub.channel(), visibility: null });
        const other = createCourseStore({ channel: hub.channel(), visibility: null });
        tab.put(saveElsewhere('Saved here'), tab.mark());

        other.put(saveElsewhere('Saved in the other tab'), other.mark());
        await flush();

        expect((await tab.load(api, REF)).course.name).toBe('Saved in the other tab');
        expect(server.requests).toHaveLength(1);
    });

    it('does not hold a blocked answer as the course', async () => {
        const server = createFakeCourseServer();
        server.seed({ ...course('Paid'), type: 'OPENING', id: 'paid', status: 'PUBLISHED' });
        const free = server.api(() => ({
            ...memberA,
            subscriptionStatus: SubscriptionStatus.NotSubscribed,
        }));
        const store = createCourseStore({ channel: null, visibility: null });

        await store.refresh(free, { type: 'OPENING', id: 'paid' });
        const loaded = await store.load(free, { type: 'OPENING', id: 'paid' });

        expect(loaded.isBlocked).toBe(true);
        expect(server.requests).toHaveLength(2);
    });
});

/** A refusal of getCourse with the status the server answered. */
function refusal(status: number): AxiosError {
    return new AxiosError('Refused', 'ERR_BAD_REQUEST', undefined, undefined, {
        data: { message: 'Refused' },
        status,
        statusText: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
    });
}

/** A getCourse whose answers and refusals the test releases one by one, in any order. */
function heldReads() {
    const pending: { resolve: (course: Course) => void; reject: (error: unknown) => void }[] = [];
    const api = {
        getCourse: vi.fn(
            () =>
                new Promise<AxiosResponse<GetCourseResponse>>((resolve, reject) =>
                    pending.push({ resolve: (answer) => resolve(response(answer)), reject }),
                ),
        ),
    };
    return {
        api,
        answer: (index: number, answer: Course) => pending[index].resolve(answer),
        refuse: (index: number, status: number) => pending[index].reject(refusal(status)),
    };
}

describe('a course that is gone (review 6)', () => {
    it('drops a course a refresh finds deleted, tells its listeners, and reads it again on load', async () => {
        const { server, api } = fixture();
        const store = createCourseStore({ channel: null, visibility: null });
        await store.load(api, REF);
        const listener = vi.fn();
        store.subscribe(REF, listener);

        server.delete(memberA, REF.type, REF.id);

        await expect(store.refresh(api, REF)).rejects.toBeTruthy();
        expect(listener).toHaveBeenCalledTimes(1);
        await expect(store.load(api, REF)).rejects.toBeTruthy();
    });

    it('drops a course when the caller may no longer read it', async () => {
        const { api, refuse } = heldReads();
        const store = createCourseStore({ channel: null, visibility: null });
        store.put(version('Held', 'r1'), store.mark());
        const listener = vi.fn();
        store.subscribe(REF, listener);

        const refreshing = store.refresh(api, REF);
        refuse(0, 403);

        await expect(refreshing).rejects.toBeTruthy();
        expect(listener).toHaveBeenCalledTimes(1);
        const loading = store.load(api, REF);
        refuse(1, 403);
        await expect(loading).rejects.toBeTruthy();
    });

    it('drops a course the caller may now see only without its content', async () => {
        const server = createFakeCourseServer();
        server.seed({
            ...course('Included'),
            type: 'OPENING',
            id: 'paid',
            status: 'PUBLISHED',
            includedWithSubscription: true,
        });
        const caller = { ...memberA };
        const api = server.api(() => caller);
        const ref = { type: 'OPENING', id: 'paid' };
        const store = createCourseStore({ channel: null, visibility: null });
        expect((await store.load(api, ref)).isBlocked).toBe(false);
        const listener = vi.fn();
        store.subscribe(ref, listener);

        caller.subscriptionStatus = SubscriptionStatus.Canceled;
        await store.refresh(api, ref);

        expect(listener).toHaveBeenCalledTimes(1);
        expect((await store.load(api, ref)).isBlocked).toBe(true);
    });

    it('keeps the copy when a refresh fails for a reason that may pass', async () => {
        const { api, refuse } = heldReads();
        const store = createCourseStore({ channel: null, visibility: null });
        store.put(version('Held', 'r1'), store.mark());
        const listener = vi.fn();
        store.subscribe(REF, listener);
        listener.mockClear();

        const refreshing = store.refresh(api, REF);
        refuse(0, 500);

        await expect(refreshing).rejects.toBeTruthy();
        expect(listener).not.toHaveBeenCalled();
        expect((await store.load(api, REF)).course.name).toBe('Held');
    });

    it('keeps a version put after the refusing request went out', async () => {
        const { api, refuse } = heldReads();
        const store = createCourseStore({ channel: null, visibility: null });
        const refreshing = store.refresh(api, REF);

        store.put(version('Saved again', 'r2'), store.mark());
        refuse(0, 404);
        await expect(refreshing).rejects.toBeTruthy();

        expect((await store.load(api, REF)).course.name).toBe('Saved again');
    });

    it('does not take a course back from an answer that went out before the drop', async () => {
        const { api, answer, refuse } = heldReads();
        const store = createCourseStore({ channel: null, visibility: null });
        const first = store.refresh(api, REF);
        const second = store.refresh(api, REF);

        refuse(1, 404);
        await expect(second).rejects.toBeTruthy();
        answer(0, version('Read before the delete', 'r1'));
        await first;

        const loading = store.load(api, REF);
        expect(api.getCourse).toHaveBeenCalledTimes(3);
        refuse(2, 404);
        await expect(loading).rejects.toBeTruthy();
    });
});
