import { Link } from '@/components/navigation/Link';
import { formatTime } from '@/database/requirement';
import { User } from '@/database/user';
import { CategoryColors } from '@/style/ThemeProvider';
import { MenuBook, PlayArrow, Tune } from '@mui/icons-material';
import {
    Box,
    Button,
    Card,
    Chip,
    LinearProgress,
    Menu,
    MenuItem,
    Stack,
    Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { canEditCourse } from './courseEditor';
import { MilestoneStrip } from './milestones';
import { CohortStudy } from './overview';
import { singularUnit } from './selectors';

/** The newest entry's date relative to now, such as "yesterday" or "4 days ago". */
export function relativeDate(iso: string): string {
    return DateTime.fromISO(iso).toRelative() ?? '';
}

/**
 * Manage beside Contents for someone who may edit the study's courses. A study in several parts
 * offers each part.
 */
function ManageButton({ study, user }: { study: CohortStudy; user?: User }) {
    const t = useTranslations('study.overview');
    const [anchor, setAnchor] = useState<HTMLElement>();
    const parts = (study.task.material ?? []).flatMap((material, index) =>
        material.kind === 'COURSE' &&
        canEditCourse(user, { type: material.courseType, id: material.courseId, owner: '' })
            ? [
                  {
                      number: index + 1,
                      href: `/study/course/${material.courseType}/${material.courseId}/manage`,
                  },
              ]
            : [],
    );
    if (parts.length === 0) return null;
    if (parts.length === 1) {
        return (
            <Button startIcon={<Tune />} component={Link} href={parts[0].href}>
                {t('manage')}
            </Button>
        );
    }
    return (
        <>
            <Button startIcon={<Tune />} onClick={(event) => setAnchor(event.currentTarget)}>
                {t('manage')}
            </Button>
            <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(undefined)}>
                {parts.map((part) => (
                    <MenuItem key={part.href} component={Link} href={part.href}>
                        {t('managePart', { number: part.number })}
                    </MenuItem>
                ))}
            </Menu>
        </>
    );
}

export function CohortBlock({ studies, user }: { studies: CohortStudy[]; user?: User }) {
    const t = useTranslations('study.overview');
    const tMilestones = useTranslations('study.milestones');
    const tCommon = useTranslations('common');

    if (studies.length === 0) {
        return (
            <Typography sx={{ color: 'text.secondary' }} data-testid='reader-no-cohort-study'>
                {t('noCohortStudy')}
            </Typography>
        );
    }

    return (
        <Stack spacing={2}>
            {studies.map((study) => {
                const milestones = study.milestones;
                const untracked = milestones && milestones.completed === undefined;
                const nextMilestone = milestones?.milestones[untracked ? 0 : milestones.current];
                const next = milestones ? milestones.next : study.next;
                const started = study.done > 0 || !!milestones?.milestones.some((m) => m.done);
                const reached = study.total > 0 && study.done >= study.total;
                const percent = study.total ? Math.min(100, (100 * study.done) / study.total) : 0;
                const hrefFor = (itemKey?: string) => {
                    const params = new URLSearchParams();
                    if (itemKey) params.set('item', itemKey);
                    if (study.browse) params.set('cohort', study.cohort);
                    return `/study/${study.task.id}${params.size ? `?${params}` : ''}`;
                };
                const continueHref = hrefFor(next?.key);
                const contentsHref = hrefFor();
                const action = study.browse ? t('read') : started ? t('continue') : t('start');
                const lastItem = study.lastEntry?.studyInfo.items.at(-1);
                return (
                    <Card
                        key={study.task.id}
                        variant='outlined'
                        sx={{ p: 3 }}
                        data-testid={study.browse ? 'reader-cohort-browse' : 'reader-cohort-study'}
                    >
                        <Stack
                            direction={{ xs: 'column', md: 'row' }}
                            sx={{ gap: 4, alignItems: 'stretch' }}
                        >
                            <Stack sx={{ flexGrow: 1, minWidth: 0 }}>
                                <Stack direction='row' sx={{ alignItems: 'center', gap: 2, mb: 1 }}>
                                    <Typography
                                        variant='overline'
                                        sx={{ color: 'primary.main', lineHeight: 1 }}
                                    >
                                        {study.browse
                                            ? t('browsing')
                                            : reached && study.workbook
                                              ? t('targetReached')
                                              : action}
                                    </Typography>
                                    <Chip
                                        size='small'
                                        label={study.task.category}
                                        sx={{
                                            backgroundColor: CategoryColors[study.task.category],
                                            color: 'white',
                                            fontWeight: 500,
                                        }}
                                    />
                                </Stack>
                                <Typography variant='h5'>{study.name}</Typography>
                                <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                                    {study.unit
                                        ? study.courseName
                                            ? t('courseUnits', {
                                                  name: study.courseName,
                                                  count: study.total,
                                                  unit: study.unit,
                                              })
                                            : t('units', { count: study.total, unit: study.unit })
                                        : study.courseName
                                          ? t('courseGames', {
                                                name: study.courseName,
                                                count: study.total,
                                            })
                                          : t('games', { count: study.total })}
                                </Typography>
                                <Box sx={{ mt: 2.5, maxWidth: 520 }}>
                                    {milestones ? (
                                        <MilestoneStrip model={milestones} />
                                    ) : (
                                        <LinearProgress variant='determinate' value={percent} />
                                    )}
                                    <Stack
                                        direction='row'
                                        sx={{ justifyContent: 'space-between', mt: 1 }}
                                    >
                                        {(!milestones || !study.browse) && (
                                            <Typography
                                                variant='body2'
                                                data-testid='reader-cohort-count'
                                            >
                                                {study.unit
                                                    ? t('studiedUnit', {
                                                          done: study.done,
                                                          total: study.total,
                                                          unit: study.unit,
                                                      })
                                                    : t('studied', {
                                                          done: study.done,
                                                          total: study.total,
                                                      })}
                                            </Typography>
                                        )}
                                        <Typography
                                            variant='body2'
                                            sx={{ color: 'text.secondary' }}
                                        >
                                            {study.minutes > 0
                                                ? t('timeOnTask', {
                                                      time: formatTime(study.minutes, tCommon),
                                                  })
                                                : t('noTime')}
                                        </Typography>
                                    </Stack>
                                </Box>
                                <Stack
                                    direction='row'
                                    sx={{ gap: 1, mt: 'auto', pt: 2.5, flexWrap: 'wrap' }}
                                >
                                    <Button
                                        variant='contained'
                                        startIcon={<PlayArrow />}
                                        component={Link}
                                        href={continueHref}
                                        data-testid='reader-continue'
                                    >
                                        {action}
                                    </Button>
                                    <Button
                                        startIcon={<MenuBook />}
                                        component={Link}
                                        href={contentsHref}
                                    >
                                        {t('contents')}
                                    </Button>
                                    <ManageButton study={study} user={user} />
                                </Stack>
                            </Stack>
                            <Stack
                                sx={{
                                    width: { md: 420 },
                                    flexShrink: 0,
                                    p: 2,
                                    borderRadius: 1,
                                    bgcolor: 'action.hover',
                                    gap: 0.5,
                                }}
                            >
                                {nextMilestone ? (
                                    <Stack
                                        spacing={0.75}
                                        data-testid='overview-next-milestone'
                                        sx={{ overflowWrap: 'anywhere' }}
                                    >
                                        <Typography
                                            variant='overline'
                                            color='text.secondary'
                                            sx={{ lineHeight: 1.5 }}
                                        >
                                            {untracked ? tMilestones('milestonesTab') : t('upNext')}
                                        </Typography>
                                        <Typography
                                            component={Link}
                                            href={
                                                untracked
                                                    ? hrefFor(nextMilestone.items[0].key)
                                                    : continueHref
                                            }
                                            variant='subtitle1'
                                            color='inherit'
                                            sx={{
                                                fontWeight: 600,
                                                lineHeight: 1.35,
                                                alignSelf: 'flex-start',
                                            }}
                                        >
                                            {nextMilestone.title}
                                        </Typography>
                                        {nextMilestone.description && (
                                            <Typography
                                                variant='body2'
                                                color='text.secondary'
                                                sx={{ whiteSpace: 'pre-line' }}
                                            >
                                                {nextMilestone.description}
                                            </Typography>
                                        )}
                                        {nextMilestone.done !== undefined && (
                                            <Box sx={{ pt: 0.75 }}>
                                                <LinearProgress
                                                    variant='determinate'
                                                    aria-label={nextMilestone.title}
                                                    value={
                                                        (100 * nextMilestone.done) /
                                                        nextMilestone.items.length
                                                    }
                                                />
                                                <Typography
                                                    variant='caption'
                                                    color='text.secondary'
                                                >
                                                    {tMilestones('chapterProgress', {
                                                        done: nextMilestone.done,
                                                        total: nextMilestone.items.length,
                                                    })}
                                                </Typography>
                                            </Box>
                                        )}
                                    </Stack>
                                ) : milestones ? (
                                    <Typography variant='subtitle1'>
                                        {reached
                                            ? tMilestones('allComplete')
                                            : lastItem &&
                                              t('lastStudied', {
                                                  name: lastItem.name,
                                                  when: relativeDate(lastItem.at),
                                              })}
                                    </Typography>
                                ) : (
                                    <>
                                        <Typography
                                            variant='overline'
                                            sx={{ color: 'text.secondary' }}
                                        >
                                            {study.lastEntry || study.workbook
                                                ? t('upNext')
                                                : t('firstGame')}
                                        </Typography>
                                        <Typography variant='subtitle1' sx={{ fontWeight: 500 }}>
                                            {study.next?.name ??
                                                (study.nextPosition
                                                    ? t('continueAt', {
                                                          unit: singularUnit(study.unit),
                                                          position: study.nextPosition,
                                                      })
                                                    : t('openToSee'))}
                                        </Typography>
                                        <Typography
                                            variant='body2'
                                            sx={{ color: 'text.secondary' }}
                                        >
                                            {lastItem
                                                ? t('lastStudied', {
                                                      name: lastItem.name,
                                                      when: relativeDate(lastItem.at),
                                                  })
                                                : started || study.minutes > 0
                                                  ? null
                                                  : t('nothingStudied')}
                                        </Typography>
                                    </>
                                )}
                            </Stack>
                        </Stack>
                    </Card>
                );
            })}
        </Stack>
    );
}
