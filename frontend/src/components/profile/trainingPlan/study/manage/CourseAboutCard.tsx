import {
    invalidCourseAboutField,
    isCourseSourceUrl,
    COURSE_ABOUT_LIMITS as limit,
    type CourseAboutField,
    type CourseAboutKey,
    type CourseKind,
    type CourseReference,
} from '@jackstenglein/chess-dojo-common/src/database/course';
import { ArrowDownward, ArrowUpward, DeleteOutlined, ExpandMore } from '@mui/icons-material';
import {
    Box,
    Button,
    Card,
    Checkbox,
    FormControlLabel,
    IconButton,
    Stack,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { EditOp } from '../courseEditor';
import { CommitField, type FieldDraft } from './CommitField';
import { courseAboutAnswer, type CourseAdvancedSettings } from './courseAdvancedSettings';

export type AboutDraftKey =
    CourseAboutKey | `${CourseAboutKey}.title` | `reference.${number}.${'label' | 'url'}`;
type DraftFor = (field: AboutDraftKey) => FieldDraft;

function editText(
    field: Exclude<CourseAboutField, { key: 'references' }>,
    text: string,
): CourseAboutField {
    const lines = () =>
        text
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean);
    switch (field.key) {
        case 'steps':
            return { ...field, steps: lines() };
        case 'outcomes':
            return { ...field, outcomes: lines() };
        default:
            return { ...field, text: text.trim() };
    }
}

function ReferenceInputs({
    field,
    draftFor,
    apply,
    example,
}: {
    example: string;
    field: Extract<CourseAboutField, { key: 'references' }>;
    draftFor: DraftFor;
    apply: (field: CourseAboutField) => boolean;
}) {
    const t = useTranslations('study.courseSettings.about');
    const rows = field.references ?? [];
    const remove = (index: number) => {
        if (!apply({ ...field, references: rows.filter((_, i) => i !== index) })) return;
        for (let i = index; i < limit.references; i++)
            for (const key of ['label', 'url'] as const)
                draftFor(`reference.${i}.${key}`).change(
                    draftFor(`reference.${i + 1}.${key}`).text,
                );
    };
    return (
        <Stack spacing={1.5}>
            {Array.from({ length: Math.min(limit.references, rows.length + 1) }, (_, index) => {
                const row = rows[index];
                const label = draftFor(`reference.${index}.label`),
                    url = draftFor(`reference.${index}.url`);
                const ref = (key: 'label' | 'url', v: string): CourseReference => ({
                    label: (key === 'label' ? v : (label.text ?? row?.label ?? '')).trim(),
                    url: (key === 'url' ? v : (url.text ?? row?.url ?? '')).trim() || undefined,
                });
                const changed = (key: 'label' | 'url', v: string) => {
                    const item = ref(key, v);
                    if (!item.label && !item.url) {
                        remove(index);
                        return true;
                    }
                    const next = [...rows];
                    next[index] = item;
                    if (!apply({ ...field, references: next })) return false;
                    label.change(undefined);
                    url.change(undefined);
                    return true;
                };
                return (
                    <Stack
                        key={index}
                        direction={{ xs: 'column', sm: 'row' }}
                        sx={{ gap: 1, alignItems: { sm: 'start' } }}
                    >
                        <CommitField
                            label={t('referenceLabel', { n: index + 1 })}
                            placeholder={example}
                            value={row?.label ?? ''}
                            fieldDraft={label}
                            size='small'
                            fullWidth
                            onCommit={(v) => changed('label', v)}
                            error={
                                label.text !== undefined &&
                                (!label.text.trim() || Array.from(label.text).length > limit.label)
                            }
                            slotProps={{ inputLabel: { shrink: true } }}
                        />
                        <CommitField
                            label={t('referenceUrl', { n: index + 1 })}
                            placeholder='https://…'
                            value={row?.url ?? ''}
                            fieldDraft={url}
                            size='small'
                            fullWidth
                            onCommit={(v) => changed('url', v)}
                            error={
                                url.text !== undefined &&
                                !!url.text.trim() &&
                                (!isCourseSourceUrl(url.text.trim()) ||
                                    Array.from(url.text.trim()).length > limit.url ||
                                    !ref('url', url.text).label)
                            }
                            slotProps={{ inputLabel: { shrink: true } }}
                        />
                        {row && (
                            <IconButton
                                size='small'
                                aria-label={t('removeReference', { n: index + 1 })}
                                onClick={() => remove(index)}
                            >
                                <DeleteOutlined fontSize='small' />
                            </IconButton>
                        )}
                    </Stack>
                );
            })}
        </Stack>
    );
}

export function CourseAboutCard({
    advancedSettings,
    kind,
    draftFor,
    save,
}: {
    advancedSettings: CourseAdvancedSettings;
    kind?: CourseKind;
    draftFor: DraftFor;
    save: (op: Extract<EditOp, { type: 'setCourseAboutField' | 'setCourseAboutOrder' }>) => boolean;
}) {
    const t = useTranslations('study.courseSettings.about');
    const { fields, shows } = advancedSettings;
    const hasReferenceDraft = () =>
        Array.from({ length: limit.references }, (_, i) => i).some(
            (i) =>
                draftFor(`reference.${i}.label`).text !== undefined ||
                draftFor(`reference.${i}.url`).text !== undefined,
        );
    const hasDraft = (field: CourseAboutField) =>
        draftFor(field.key).text !== undefined ||
        draftFor(`${field.key}.title`).text !== undefined ||
        (field.key === 'references' && hasReferenceDraft());
    const visibleFields = fields.filter((field) => shows(field.key) || hasDraft(field));
    const summary = visibleFields.map(courseAboutAnswer).find(Boolean)?.replace(/\s+/g, ' ');
    const [collapsed, setCollapsed] = useState<'summary' | 'empty' | undefined>(
        summary ? 'summary' : undefined,
    );
    const open =
        !collapsed || (collapsed === 'summary' && !summary) || visibleFields.some(hasDraft);
    const id = useId();
    const replace = (f: CourseAboutField) =>
        fields.map((previous) => (previous.key === f.key ? f : previous));
    const apply = (f: CourseAboutField) => {
        const next = replace(f);
        return !invalidCourseAboutField(next) && save({ type: 'setCourseAboutField', field: f });
    };
    const move = (index: number, offset: number) => {
        const next = fields.map((field) => field.key);
        const to = index + offset;
        [next[index], next[to]] = [next[to], next[index]];
        save({ type: 'setCourseAboutOrder', keys: next });
    };
    const category = kind ?? 'none';
    const example = kind ?? 'general';
    return (
        <Card
            variant='outlined'
            data-testid='manager-course-about'
            sx={{ minWidth: 0, boxShadow: 'none' }}
        >
            <Button
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setCollapsed(open ? (summary ? 'summary' : 'empty') : undefined)}
                sx={{
                    display: 'flex',
                    gap: 1.5,
                    alignItems: 'center',
                    width: 1,
                    justifyContent: 'space-between',
                    textAlign: 'start',
                    p: 2,
                    color: 'text.primary',
                    textTransform: 'none',
                }}
            >
                <Box sx={{ minWidth: 0 }}>
                    <Typography component='span' variant='h6' sx={{ display: 'block' }}>
                        {t('title')}
                    </Typography>
                    {!open && summary && (
                        <Typography
                            component='span'
                            noWrap
                            variant='body2'
                            color='text.secondary'
                            sx={{ display: 'block' }}
                        >
                            {summary}
                        </Typography>
                    )}
                </Box>
                <ExpandMore sx={{ transform: open ? 'rotate(180deg)' : undefined }} />
            </Button>
            {open && (
                <Stack id={id} spacing={2.75} sx={{ px: 2, pb: 2.5 }}>
                    {visibleFields.map((field, index) => {
                        const key = field.key;
                        const question = t(`questions.${key}`);
                        const title = field.title || t(`titles.${key}`);
                        const control = `${id}-${key}`;
                        const draft = draftFor(key),
                            titleDraft = draftFor(`${key}.title`);
                        const helper =
                            key === 'steps' || key === 'whenToCheck'
                                ? t(`helpers.${key}`) + ' ' + t(`kinds.${category}.${key}`)
                                : t(`helpers.${key}`);
                        return (
                            <Box key={key} component='section' aria-labelledby={control + '-label'}>
                                <Typography
                                    id={control + '-label'}
                                    component={key === 'references' ? 'h3' : 'label'}
                                    htmlFor={control}
                                    variant='subtitle2'
                                    sx={{ display: 'block', mb: 0.25, fontWeight: 650 }}
                                >
                                    {question}
                                </Typography>
                                <Typography
                                    component='p'
                                    variant='body2'
                                    color='text.secondary'
                                    id={control + '-hint'}
                                    sx={{ mb: 1 }}
                                >
                                    {helper}
                                </Typography>
                                {field.key === 'references' ? (
                                    <>
                                        <ReferenceInputs
                                            field={field}
                                            draftFor={draftFor}
                                            apply={apply}
                                            example={t(`examples.${example}.references`)}
                                        />
                                        <Typography variant='caption' color='text.secondary'>
                                            {t('limits.references')}
                                        </Typography>
                                    </>
                                ) : (
                                    <CommitField
                                        id={control}
                                        value={courseAboutAnswer(field)}
                                        fieldDraft={draft}
                                        placeholder={t(`examples.${example}.${field.key}`)}
                                        fullWidth
                                        size='small'
                                        multiline
                                        minRows={
                                            field.key === 'steps' || field.key === 'outcomes'
                                                ? 3
                                                : 2
                                        }
                                        onCommit={(v) => apply(editText(field, v))}
                                        error={
                                            draft.text !== undefined &&
                                            !!invalidCourseAboutField(
                                                replace(editText(field, draft.text)),
                                            )
                                        }
                                        helperText={t(`limits.${key}`)}
                                        slotProps={{
                                            htmlInput: {
                                                'aria-describedby':
                                                    control + '-hint ' + control + '-helper-text',
                                            },
                                        }}
                                    />
                                )}
                                {(shows(`display.${key}`) || titleDraft.text !== undefined) && (
                                    <Box
                                        component='details'
                                        sx={{
                                            mt: 0.75,
                                            '& > summary': {
                                                cursor: 'pointer',
                                                color: 'text.secondary',
                                                fontSize: '.8rem',
                                                py: 0.5,
                                            },
                                        }}
                                    >
                                        <Box
                                            component='summary'
                                            aria-label={t('displayFor', { name: question })}
                                        >
                                            {field.hidden
                                                ? t('hidden')
                                                : field.title || t('display')}
                                        </Box>
                                        <Stack spacing={0.75} sx={{ mt: 1 }}>
                                            <CommitField
                                                label={t('visibleTitle')}
                                                placeholder={t(`titles.${key}`)}
                                                value={field.title ?? ''}
                                                fieldDraft={titleDraft}
                                                onCommit={(value) =>
                                                    apply({
                                                        ...field,
                                                        title: value.trim() || undefined,
                                                    })
                                                }
                                                error={
                                                    Array.from(titleDraft.text ?? '').length >
                                                    limit.title
                                                }
                                                helperText={t('titleHint')}
                                                size='small'
                                                slotProps={{ inputLabel: { shrink: true } }}
                                            />
                                            <Stack
                                                direction='row'
                                                sx={{
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    flexWrap: 'wrap',
                                                }}
                                            >
                                                <FormControlLabel
                                                    control={
                                                        <Checkbox
                                                            size='small'
                                                            checked={!!field.hidden}
                                                            onChange={(_, checked) =>
                                                                apply({
                                                                    ...field,
                                                                    hidden: checked || undefined,
                                                                })
                                                            }
                                                        />
                                                    }
                                                    label={t('hide')}
                                                />
                                                {shows('aboutOrder') && key !== 'introduction' && (
                                                    <Stack direction='row'>
                                                        <IconButton
                                                            aria-label={t('up', { name: title })}
                                                            disabled={index <= 1}
                                                            onClick={() => move(index, -1)}
                                                        >
                                                            <ArrowUpward fontSize='small' />
                                                        </IconButton>
                                                        <IconButton
                                                            aria-label={t('down', { name: title })}
                                                            disabled={index === fields.length - 1}
                                                            onClick={() => move(index, 1)}
                                                        >
                                                            <ArrowDownward fontSize='small' />
                                                        </IconButton>
                                                    </Stack>
                                                )}
                                            </Stack>
                                        </Stack>
                                    </Box>
                                )}
                            </Box>
                        );
                    })}
                </Stack>
            )}
        </Card>
    );
}
