import type { CourseRef } from './courseEditor';

/** A task’s cover, About and Manage link belong to its first assigned course, including an empty one. */
export function courseOverviewPart<T>(parts: readonly T[]): T | undefined {
    return parts[0];
}

export function courseManageHref(ref: CourseRef, taskId?: string): string {
    const path = `/study/course/${encodeURIComponent(ref.type)}/${encodeURIComponent(ref.id)}/manage`;
    return taskId ? `${path}?${new URLSearchParams({ task: taskId })}` : path;
}
