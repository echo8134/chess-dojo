import { CourseManagePage } from '@/components/profile/trainingPlan/study/manage/CourseManagePage';
import { Suspense } from 'react';

export function generateStaticParams() {
    return [];
}

/** The management page of a course: its sections, chapters and settings. */
export default async function Page(props: { params: Promise<{ type: string; id: string }> }) {
    const { type, id } = await props.params;
    return (
        <Suspense>
            <CourseManagePage courseRef={{ type, id }} />
        </Suspense>
    );
}
