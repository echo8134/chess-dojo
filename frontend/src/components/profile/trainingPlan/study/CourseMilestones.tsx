import { useEffect, useState } from 'react';
import { CourseRef, courseStore } from './courseEditor';
import { MilestoneStrip } from './milestones';

/** The list supplies the count. An already-open reader may learn of a newer version. */
export function CourseMilestones({ type, id, count }: CourseRef & { count: number }) {
    const [latestCount, setLatestCount] = useState<number>();
    useEffect(
        () =>
            courseStore.subscribe(
                { type, id },
                (course) => setLatestCount(course?.milestoneCount ?? 0),
                { refreshOnVisible: false, notifyOnFirstRead: true },
            ),
        [type, id],
    );
    const total = latestCount ?? count;
    return total > 0 ? <MilestoneStrip count={total} /> : null;
}
