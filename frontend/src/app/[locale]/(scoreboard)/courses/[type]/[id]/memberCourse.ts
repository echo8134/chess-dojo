import { CourseType } from '@/database/course';
import { redirect } from '@/i18n/navigation';

/**
 * A member course opens only in the reader, so the old course viewer sends it there before it
 * loads anything. A visitor who is not signed in reaches the reader through sign-in.
 */
export function redirectMemberCourse(params: { locale: string; type: string; id: string }) {
    if (params.type === CourseType.Member) {
        redirect({
            href: `/study/course/${CourseType.Member}/${encodeURIComponent(params.id)}`,
            locale: params.locale,
        });
    }
}
