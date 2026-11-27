import { useApi } from '@/api/Api';
import { Link } from '@/components/navigation/Link';
import { User } from '@/database/user';
import { useRouter } from '@/hooks/useRouter';
import { Add, LockOutlined, PublicOutlined, Tune, UploadFile } from '@mui/icons-material';
import { Button, Card, Divider, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
    canCreateCourse,
    canEditCourse,
    CourseRef,
    CourseSummary,
    listMyCourses,
    newCourse,
} from './courseEditor';
import { handOver } from './manage/sessionHandoff';

const readerHref = (ref: CourseRef) => `/study/course/${ref.type}/${ref.id}`;

/** The member's own courses, with a way to start a new one. */
export function MyCoursesBlock({ user }: { user: User }) {
    const t = useTranslations('study.overview');
    const api = useApi();
    const router = useRouter();
    const [courses, setCourses] = useState<CourseSummary[] | 'failed'>();
    // Read the API and the user through a ref so user updates do not list the courses again.
    const deps = useRef({ api, user });
    deps.current = { api, user };
    const username = user.username;
    const canCreate = canCreateCourse(user, 'personal');

    useEffect(() => {
        let cancelled = false;
        void listMyCourses(deps.current).then((result) => {
            if (!cancelled) setCourses(result.ok ? result.courses : 'failed');
        });
        return () => {
            cancelled = true;
        };
    }, [username]);

    if (!courses) return null;
    if (courses !== 'failed' && courses.length === 0 && !canCreate) return null;

    const startCourse = () => {
        const created = newCourse({ api, user }, { family: 'personal', name: '' });
        if (!created.ok) return;
        handOver(created.editor);
        router.push(`${readerHref(created.editor.ref)}/manage`);
    };

    return (
        <Card variant='outlined' sx={{ p: 3 }} data-testid='reader-my-courses'>
            <Stack direction='row' sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant='h6'>{t('myCourses')}</Typography>
                {canCreate && (
                    <Button size='small' startIcon={<Add />} onClick={startCourse}>
                        {t('newCourse')}
                    </Button>
                )}
            </Stack>
            <Typography variant='body2' sx={{ color: 'text.secondary', mb: 0.5 }}>
                {t('myCoursesCaption')}
            </Typography>
            {courses === 'failed' ? (
                <Typography variant='body2' sx={{ color: 'text.secondary', py: 1.5 }}>
                    {t('ownCoursesFailed')}
                </Typography>
            ) : courses.length === 0 ? (
                <Stack
                    direction='row'
                    sx={{
                        gap: 2,
                        alignItems: 'center',
                        p: 2,
                        my: 1,
                        border: 1,
                        borderStyle: 'dashed',
                        borderColor: 'divider',
                        borderRadius: 1,
                    }}
                >
                    <UploadFile color='action' />
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        {`${t('noOwnCourses')} ${t('noOwnCoursesCreate')}`}
                    </Typography>
                </Stack>
            ) : (
                <Stack divider={<Divider />}>
                    {courses.map((course) => (
                        <Stack
                            key={course.ref.id}
                            direction='row'
                            sx={{ gap: 2, alignItems: 'center', py: 1.5 }}
                            data-testid='reader-own-course'
                        >
                            <Stack sx={{ flexGrow: 1, minWidth: 0, gap: 0.5 }}>
                                <Typography variant='subtitle1' sx={{ fontWeight: 500 }} noWrap>
                                    {course.name}
                                </Typography>
                                <Stack direction='row' sx={{ alignItems: 'center', gap: 0.75 }}>
                                    {course.audience === 'members' ? (
                                        <PublicOutlined fontSize='small' color='action' />
                                    ) : (
                                        <LockOutlined fontSize='small' color='action' />
                                    )}
                                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                                        {course.audience === 'members'
                                            ? t('visibleToMembers')
                                            : t('private')}
                                    </Typography>
                                </Stack>
                            </Stack>
                            {canEditCourse(user, {
                                ...course.ref,
                                owner: user.username,
                            }) && (
                                <Button
                                    size='small'
                                    startIcon={<Tune />}
                                    component={Link}
                                    href={`${readerHref(course.ref)}/manage`}
                                >
                                    {t('manage')}
                                </Button>
                            )}
                            <Button
                                size='small'
                                variant='outlined'
                                component={Link}
                                href={readerHref(course.ref)}
                            >
                                {t('read')}
                            </Button>
                        </Stack>
                    ))}
                </Stack>
            )}
        </Card>
    );
}
