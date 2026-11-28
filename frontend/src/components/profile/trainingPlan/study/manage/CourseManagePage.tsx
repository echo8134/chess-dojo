'use client';

import { useApi } from '@/api/Api';
import { useAuth } from '@/auth/Auth';
import { Link } from '@/components/navigation/Link';
import { useRouter } from '@/hooks/useRouter';
import LoadingPage from '@/loading/LoadingPage';
import { ArrowBack, Check, Visibility } from '@mui/icons-material';
import { Button, Container, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { CourseEditor, CourseRef, deleteCourse, EditError, EditOp, ItemId } from '../courseEditor';
import { AddChaptersDialog } from './AddChaptersDialog';
import { CommitField } from './CommitField';
import { ContentsCard } from './ContentsCard';
import { CourseNotice, saveLabel } from './CourseNotice';
import { LinkButton } from './LinkButton';
import { SelectedItemCard } from './SelectedItemCard';
import { SettingsCard } from './SettingsCard';
import { useCourseSession, useEditorState } from './useCourseSession';

const OVERVIEW = '/study';

/** The management page of one course: its contents, its settings and the selected item. */
export function CourseManagePage({ courseRef }: { courseRef: CourseRef }) {
    const t = useTranslations('study.manage');
    const opening = useCourseSession(courseRef);

    if (opening.status === 'loading') return <LoadingPage />;
    if (opening.status === 'failed') {
        return (
            <Container maxWidth='xl' sx={{ py: 4 }}>
                <Stack sx={{ gap: 2, alignItems: 'flex-start' }}>
                    <Typography data-testid='course-open-failed'>
                        {t(`openFailed.${opening.error}`)}
                    </Typography>
                    <Button startIcon={<ArrowBack />} component={Link} href={OVERVIEW}>
                        {t('back')}
                    </Button>
                </Stack>
            </Container>
        );
    }
    return <ManageView editor={opening.editor} />;
}

function ManageView({ editor }: { editor: CourseEditor }) {
    const t = useTranslations('study.manage');
    const api = useApi();
    const { user } = useAuth();
    const router = useRouter();
    const state = useEditorState(editor);
    const { outline, save, stored } = state;
    const [current, setCurrent] = useState<ItemId>();
    const [checked, setChecked] = useState<ItemId[]>([]);
    const [adding, setAdding] = useState(false);
    const [refusal, setRefusal] = useState<EditError>();
    const label = saveLabel(t, save);
    const readerHref = stored ? `/study/course/${outline.ref.type}/${outline.ref.id}` : undefined;

    const items = outline.sections.flatMap((section) => section.items);
    const currentItem = items.find((view) => view.id === current) ?? items[0];
    const present = new Set(items.map((view) => view.id));
    const checkedHere = checked.filter((id) => present.has(id));

    const apply = (op: EditOp) => {
        const result = editor.apply(op);
        setRefusal(result.ok ? undefined : result.error);
        return result.ok;
    };

    // A reload or a closed tab would lose what the session has not saved.
    const unsaved = save.status !== 'saved';
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved]);

    const leave = async () => {
        const settled = await editor.flush();
        if (settled.status === 'saved') router.push(OVERVIEW);
    };

    const remove =
        outline.family === 'personal' && stored && user
            ? async () => {
                  const result = await deleteCourse({ api, user }, outline.ref);
                  if (result.ok) router.push(OVERVIEW);
                  return result.ok;
              }
            : undefined;

    return (
        <Container maxWidth='xl' sx={{ py: 3 }} data-testid='course-manage-page'>
            <Stack
                direction='row'
                sx={{
                    display: { xs: 'grid', md: 'flex' },
                    gridTemplateColumns: 'minmax(0, 1fr) auto auto',
                    alignItems: 'center',
                    gap: { xs: 1, md: 2 },
                    mb: 2,
                }}
            >
                <Button
                    startIcon={<ArrowBack />}
                    onClick={() => void leave()}
                    sx={{ flexShrink: 0, gridColumn: '1 / -1', justifySelf: 'start' }}
                >
                    {t('back')}
                </Button>
                <CommitField
                    variant='standard'
                    value={outline.settings.name}
                    onCommit={(name) => apply({ type: 'setCourseSettings', settings: { name } })}
                    placeholder={t('untitled')}
                    autoFocus={!outline.settings.name}
                    sx={{ flexGrow: 1, minWidth: 0, gridColumn: '1 / -1' }}
                    slotProps={{
                        htmlInput: { 'aria-label': t('courseName') },
                        input: { sx: { typography: 'h6' } },
                    }}
                />
                <Typography
                    variant='body2'
                    sx={{
                        color: label.warn ? 'warning.main' : 'text.secondary',
                        flexShrink: 0,
                        minWidth: { xs: 0, md: 120 },
                        textAlign: { xs: 'left', md: 'right' },
                    }}
                    role='status'
                    data-testid='course-save-state'
                >
                    {/* A new course has nothing saved yet, so Saved would mislead. */}
                    {stored || save.status !== 'saved' ? label.text : ''}
                </Typography>
                <LinkButton
                    href={readerHref}
                    variant='outlined'
                    startIcon={<Visibility />}
                    sx={{ flexShrink: 0 }}
                >
                    {t('preview')}
                </LinkButton>
                <Button
                    variant='contained'
                    startIcon={<Check />}
                    onClick={() => void leave()}
                    sx={{ flexShrink: 0 }}
                >
                    {t('done')}
                </Button>
            </Stack>

            <Stack
                direction={{ xs: 'column', md: 'row' }}
                sx={{ gap: 2, alignItems: 'flex-start' }}
            >
                <Stack sx={{ gap: 2, flexGrow: 1, minWidth: 0, width: { xs: 1, md: 'auto' } }}>
                    <CourseNotice
                        editor={editor}
                        state={state}
                        refusal={refusal}
                        onDismissRefusal={() => setRefusal(undefined)}
                    />
                    <ContentsCard
                        editor={editor}
                        outline={outline}
                        current={currentItem?.id}
                        onSelectItem={setCurrent}
                        checked={checkedHere}
                        onCheck={setChecked}
                        onAddChapters={() => setAdding(true)}
                        apply={apply}
                    />
                </Stack>
                <Stack sx={{ gap: 2, width: { xs: 1, md: 380 }, flexShrink: 0 }}>
                    <SettingsCard editor={editor} outline={outline} onDelete={remove} />
                    {currentItem && (
                        <SelectedItemCard
                            editor={editor}
                            item={currentItem}
                            readerHref={readerHref}
                        />
                    )}
                </Stack>
            </Stack>

            {adding && (
                <AddChaptersDialog
                    editor={editor}
                    outline={outline}
                    onClose={() => setAdding(false)}
                    onAdded={(added) => setCurrent(added[0])}
                />
            )}
        </Container>
    );
}
