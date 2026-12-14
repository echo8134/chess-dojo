import { useApi } from '@/api/Api';
import { useRequirements } from '@/api/cache/requirements';
import { CourseType } from '@/database/course';
import { ALL_COHORTS, User } from '@/database/user';
import { Box, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useState } from 'react';
import { canEditCourse, CourseRef, courseStore } from '../courseEditor';
import { courseManageHref } from '../courseParts';
import { LinkButton } from './LinkButton';

function PartLink({
    courseRef,
    taskId,
    user,
    number,
    onFollow,
}: {
    courseRef: CourseRef;
    taskId: string;
    user: User;
    number: number;
    onFollow: (href: string) => void;
}) {
    const api = useApi();
    const t = useTranslations('study.overview');
    const [owner, setOwner] = useState<string>();
    const { type, id } = courseRef;
    const needsOwner = !user.isAdmin && type === CourseType.Member;
    const load = useEffectEvent((ref: CourseRef) => courseStore.load(api, ref));
    useEffect(() => {
        if (!needsOwner) return;
        let active = true;
        const ref = { type, id };
        const stop = courseStore.subscribe(ref, (course) => setOwner(course?.owner));
        void load(ref).then(
            (response) => {
                if (active) setOwner(response.isBlocked ? undefined : response.course.owner);
            },
            () => {
                if (active) setOwner(undefined);
            },
        );
        return () => {
            active = false;
            stop();
        };
    }, [type, id, needsOwner]);
    if (!canEditCourse(user, { ...courseRef, owner: owner ?? '' })) return null;
    return (
        <LinkButton
            aria-label={t('managePart', { number })}
            href={courseManageHref(courseRef, taskId)}
            onFollow={onFollow}
            variant='outlined'
            sx={{ minWidth: 44, height: 44 }}
        >
            {number}
        </LinkButton>
    );
}

export function CoursePartSwitcher({
    courseRef,
    taskId,
    user,
    onFollow,
}: {
    courseRef: CourseRef;
    taskId: string;
    user: User;
    onFollow: (href: string) => void;
}) {
    const { requirements } = useRequirements(ALL_COHORTS, false);
    const t = useTranslations('study');
    const task =
        user.customTasks?.find((entry) => entry.id === taskId) ??
        requirements.find((entry) => entry.id === taskId);
    const parts = (task?.material ?? []).filter((material) => material.kind === 'COURSE');
    const current = parts.findIndex(
        (part) => part.courseType === courseRef.type && part.courseId === courseRef.id,
    );
    if (current < 0 || parts.length < 2) return null;
    const position = t('coursePage.partPosition', { current: current + 1, total: parts.length });
    return (
        <Stack
            component='nav'
            aria-label={position}
            direction='row'
            sx={{ gap: 0.5, alignItems: 'center', flexWrap: 'wrap', mb: 2 }}
        >
            <Typography variant='body2' color='text.secondary' sx={{ mr: 1 }}>
                {position}
            </Typography>
            {parts.map(({ courseType: type, courseId: id }, index) => {
                const number = index + 1;
                const label = t('overview.managePart', { number });
                if (index === current) {
                    return (
                        <Box
                            key={number}
                            component='span'
                            aria-current='page'
                            aria-label={label}
                            sx={{
                                minWidth: 44,
                                height: 44,
                                display: 'grid',
                                placeItems: 'center',
                                bgcolor: 'primary.main',
                                color: 'primary.contrastText',
                                borderRadius: 1,
                                typography: 'button',
                            }}
                        >
                            {number}
                        </Box>
                    );
                }
                return (
                    <PartLink
                        key={JSON.stringify([user.username, type, id, number])}
                        courseRef={{ type, id }}
                        taskId={taskId}
                        user={user}
                        number={number}
                        onFollow={onFollow}
                    />
                );
            })}
            <Stack
                direction='row'
                sx={{ flexBasis: '100%', alignItems: 'center', flexWrap: 'wrap', gap: 0.75 }}
            >
                <Typography variant='body2' color='text.secondary'>
                    {t('coursePage.taskPartProfile')}
                </Typography>
                {current > 0 && (
                    <LinkButton
                        href={`/study/course/${encodeURIComponent(courseRef.type)}/${encodeURIComponent(courseRef.id)}?view=contents`}
                        onFollow={onFollow}
                        sx={{ textTransform: 'none' }}
                    >
                        {t('coursePage.partContents')}
                    </LinkButton>
                )}
            </Stack>
        </Stack>
    );
}
