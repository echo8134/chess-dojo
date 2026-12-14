'use client';

import { useApi } from '@/api/Api';
import { useRequirement } from '@/api/cache/requirements';
import { useAuth } from '@/auth/Auth';
import { formatTime } from '@/board/pgn/boardTools/underboard/clock/ClockUsage';
import { CustomTask, Requirement } from '@/database/requirement';
import { useTranslations } from 'next-intl';
import { createContext, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    CHECK_IN_MS,
    checkIn,
    clear,
    Clock,
    clockFrom,
    elapsedSeconds,
    isExpired,
    pause,
    sameClock,
    start,
    toUserFields,
} from './clock';

/** Regex which matches the timer in the title of the page */
const TIMER_TITLE_REGEX = /^[\d:]+ - /;

/**
 * Consumers re-render when the timer state, task or task dialog changes. Timer ticks alone do not
 * trigger a render.
 */
export interface TimerControls {
    isRunning: boolean;
    isPaused: boolean;
    task?: Requirement | CustomTask;
    showTask: boolean;
    setShowTask: (v: boolean) => void;
    onStart: (taskId?: string) => void;
    onPause: (taskId?: string, showDialog?: boolean) => void;
    onToggle: (taskId?: string) => void;
    onClear: () => void;
    /** The clock for this render changes only when the user's timer fields change. */
    clock: Clock;
    /** Saves the clock in one request. The promise resolves when the request finishes. */
    setClock: (next: Clock) => Promise<void>;
    /** Returns the latest clock, including changes made since the last render. */
    getClock: () => Clock;
    /**
     * Fetches the user record, applies it and returns its clock. Returns undefined if the fetch
     * fails or the local clock changes during the request.
     */
    reconcile: () => Promise<Clock | undefined>;
}

/** Includes elapsed seconds and updates every second while the timer runs. */
export interface Timer extends TimerControls {
    timerSeconds: number;
    /** Returns the task's button label using the elapsed seconds for this render. */
    getLabel: (taskId?: string) => string;
}

export const TimerControlsContext = createContext<TimerControls>(null as unknown as TimerControls);
export const TimerContext = createContext<Timer>(null as unknown as Timer);

/**
 * Renders a provider for the timer context to allow syncing timer details
 * between different components.
 */
export function TimerContextProvider({ children }: { children: ReactNode }) {
    const t = useTranslations('timer');
    const { user, updateUser } = useAuth();
    const api = useApi();
    const [now, setNow] = useState(() => Date.now());
    const [showTask, setShowTask] = useState(false);
    const { requirement } = useRequirement(user?.timerTaskId);
    const customTask = user?.customTasks?.find((ct) => ct.id === user.timerTaskId);
    const task = customTask || requirement;

    const { timerSeconds: seconds, timerStartedAt: startedAt, timerTaskId } = user ?? {};
    const clock = useMemo(
        () => clockFrom({ timerSeconds: seconds, timerStartedAt: startedAt, timerTaskId }),
        [seconds, startedAt, timerTaskId],
    );
    const expired = clock.kind === 'running' && isExpired(clock, now);
    const isRunning = clock.kind === 'running' && !expired;
    // Show an expired clock as paused to keep the timer from flickering during the update.
    const isPaused = (clock.kind === 'paused' && clock.seconds > 0) || expired;
    const timerSeconds = elapsedSeconds(clock, now);
    const since = clock.kind === 'running' ? clock.since : undefined;

    // Stable callbacks read the latest committed values through this ref. Keep pending clock
    // updates here so callbacks can read them before React commits the next render.
    const latest = useRef({ clock, isRunning, task, api, dirty: false });
    useEffect(() => {
        const { clock: written, dirty } = latest.current;
        latest.current = { clock: dirty ? written : clock, isRunning, task, api, dirty: false };
    });

    // Send writes one at a time so the server applies them in order.
    const chain = useRef<Promise<void>>(Promise.resolve());
    const generation = useRef(0);
    const lastWritten = useRef<Clock | undefined>(undefined);
    const ops = useMemo(() => {
        const getClock = () => latest.current.clock;
        const write = (next: Clock) => {
            const fields = toUserFields(next);
            latest.current.clock = next;
            latest.current.dirty = true;
            lastWritten.current = next;
            setNow(Date.now());
            updateUser(fields);
            const gen = ++generation.current;
            // The API applies each response to the user record. Restore any newer local write from
            // the copy kept outside React's render cycle.
            const onDone = () => {
                if (gen !== generation.current && lastWritten.current) {
                    updateUser(toUserFields(lastWritten.current));
                }
            };
            // Use keepalive so the Reader can save a pause during page unload.
            chain.current = chain.current
                .then(() => latest.current.api.updateUser(fields, undefined, { keepalive: true }))
                .then(onDone, () => undefined);
            return chain.current;
        };
        const onOtherTask = (taskId?: string) => {
            const clock = getClock();
            return clock.kind !== 'idle' && !!clock.taskId && taskId !== clock.taskId;
        };
        const onStart = (taskId?: string) => void write(start(getClock(), taskId, Date.now()));
        const onPause = (taskId?: string, openDialog?: boolean) => {
            void write(pause(getClock(), Date.now(), taskId));
            if (openDialog && latest.current.task) {
                setShowTask(true);
            }
        };
        const reconcile = async () => {
            const before = getClock();
            // Wait for pending writes before requesting the server's clock.
            await chain.current;
            const fetched = await latest.current.api.getUser().catch(() => undefined);
            if (!fetched) {
                return undefined;
            }
            // Keep any local change made during the request.
            if (!sameClock(getClock(), before)) {
                return undefined;
            }
            updateUser(fetched.data);
            return clockFrom(fetched.data);
        };
        return {
            onStart,
            onPause,
            onToggle: (taskId?: string) => {
                if (!onOtherTask(taskId) && latest.current.isRunning) {
                    onPause(taskId, true);
                } else {
                    onStart(taskId);
                }
            },
            onClear: () => void write(clear()),
            setClock: write,
            getClock,
            reconcile,
        };
    }, [updateUser]);

    // Fetch the server's clock before each check-in to avoid overwriting a pause, reset or task
    // change from another tab.
    const renew = useCallback(async () => {
        const clock = await ops.reconcile();
        if (clock?.kind === 'running') {
            void ops.setClock(checkIn(clock, Date.now()));
        }
    }, [ops]);

    // Update the time immediately when a running clock loads so it shows the current elapsed time.
    useEffect(() => {
        if (!isRunning) {
            return;
        }
        const tick = () => setNow(Date.now());
        tick();
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [isRunning, since]);

    useEffect(() => {
        const title = document.title.replace(TIMER_TITLE_REGEX, '');
        document.title = isRunning ? `${formatTime(timerSeconds)} - ${title}` : title;
    }, [isRunning, timerSeconds]);

    // Schedule the next check-in relative to `since`, even if the page loads partway through the
    // interval. Updating `since` reschedules this effect. Otherwise the interval retries.
    useEffect(() => {
        if (!isRunning || since === undefined) {
            return;
        }
        let retry: ReturnType<typeof setInterval> | undefined;
        const id = setTimeout(
            () => {
                void renew();
                retry = setInterval(() => void renew(), CHECK_IN_MS);
            },
            Math.max(0, CHECK_IN_MS - (Date.now() - since)),
        );
        return () => {
            clearTimeout(id);
            clearInterval(retry);
        };
    }, [isRunning, since, renew]);

    // Pause an expired clock at its last check-in. The same expired record can load twice, so save
    // the pause only once per start time.
    const repaired = useRef<number | undefined>(undefined);
    useEffect(() => {
        if (!expired || since === undefined || repaired.current === since) {
            return;
        }
        repaired.current = since;
        // A child's effect in this commit may have started the clock already.
        const current = ops.getClock();
        if (current.kind !== 'running' || !isExpired(current, Date.now())) {
            return;
        }
        void ops.setClock(checkIn(current, Date.now()));
    }, [expired, since, ops]);

    const controls = useMemo<TimerControls>(
        () => ({ ...ops, clock, isRunning, isPaused, task, showTask, setShowTask }),
        [ops, clock, isRunning, isPaused, task, showTask],
    );
    // Build the label from this render's clock so it matches the displayed time.
    const held = clock.kind === 'idle' ? '' : clock.taskId;
    const getLabel = useCallback(
        (taskId?: string) => {
            if (held && taskId !== held) {
                return t('clearAndRestart');
            }
            if (isRunning) {
                return t('pauseTimer', { time: formatTime(timerSeconds) });
            }
            if (timerSeconds) {
                return t('resumeTimer', { time: formatTime(timerSeconds) });
            }
            return t('startTimer');
        },
        [held, isRunning, timerSeconds, t],
    );
    const timer = useMemo<Timer>(
        () => ({ ...controls, timerSeconds, getLabel }),
        [controls, timerSeconds, getLabel],
    );

    return (
        <TimerControlsContext value={controls}>
            <TimerContext value={timer}>{children}</TimerContext>
        </TimerControlsContext>
    );
}
