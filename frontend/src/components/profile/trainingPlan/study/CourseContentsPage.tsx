'use client';

import { Link } from '@/components/navigation/Link';
import { formatTime } from '@/database/requirement';
import { Chess, parseGame } from '@jackstenglein/chess';
import { COURSE_KINDS } from '@jackstenglein/chess-dojo-common/src/database/course';
import { ArrowForward, CheckRounded, ExpandMore, MenuBookOutlined } from '@mui/icons-material';
import { Box, Button, ButtonBase, LinearProgress, Stack, Typography } from '@mui/material';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useMemo, useState } from 'react';
import { TaskDescription } from '../TaskDescription';
import { itemsOf, type StudyItem } from './book';
import { Position } from './bookview/shared';
import { courseAboutFields, CourseTeachingNotes } from './CourseAbout';
import { courseActivity } from './courseActivity';
import { ChapterLegend, CourseChapterIndex } from './CourseChapterIndex';
import { chapterDetail, type ContentsStudy } from './courseContents';
import { CourseCover } from './CourseCover';
import { isEmptyPage } from './courseEditor';
import { journeyStages, type JourneyStage } from './courseJourney';
import { courseOverviewPart } from './courseParts';
import type { StudySource } from './useStudy';

type Status = 'done' | 'saved' | 'next' | 'open';

const STAGES_PER_PAGE = 6;
const UP_NEXT = 6;
const STAGE_CARDS = 12;
const MAP_THRESHOLD = 80;

function statusOf(study: ContentsStudy, item: StudyItem): Status {
    if (study.session?.done.has(item.key)) return 'done';
    if (item.key === study.current.key) return 'next';
    return study.workedOn.has(item.key) ? 'saved' : 'open';
}

/** Game thumbnails show the middlegame for reading and the starting position for practice. */
function ChapterBoard({ item }: { item: StudyItem }) {
    const game = useMemo(() => {
        if (item.kind === 'own') return;
        try {
            return new Chess({ pgn: item.pgn });
        } catch {
            return;
        }
    }, [item]);
    if (!game || item.kind === 'own' || (item.plan.mode === 'book' && isEmptyPage(game))) {
        return (
            <Box
                sx={{
                    aspectRatio: '1',
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: 'action.hover',
                    borderRadius: 0.5,
                }}
            >
                <MenuBookOutlined color='primary' />
            </Box>
        );
    }
    const history = game.history();
    const move =
        item.plan.mode === 'read' || item.plan.mode === 'book'
            ? (history[Math.min(29, history.length - 1)] ?? null)
            : null;
    return (
        <Box
            aria-hidden
            sx={{
                pointerEvents: 'none',
                overflow: 'hidden',
                borderRadius: 0.5,
                '& coords': { display: 'none' },
            }}
        >
            <Position game={game} move={move} orientation={item.plan.side} />
        </Box>
    );
}

function ChapterCard({
    study,
    item,
    number,
    peers,
    readerHref,
}: {
    study: ContentsStudy;
    item: StudyItem;
    number: number;
    peers: StudyItem[];
    readerHref: (key: string) => string;
}) {
    const t = useTranslations('study');
    const status = statusOf(study, item);
    const detail =
        peers.length > 1
            ? chapterDetail(item, (round) => t('courseMap.round', { round }), peers)
            : undefined;
    return (
        <ButtonBase
            component={Link}
            href={readerHref(item.key)}
            data-testid='contents-chapter'
            data-status={status}
            aria-label={[
                t('courseMap.chapter', { number }),
                item.name,
                status === 'done' && t('courseContents.done'),
                status === 'saved' && t('courseContents.saved'),
                status === 'next' && t('courseContents.upNext'),
            ]
                .filter(Boolean)
                .join(', ')}
            sx={{
                display: 'block',
                textAlign: 'left',
                p: 1,
                m: -1,
                borderRadius: 1,
                outline: status === 'next' ? '2px solid' : undefined,
                outlineColor: 'primary.main',
                outlineOffset: -2,
                '&:hover': { bgcolor: 'action.hover' },
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
            }}
        >
            <Box sx={{ position: 'relative' }}>
                <ChapterBoard item={item} />
                {(status === 'done' || status === 'saved') && (
                    <Box
                        aria-hidden
                        sx={{
                            position: 'absolute',
                            top: 6,
                            right: 6,
                            width: 22,
                            height: 22,
                            borderRadius: '50%',
                            display: 'grid',
                            placeItems: 'center',
                            bgcolor: status === 'done' ? 'success.main' : 'info.main',
                            color: 'common.white',
                            boxShadow: 2,
                        }}
                    >
                        {status === 'done' ? (
                            <CheckRounded sx={{ fontSize: 16 }} />
                        ) : (
                            <Box
                                sx={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: '50%',
                                    bgcolor: 'common.white',
                                }}
                            />
                        )}
                    </Box>
                )}
            </Box>
            <Typography variant='caption' color='text.secondary' component='p' sx={{ mt: 1 }}>
                {status === 'next' ? t('courseContents.nextNumber', { number }) : number}
            </Typography>
            <Typography
                variant='body2'
                component='p'
                sx={{
                    fontWeight: 600,
                    lineHeight: 1.3,
                    overflowWrap: 'anywhere',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                }}
            >
                {item.name}
            </Typography>
            {detail && (
                <Typography variant='caption' color='text.secondary' component='p' noWrap>
                    {detail}
                </Typography>
            )}
        </ButtonBase>
    );
}

function ChapterGrid({
    study,
    items,
    numbers,
    readerHref,
}: {
    study: ContentsStudy;
    items: StudyItem[];
    numbers: Map<string, number>;
    readerHref: (key: string) => string;
}) {
    const names = useMemo(() => {
        const map = new Map<string, StudyItem[]>();
        for (const item of itemsOf(study.book)) {
            map.set(item.name, [...(map.get(item.name) ?? []), item]);
        }
        return map;
    }, [study.book]);
    return (
        <Box
            sx={{
                display: 'grid',
                gridTemplateColumns: {
                    xs: 'repeat(2, minmax(0, 1fr))',
                    sm: 'repeat(auto-fill, minmax(150px, 1fr))',
                },
                columnGap: { xs: 2, sm: 3 },
                rowGap: 3,
            }}
        >
            {items.map((item) => (
                <ChapterCard
                    key={item.key}
                    study={study}
                    item={item}
                    number={numbers.get(item.key) ?? 0}
                    peers={names.get(item.name) ?? []}
                    readerHref={readerHref}
                />
            ))}
        </Box>
    );
}

function Hero({
    study,
    source,
    readerHref,
}: {
    study: ContentsStudy;
    source: StudySource;
    readerHref: (key: string) => string;
}) {
    const t = useTranslations('study');
    const common = useTranslations('common');
    const format = useFormatter();
    const id = useId();
    const [more, setMore] = useState(false);
    const { book, courses, current, session, workedOn } = study;
    const part = courseOverviewPart(courses);
    const fields = courseAboutFields(part?.about);
    const intro = fields.find((field) => field.key === 'introduction')?.text?.trim();
    const notes = fields.filter((field) => field.key !== 'introduction');
    const single = courses.length === 1 ? courses[0] : undefined;
    const title = single?.name || study.book.title;
    const fallback = single?.description?.trim() || study.taskDescription?.trim();
    const description = intro || (fallback !== title ? fallback : undefined);
    const foreignCohort = source.kind === 'task' && source.cohort;
    const cohort = foreignCohort || session?.cohort;
    const kind = COURSE_KINDS.find((value) => value === part?.kind);
    const eyebrow = [
        kind && t('manage.kinds.' + kind),
        cohort && t('coursePage.cohort', { cohort }),
        source.kind === 'course' && part?.type === 'MEMBER' && t('coursePage.personal'),
    ].filter(Boolean);
    const { count, total, started, items } = useMemo(
        () => courseActivity({ book, workedOn, session }),
        [book, workedOn, session],
    );
    const action = t(
        foreignCohort ? 'overview.read' : started ? 'overview.continue' : 'overview.start',
    );
    const progress =
        session && total > 0 ? t('courseContents.progress', { count, total }) : undefined;
    const history = [
        session && session.minutesSpent > 0 && formatTime(session.minutesSpent, common),
        session?.lastStudy &&
            t('courseContents.lastStudied', {
                date: format.dateTime(new Date(session.lastStudy.at), {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                }),
            }),
    ].filter(Boolean);
    const facts = [
        t('coursePage.chapters', { count: items.length }),
        courses.length > 1 && t('coursePage.parts', { count: courses.length }),
    ].filter(Boolean);
    const canExpand = (description?.length ?? 0) > 260;

    return (
        <>
            <Box
                component='header'
                sx={{
                    bgcolor: 'background.paper',
                    borderRadius: 2,
                    px: { xs: 2.5, md: 5 },
                    py: { xs: 3, md: 5 },
                }}
            >
                <Box
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: {
                            xs: 'auto minmax(0,1fr)',
                            md: '168px minmax(0,1fr)',
                        },
                        columnGap: { xs: 2, md: 5 },
                        rowGap: { xs: 2.5, md: 2 },
                        gridTemplateRows: { md: 'auto 1fr' },
                        alignItems: 'start',
                    }}
                >
                    <Box sx={{ gridRow: { md: 'span 2' } }}>
                        <CourseCover
                            src={part?.coverUrl}
                            kind={part?.kind}
                            size={{ xs: 72, md: 168 }}
                        />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                        {eyebrow.length > 0 && (
                            <Typography
                                variant='overline'
                                color='text.secondary'
                                component='p'
                                sx={{ lineHeight: 1.6, letterSpacing: '.08em' }}
                            >
                                {eyebrow.join(' · ')}
                            </Typography>
                        )}
                        <Typography
                            component='h1'
                            sx={{
                                m: 0,
                                fontSize: { xs: '1.6rem', md: '2.4rem' },
                                fontWeight: 700,
                                lineHeight: 1.12,
                                overflowWrap: 'anywhere',
                            }}
                        >
                            {title}
                        </Typography>
                        <Typography variant='body2' color='text.secondary' sx={{ mt: 0.75 }}>
                            {facts.join(' · ')}
                        </Typography>
                    </Box>
                    <Box sx={{ gridColumn: { xs: '1 / -1', md: '2' }, minWidth: 0 }}>
                        {description && (
                            <Box
                                id={id}
                                sx={{
                                    maxWidth: '68ch',
                                    color: 'text.secondary',
                                    '& p': {
                                        fontSize: { xs: '.97rem', md: '1.05rem' },
                                        lineHeight: 1.6,
                                        m: 0,
                                    },
                                    '& p + p': { mt: 1 },
                                    ...(!more && {
                                        display: '-webkit-box',
                                        WebkitLineClamp: 3,
                                        WebkitBoxOrient: 'vertical',
                                        overflow: 'hidden',
                                    }),
                                }}
                            >
                                <TaskDescription nestedHeadings>{description}</TaskDescription>
                            </Box>
                        )}
                        {canExpand && (
                            <Button
                                size='small'
                                aria-expanded={more}
                                aria-controls={id}
                                onClick={() => setMore(!more)}
                                endIcon={
                                    <ExpandMore
                                        sx={{ transform: more ? 'rotate(180deg)' : undefined }}
                                    />
                                }
                                sx={{ px: 0, mt: 0.5, textTransform: 'none' }}
                            >
                                {t(more ? 'courseContents.less' : 'courseContents.more')}
                            </Button>
                        )}
                        <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            sx={{
                                mt: description || canExpand ? 3 : 1,
                                gap: { xs: 2, sm: 3 },
                                alignItems: { sm: 'center' },
                            }}
                        >
                            <Button
                                data-testid='course-continue'
                                component={Link}
                                href={readerHref(current.key)}
                                variant='contained'
                                size='large'
                                endIcon={<ArrowForward />}
                                sx={{
                                    alignSelf: 'flex-start',
                                    textTransform: 'none',
                                    fontSize: '1rem',
                                    textAlign: 'left',
                                    lineHeight: 1.3,
                                    maxWidth: '100%',
                                    overflowWrap: 'anywhere',
                                }}
                            >
                                {t('courseContents.action', { action, chapter: current.name })}
                            </Button>
                            {(progress || history.length > 0) && (
                                <Box sx={{ minWidth: 0, flex: { sm: '0 1 280px' } }}>
                                    {progress && (
                                        <Stack
                                            direction='row'
                                            sx={{ alignItems: 'center', gap: 1.5 }}
                                        >
                                            <LinearProgress
                                                variant='determinate'
                                                value={Math.min(100, (100 * count) / total)}
                                                aria-label={t('courseContents.taskProgress')}
                                                aria-valuetext={progress}
                                                sx={{ flex: 1, height: 6, borderRadius: 3 }}
                                            />
                                            <Typography
                                                variant='body2'
                                                sx={{
                                                    fontVariantNumeric: 'tabular-nums',
                                                    fontWeight: 600,
                                                }}
                                            >
                                                {progress}
                                            </Typography>
                                        </Stack>
                                    )}
                                    {history.length > 0 && (
                                        <Typography
                                            variant='caption'
                                            color='text.secondary'
                                            component='p'
                                            sx={{ mt: 0.5 }}
                                        >
                                            {history.join(' · ')}
                                        </Typography>
                                    )}
                                </Box>
                            )}
                        </Stack>
                    </Box>
                </Box>
            </Box>
            {notes.length > 0 && (
                <Box
                    component='section'
                    aria-label={t('courseSettings.about.title')}
                    sx={{ mt: { xs: 4, md: 5 }, px: { md: 5 } }}
                >
                    <CourseTeachingNotes fields={notes} columns />
                </Box>
            )}
        </>
    );
}

function StageNode({ index, done, active }: { index: number; done: boolean; active: boolean }) {
    return (
        <Box
            aria-hidden
            sx={{
                width: 30,
                height: 30,
                borderRadius: '50%',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
                fontSize: '.8rem',
                fontWeight: 700,
                bgcolor: done ? 'success.main' : active ? 'primary.main' : 'background.default',
                color: done || active ? 'background.default' : 'text.secondary',
                border: done || active ? 0 : 2,
                borderColor: 'divider',
                position: 'relative',
                zIndex: 1,
            }}
        >
            {done ? <CheckRounded sx={{ fontSize: 18 }} /> : index + 1}
        </Box>
    );
}

function Stages({
    study,
    stages,
    numbers,
    readerHref,
}: {
    study: ContentsStudy;
    stages: JourneyStage[];
    numbers: Map<string, number>;
    readerHref: (key: string) => string;
}) {
    const t = useTranslations('study');
    const currentIndex = stages.findIndex((stage) =>
        stage.items.some((item) => item.key === study.current.key),
    );
    const initialIndex = Math.max(0, currentIndex);
    const [pageChoice, setPageChoice] = useState<number>();
    const pages = Math.ceil(stages.length / STAGES_PER_PAGE);
    const page = pageChoice ?? Math.floor(initialIndex / STAGES_PER_PAGE);
    const first = page * STAGES_PER_PAGE;
    const [open, setOpen] = useState<number | undefined>(initialIndex);
    const [full, setFull] = useState(false);
    const id = useId();
    return (
        <Box>
            {pages > 1 && (
                <Stack direction='row' sx={{ alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <Typography variant='body2' color='text.secondary' sx={{ flexGrow: 1 }}>
                        {t('courseContents.stagesPage', {
                            first: first + 1,
                            last: Math.min(first + STAGES_PER_PAGE, stages.length),
                            total: stages.length,
                        })}
                    </Typography>
                    <Button
                        size='small'
                        disabled={page === 0}
                        onClick={() => setPageChoice(page - 1)}
                    >
                        {t('courseContents.earlier')}
                    </Button>
                    <Button
                        size='small'
                        disabled={page >= pages - 1}
                        onClick={() => setPageChoice(page + 1)}
                    >
                        {t('courseContents.later')}
                    </Button>
                </Stack>
            )}
            <Box component='ol' sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {stages.slice(first, first + STAGES_PER_PAGE).map((stage, offset) => {
                    const index = first + offset;
                    const done = stage.done !== undefined && stage.done === stage.items.length;
                    const active = index === currentIndex;
                    const expanded = open === index;
                    const last = offset === Math.min(STAGES_PER_PAGE, stages.length - first) - 1;
                    const shown =
                        full || stage.items.length <= STAGE_CARDS
                            ? stage.items
                            : stage.items.slice(0, STAGE_CARDS);
                    return (
                        <Box
                            component='li'
                            key={stage.items[0].key}
                            sx={{
                                display: 'grid',
                                gridTemplateColumns: '30px minmax(0,1fr)',
                                columnGap: { xs: 1.5, md: 2.5 },
                                position: 'relative',
                                '&::before': last
                                    ? undefined
                                    : {
                                          content: '""',
                                          position: 'absolute',
                                          left: 14,
                                          top: 30,
                                          bottom: 0,
                                          width: 2,
                                          bgcolor: done ? 'success.main' : 'divider',
                                      },
                            }}
                        >
                            <StageNode index={index} done={done} active={active} />
                            <Box sx={{ pb: last ? 0 : 3, minWidth: 0 }}>
                                <ButtonBase
                                    onClick={() => setOpen(expanded ? undefined : index)}
                                    aria-expanded={expanded}
                                    aria-controls={expanded ? `${id}-${index}` : undefined}
                                    aria-current={active ? 'step' : undefined}
                                    sx={{
                                        display: 'flex',
                                        width: 1,
                                        alignItems: 'center',
                                        gap: 2,
                                        textAlign: 'left',
                                        minHeight: 30,
                                        borderRadius: 1,
                                        '&:focus-visible': {
                                            outline: '2px solid',
                                            outlineColor: 'primary.main',
                                        },
                                    }}
                                >
                                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                        <Typography
                                            component='h3'
                                            sx={{
                                                m: 0,
                                                fontWeight: 650,
                                                fontSize: '1.05rem',
                                                overflowWrap: 'anywhere',
                                            }}
                                        >
                                            {stage.title ||
                                                t('courseContents.milestone', {
                                                    number: index + 1,
                                                })}
                                        </Typography>
                                        <Typography
                                            variant='body2'
                                            color={active ? 'primary.main' : 'text.secondary'}
                                        >
                                            {[
                                                active && t('courseContents.current'),
                                                stage.done !== undefined
                                                    ? t('courseContents.stepCount', {
                                                          done: stage.done,
                                                          total: stage.items.length,
                                                      })
                                                    : t('coursePage.chapters', {
                                                          count: stage.items.length,
                                                      }),
                                            ]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </Typography>
                                    </Box>
                                    {!expanded && (
                                        <Stack
                                            direction='row'
                                            sx={{
                                                gap: 0.75,
                                                display: { xs: 'none', sm: 'flex' },
                                                flexShrink: 0,
                                            }}
                                        >
                                            {stage.items.slice(0, 4).map((item) => (
                                                <Box key={item.key} sx={{ width: 44 }}>
                                                    <ChapterBoard item={item} />
                                                </Box>
                                            ))}
                                        </Stack>
                                    )}
                                    <ExpandMore
                                        aria-hidden
                                        sx={{
                                            color: 'text.secondary',
                                            transform: expanded ? 'rotate(180deg)' : undefined,
                                        }}
                                    />
                                </ButtonBase>
                                {expanded && (
                                    <Box id={`${id}-${index}`} sx={{ mt: 2 }}>
                                        {(stage.description || stage.tasks) && (
                                            <Box
                                                sx={{
                                                    mb: 2.5,
                                                    pl: 2,
                                                    borderLeft: 3,
                                                    borderColor: 'primary.main',
                                                    maxWidth: '70ch',
                                                }}
                                            >
                                                {[stage.description, stage.tasks]
                                                    .filter(Boolean)
                                                    .map((text) => (
                                                        <Typography
                                                            key={text}
                                                            variant='body2'
                                                            sx={{
                                                                whiteSpace: 'pre-line',
                                                                overflowWrap: 'anywhere',
                                                                '& + &': { mt: 1 },
                                                            }}
                                                        >
                                                            {text}
                                                        </Typography>
                                                    ))}
                                            </Box>
                                        )}
                                        <ChapterGrid
                                            study={study}
                                            items={shown}
                                            numbers={numbers}
                                            readerHref={readerHref}
                                        />
                                        {shown.length < stage.items.length && (
                                            <Button
                                                size='small'
                                                onClick={() => setFull(true)}
                                                sx={{ mt: 2, px: 0 }}
                                            >
                                                {t('courseContents.showAll', {
                                                    count: stage.items.length,
                                                })}
                                            </Button>
                                        )}
                                    </Box>
                                )}
                            </Box>
                        </Box>
                    );
                })}
            </Box>
        </Box>
    );
}

function isGame(item: StudyItem) {
    if (item.kind === 'own' || item.plan.mode === 'read') return true;
    if (item.plan.mode !== 'book') return false;
    try {
        return parseGame(item.pgn).moves.length > 0;
    } catch {
        return false;
    }
}

function Inside({
    study,
    readerHref,
}: {
    study: ContentsStudy;
    readerHref: (key: string) => string;
}) {
    const t = useTranslations('study');
    const { book, courses, session, current } = study;
    const title = courses.length === 1 ? courses[0].name : book.title;
    const items = useMemo(() => itemsOf(book), [book]);
    const allLabel = useMemo(() => {
        if (items.every((item) => item.kind === 'canonical' && item.plan.mode === 'solve'))
            return 'courseContents.browsePuzzles';
        if (items.every(isGame)) return 'courseContents.browseGames';
        return 'courseContents.browseChapters';
    }, [items]);
    const numbers = useMemo(() => new Map(items.map((item, i) => [item.key, i + 1])), [items]);
    const stages = useMemo(() => journeyStages(book, session, title), [book, session, title]);
    const [all, setAll] = useState(false);
    if (!items.length) return null;
    const large = items.length > MAP_THRESHOLD;
    const currentAt = Math.max(
        0,
        items.findIndex((item) => item.key === current.key),
    );
    const start = Math.max(0, Math.min(currentAt, items.length - UP_NEXT));
    const heading = stages.length
        ? stages.every((stage) => stage.type === 'milestone' || stage.description || stage.tasks)
            ? t('courseContents.steps', { count: stages.length })
            : t('courseContents.sections', { count: stages.length })
        : t('courseContents.upNext');

    return (
        <Box component='section' sx={{ mt: { xs: 4, md: 6 } }}>
            <Typography component='h2' sx={{ m: 0, mb: 3, fontSize: '1.35rem', fontWeight: 700 }}>
                {heading}
            </Typography>
            {stages.length ? (
                <Stages study={study} stages={stages} numbers={numbers} readerHref={readerHref} />
            ) : (
                <ChapterGrid
                    study={study}
                    items={all && !large ? items : items.slice(start, start + UP_NEXT)}
                    numbers={numbers}
                    readerHref={readerHref}
                />
            )}
            {(large || !stages.length) && items.length > UP_NEXT && (
                <Box sx={{ mt: 3 }}>
                    <Button
                        onClick={() => setAll(!all)}
                        aria-expanded={all}
                        endIcon={
                            <ExpandMore sx={{ transform: all ? 'rotate(180deg)' : undefined }} />
                        }
                        sx={{ px: 0, textTransform: 'none', fontWeight: 600 }}
                    >
                        {all ? t('coursePage.less') : t(allLabel, { count: items.length })}
                    </Button>
                    {all && large && (
                        <Stack sx={{ gap: 1, mt: 1.5 }}>
                            <ChapterLegend inTask={!!session} />
                            <CourseChapterIndex study={study} readerHref={readerHref} />
                        </Stack>
                    )}
                </Box>
            )}
        </Box>
    );
}

/** Contents: what the course is, where the member stands, and what is inside. Each thing once. */
export function CourseContentsPage({
    study,
    source,
    readerHref,
}: {
    study: ContentsStudy;
    source: StudySource;
    readerHref: (key: string) => string;
}) {
    return (
        <Box data-testid='course-contents-page'>
            <Hero study={study} source={source} readerHref={readerHref} />
            <Inside study={study} readerHref={readerHref} />
        </Box>
    );
}
