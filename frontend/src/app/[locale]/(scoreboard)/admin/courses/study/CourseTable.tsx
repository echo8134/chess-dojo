import { Link } from '@/components/navigation/Link';
import {
    COURSE_KINDS,
    CourseKind,
    CourseSummary,
} from '@/components/profile/trainingPlan/study/courseEditor';
import { Box, Button, MenuItem, Stack, TextField } from '@mui/material';
import { DataGridPro, GridColDef, GridRenderCellParams } from '@mui/x-data-grid-pro';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

export type CourseRow = CourseSummary & {
    details: 'loading' | 'failed' | { kind?: CourseKind; chapters: number };
};

const rowId = (row: CourseRow) => row.ref.id;

export function CourseTable({
    rows,
    loading,
    personal,
}: {
    rows: CourseRow[];
    loading: boolean;
    personal: boolean;
}) {
    const t = useTranslations('study');
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState('all');
    const [audience, setAudience] = useState('all');
    const trimmed = query.trim().toLocaleLowerCase();
    const visible = useMemo(
        () =>
            rows.filter(
                (row) =>
                    row.name.toLocaleLowerCase().includes(trimmed) &&
                    (audience === 'all' || row.audience === audience) &&
                    (kind === 'all' ||
                        (typeof row.details === 'object' &&
                            (row.details.kind ?? 'unset') === kind)),
            ),
        [rows, trimmed, audience, kind],
    );

    const audienceLabels = useMemo(
        () => ({
            editors: personal ? t('overview.private') : t('manage.audiences.dojo.editors'),
            members: personal ? t('overview.visibleToMembers') : t('manage.audiences.dojo.members'),
        }),
        [personal, t],
    );
    const columns = useMemo(
        (): GridColDef<CourseRow>[] => [
            {
                field: 'name',
                headerName: t('manage.selected.name'),
                minWidth: 200,
                flex: 1.8,
                valueGetter: (_, row) => row.name || t('manage.untitled'),
            },
            {
                field: 'kind',
                headerName: t('manage.settings.kind'),
                minWidth: 105,
                flex: 0.8,
                valueGetter: (_, { details }) =>
                    typeof details === 'object'
                        ? details.kind
                            ? t(`manage.kinds.${details.kind}`)
                            : t('admin.unsetKind')
                        : null,
                renderCell: ({
                    value,
                    row,
                }: GridRenderCellParams<CourseRow, string | number | null>) =>
                    value ?? (row.details === 'failed' ? t('admin.unavailable') : '…'),
            },
            {
                field: 'chapters',
                type: 'number',
                headerName: t('admin.chapters'),
                width: 110,
                valueGetter: (_, { details }) =>
                    typeof details === 'object' ? details.chapters : null,
                renderCell: ({
                    value,
                    row,
                }: GridRenderCellParams<CourseRow, string | number | null>) =>
                    value ?? (row.details === 'failed' ? t('admin.unavailable') : '…'),
            },
            {
                field: 'audience',
                headerName: t('manage.settings.audience'),
                minWidth: 165,
                flex: 1,
                valueGetter: (_, row) => audienceLabels[row.audience],
            },
            {
                field: 'actions',
                headerName: t('admin.actions'),
                width: 164,
                sortable: false,
                renderCell: ({ row, tabIndex }) => {
                    const href = `/study/course/${row.ref.type}/${encodeURIComponent(row.ref.id)}`;
                    return (
                        <Stack direction='row' sx={{ height: 1, alignItems: 'center', gap: 0.5 }}>
                            <Button component={Link} href={href} size='small' tabIndex={tabIndex}>
                                {t('overview.read')}
                            </Button>
                            <Button
                                component={Link}
                                href={`${href}/manage`}
                                size='small'
                                variant='outlined'
                                tabIndex={tabIndex}
                            >
                                {t('overview.manage')}
                            </Button>
                        </Stack>
                    );
                },
            },
        ],
        [t, audienceLabels],
    );
    return (
        <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 1.5 }}>
                <TextField
                    size='small'
                    label={t('admin.search')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    sx={{ flex: 1 }}
                />
                <TextField
                    select
                    size='small'
                    label={t('manage.settings.kind')}
                    value={kind}
                    onChange={(event) => setKind(event.target.value)}
                    sx={{ minWidth: 150 }}
                >
                    <MenuItem value='all'>{t('admin.allKinds')}</MenuItem>
                    {COURSE_KINDS.map((value) => (
                        <MenuItem key={value} value={value}>
                            {t(`manage.kinds.${value}`)}
                        </MenuItem>
                    ))}
                    <MenuItem value='unset'>{t('admin.unsetKind')}</MenuItem>
                </TextField>
                <TextField
                    select
                    size='small'
                    label={t('manage.settings.audience')}
                    value={audience}
                    onChange={(event) => setAudience(event.target.value)}
                    sx={{ minWidth: 195 }}
                >
                    <MenuItem value='all'>{t('admin.allAudiences')}</MenuItem>
                    <MenuItem value='editors'>{audienceLabels.editors}</MenuItem>
                    <MenuItem value='members'>{audienceLabels.members}</MenuItem>
                </TextField>
            </Stack>
            <Box sx={{ display: 'flex', flexDirection: 'column', maxHeight: '70vh' }}>
                <DataGridPro<CourseRow>
                    aria-label={t(personal ? 'admin.memberCourses' : 'admin.dojoCourses')}
                    rows={visible}
                    getRowId={rowId}
                    columns={columns}
                    loading={loading}
                    disableRowSelectionOnClick
                    disableColumnMenu
                    rowHeight={48}
                    pagination
                    initialState={{
                        sorting: { sortModel: [{ field: 'name', sort: 'asc' }] },
                        pagination: { paginationModel: { page: 0, pageSize: 25 } },
                    }}
                    pageSizeOptions={[10, 25, 50, 100]}
                    localeText={{
                        noRowsLabel: rows.length ? t('admin.noMatches') : t('admin.empty'),
                    }}
                />
            </Box>
        </Stack>
    );
}
