import { lessonStatsEnabled, postLessonReport } from '@/api/lessonStatsApi';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LessonEvent, LessonResult, LessonState } from './courseEditor';
import { createLessonStats, LessonStatsSource } from './lessonStats';
import { useAlwaysShowHints } from './ReaderTextSettings';

/** Statistics are best effort. A failure must never reach the lesson or its progress mark. */
function quietly(run: () => void) {
    try {
        run();
    } catch {
        // Drop the report.
    }
}

/**
 * Reports how readers answer the lesson on a board. The board must remount for another item.
 *
 * @param source The course item to report, or undefined to report nothing.
 * @param post Sends one report.
 * @returns Call this after each `reduceLesson` with the previous state, the event and the result.
 */
export function useLessonStats(
    source: LessonStatsSource | undefined,
    post: typeof postLessonReport = postLessonReport,
) {
    const [alwaysShowHints] = useAlwaysShowHints();
    const hints = useRef(alwaysShowHints);
    useEffect(() => {
        hints.current = alwaysShowHints;
    }, [alwaysShowHints]);

    const [stats] = useState(() =>
        source && lessonStatsEnabled()
            ? createLessonStats(source.item, (report, unloading) => {
                  post(source.course, report, { keepalive: unloading }).catch(() => undefined);
              })
            : undefined,
    );

    const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => {
        if (!stats) return;
        const leave = (unloading: boolean) => quietly(() => stats.leave(hints.current, unloading));
        const onPageHide = () => leave(true);
        // StrictMode unmounts and remounts the board at once, which cancels the pending leave.
        clearTimeout(leaving.current);
        window.addEventListener('pagehide', onPageHide);
        return () => {
            window.removeEventListener('pagehide', onPageHide);
            leaving.current = setTimeout(() => leave(false));
        };
    }, [stats]);

    return useCallback(
        (previous: LessonState, event: LessonEvent, result: LessonResult) => {
            if (stats) quietly(() => stats.observe(previous, event, result, hints.current));
        },
        [stats],
    );
}
