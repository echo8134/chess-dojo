'use client';

import { useApi } from '@/api/Api';
import { readCourseRequestError } from '@/api/courseApi';
import { useAuth } from '@/auth/Auth';
import { isStaticVideoPage } from '@/coep/staticVideoPages';
import { Link } from '@/components/navigation/Link';
import { User } from '@/database/user';
import { useRouter } from '@/hooks/useRouter';
import LoadingPage from '@/loading/LoadingPage';
import { ArrowBack, Check, Visibility } from '@mui/icons-material';
import {
    Alert,
    Box,
    Button,
    Container,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Stack,
    Tab,
    Tabs,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useNavigationGuard } from 'next-navigation-guard';
import { useSearchParams } from 'next/navigation';
import {
    ReactNode,
    useCallback,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { useLocalStorage } from 'usehooks-ts';
import {
    canEditCourse,
    CourseEditor,
    CourseRef,
    courseStore,
    deleteCourse,
    EditError,
    EditOp,
    ItemId,
    SectionId,
} from '../courseEditor';
import { AddChaptersDialog } from './AddChaptersDialog';
import { AdvancedSwitch } from './AdvancedSwitch';
import { CommitField, DraftCounter, FieldDraft } from './CommitField';
import { ContentsCard } from './ContentsCard';
import { CourseAboutCard, type AboutDraftKey } from './CourseAboutCard';
import { courseAdvancedSettings } from './courseAdvancedSettings';
import { Actions, CourseNotice, NoticeAlert, saveLabel } from './CourseNotice';
import { CoursePartSwitcher } from './CoursePartSwitcher';
import { DeleteCourseButton } from './DeleteCourseButton';
import { LinkButton } from './LinkButton';
import { MilestoneSettingsCard } from './MilestoneSettingsCard';
import { SelectedItemCard } from './SelectedItemCard';
import { retire } from './sessionHandoff';
import { SettingsCard } from './SettingsCard';
import { useCourseSession, useEditorState } from './useCourseSession';

const OVERVIEW = '/study';
type FieldTarget = 'course' | { item: ItemId } | { section: SectionId };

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
    const taskId = useSearchParams()?.get('task');
    const router = useRouter();
    const state = useEditorState(editor);
    const { outline, save, stored } = state;
    const [current, setCurrent] = useState<ItemId>();
    const [checked, setChecked] = useState<ItemId[]>([]);
    const [adding, setAdding] = useState(false);
    const [advanced, setAdvanced] = useLocalStorage('study.manage.advanced', false, {
        initializeWithValue: false,
        deserializer: (stored) => stored === 'true',
    });
    const [tab, setTab] = useState<'chapters' | 'milestones'>('chapters');
    const [refusal, setRefusal] = useState<EditError>();
    const deleting = useRef<ReturnType<typeof deleteCourse>>(undefined);
    const [readerFailure, setReaderFailure] = useState<'notFound' | 'blocked' | 'unavailable'>();
    const checkReader = useEffectEvent(async (opening: boolean) => {
        if (deleting.current) {
            const result = await deleting.current;
            if (result.ok || result.error === 'notFound') return 'notFound';
        }
        try {
            const response = await courseStore.load(api, editor.ref);
            return response.isBlocked ? 'blocked' : undefined;
        } catch (error) {
            const status = readCourseRequestError(error)?.status;
            if (status === 404) return 'notFound';
            if (status === 403) return 'blocked';
            // A temporary error on the first cache read should leave the newly opened editor
            // available.
            return opening ? undefined : 'unavailable';
        }
    });
    useEffect(() => {
        if (!stored) return;
        let latest = 0;
        const check = (opening: boolean) => {
            const change = ++latest;
            void checkReader(opening).then((failure) => {
                if (change === latest) setReaderFailure(failure);
            });
        };
        const unsubscribe = courseStore.subscribe(editor.ref, () => check(false));
        // A direct link to Manage can bypass the Reader. Load the course so the store can report
        // its removal.
        check(true);
        return () => {
            latest++;
            unsubscribe();
        };
    }, [editor, stored]);
    const gone = save.status === 'blocked' && save.reason.kind === 'notFound';
    const unavailable = gone ? 'notFound' : readerFailure;
    const exists = stored && !unavailable;
    const readerHref = exists ? `/study/course/${outline.ref.type}/${outline.ref.id}` : undefined;
    const previewHref = readerHref && `${readerHref}?view=read`;
    const editable = canEditCourse(user, { ...outline.ref, owner: outline.owner });
    const mayEditCourseProfile = outline.family === 'dojo' || outline.owner === user?.username;

    const advancedSettings = courseAdvancedSettings(
        outline.settings,
        advanced,
        mayEditCourseProfile,
    );
    const showTabs = advancedSettings.shows('milestones');
    const showMilestones = showTabs && tab === 'milestones';
    const changeAdvanced = (enabled: boolean) => {
        if (!enabled) setTab('chapters');
        setAdvanced(enabled);
    };

    const items = outline.sections.flatMap((section) => section.items);
    const currentItem = items.find((view) => view.id === current) ?? items[0];
    const present = new Set(items.map((view) => view.id));
    const checkedHere = checked.filter((id) => present.has(id));

    const [asking, setAsking] = useState(false);
    const decision = useRef<((leave: boolean) => void) | undefined>(undefined);
    useEffect(() => () => decision.current?.(false), []);
    const apply = (op: EditOp) => {
        const result = editor.apply(op);
        setRefusal(result.ok ? undefined : result.error);
        return result;
    };
    // Moving focus to the leave dialog must not commit the draft the user might discard.
    const commitField = (op: EditOp) => !asking && editable && apply(op).ok;

    const [fieldDrafts, setFieldDrafts] = useState(
        new Map<string, { target: FieldTarget; text: string }>(),
    );
    const removed = [...fieldDrafts].filter(([, { target }]) => {
        if (target === 'course') return false;
        return 'item' in target
            ? !present.has(target.item)
            : !outline.sections.some((section) => section.id === target.section);
    });
    if (removed.length) {
        const remaining = new Map(fieldDrafts);
        for (const [key] of removed) remaining.delete(key);
        setFieldDrafts(remaining);
        const { target } = removed[0][1];
        if (target !== 'course') {
            setRefusal(
                'item' in target
                    ? { kind: 'missingItem', ...target }
                    : { kind: 'missingSection', ...target },
            );
        }
    }
    const draftFor = (
        target: FieldTarget,
        field: 'name' | 'description' | 'tasks' | AboutDraftKey,
    ): FieldDraft => {
        const key = JSON.stringify([target, field]);
        return {
            text: fieldDrafts.get(key)?.text,
            change: (text) =>
                setFieldDrafts((old) => {
                    if (old.get(key)?.text === text) return old;
                    const updated = new Map(old);
                    if (text === undefined) updated.delete(key);
                    else updated.set(key, { target, text });
                    return updated;
                }),
        };
    };
    const [dialogDrafts, setDialogDrafts] = useState(0);
    const countDraft = useCallback(() => {
        setDialogDrafts((n) => n + 1);
        return () => setDialogDrafts((n) => n - 1);
    }, []);
    const drafts = fieldDrafts.size + dialogDrafts;
    const shown = drafts > 0 && save.status === 'saved' ? { status: 'unsaved' as const } : save;
    const label = saveLabel(t, shown);
    const unsaved = shown.status !== 'saved';
    const pendingDrafts = useRef(drafts);
    useLayoutEffect(() => {
        pendingDrafts.current = drafts;
    }, [drafts]);

    // The browser handles confirmation for full page loads, including video links.
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved]);

    const confirm = useCallback(async () => {
        const settled = await editor.flush();
        // The server may have saved the change before the request failed. The session will retry.
        if (settled.status === 'failed') return false;
        if (settled.status === 'saved' && pendingDrafts.current === 0) return true;
        if (decision.current) return false;
        return new Promise<boolean>((resolve) => {
            decision.current = resolve;
            setAsking(true);
        });
    }, [editor]);
    const navigatingAfterDiscard = useRef(false);
    useNavigationGuard({
        enabled: ({ to, type }) =>
            !navigatingAfterDiscard.current &&
            unsaved &&
            type !== 'beforeunload' &&
            (type === 'popstate' ||
                (to.startsWith('/') && !to.startsWith('//') && !isStaticVideoPage(to))),
        confirm,
    });
    const answer = (leave: boolean) => {
        if (leave) retire(editor);
        decision.current?.(leave);
        decision.current = undefined;
        setAsking(false);
    };
    const leaveDialog = (
        <Dialog open={asking} onClose={() => answer(false)}>
            <DialogTitle>{t('leaveUnsaved.title')}</DialogTitle>
            <DialogContent>
                <DialogContentText>{t('leaveUnsaved.body')}</DialogContentText>
            </DialogContent>
            <DialogActions>
                <Button onClick={() => answer(false)}>{t('leaveUnsaved.stay')}</Button>
                <Button color='error' onClick={() => answer(true)}>
                    {t('leaveUnsaved.leave')}
                </Button>
            </DialogActions>
        </Dialog>
    );

    const leaveTo = async (href: string) => {
        const settled = await editor.flush();
        if (settled.status !== 'saved' || pendingDrafts.current > 0) return;
        retire(editor);
        router.push(href);
    };
    const leave = () => void leaveTo(OVERVIEW);
    const follow = (href: string) => void leaveTo(href);
    const discard = () => {
        retire(editor);
        navigatingAfterDiscard.current = true;
        try {
            router.push(OVERVIEW);
        } finally {
            navigatingAfterDiscard.current = false;
        }
    };

    const deleteUser = outline.family === 'personal' && exists ? user : undefined;
    const removeCourse = async (user: User) => {
        // A pending write could recreate the course after deletion if the course has no revision.
        const settled = await editor.flush();
        if (settled.status === 'failed') return { ok: false, error: 'savePending' } as const;
        const request = deleteCourse({ api, user }, outline.ref);
        deleting.current = request;
        try {
            return await request;
        } finally {
            deleting.current = undefined;
        }
    };

    const header = (main: ReactNode, actions?: ReactNode) => (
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
                onClick={editable ? leave : () => router.push(OVERVIEW)}
                sx={{ flexShrink: 0, gridColumn: '1 / -1', justifySelf: 'start' }}
            >
                {t('back')}
            </Button>
            {main}
            {actions}
        </Stack>
    );

    if (!editable) {
        return (
            <Container maxWidth='xl' sx={{ py: 3 }} data-testid='course-manage-page'>
                {header(
                    <Typography variant='h6' sx={{ flexGrow: 1, minWidth: 0 }} noWrap>
                        {outline.settings.name || t('untitled')}
                    </Typography>,
                )}
                <NoticeAlert
                    title={t('readOnly.title')}
                    body={[
                        unavailable
                            ? t(`openFailed.${unavailable}`)
                            : t(exists ? 'readOnly.body' : 'readOnly.neverSaved'),
                        unsaved && t('readOnly.unsaved'),
                    ]
                        .filter(Boolean)
                        .join(' ')}
                    actions={
                        <Actions>
                            <LinkButton
                                href={previewHref}
                                onFollow={(href) => router.push(href)}
                                variant='outlined'
                                startIcon={<Visibility />}
                            >
                                {t('readOnly.read')}
                            </LinkButton>
                            {deleteUser && (
                                <DeleteCourseButton
                                    name={outline.settings.name}
                                    chapters={items.length}
                                    label={t('settings.delete')}
                                    variant='outlined'
                                    onDelete={() => removeCourse(deleteUser)}
                                    onDeleted={discard}
                                />
                            )}
                        </Actions>
                    }
                />
                {leaveDialog}
            </Container>
        );
    }

    return (
        <DraftCounter.Provider value={countDraft}>
            <Container maxWidth='xl' sx={{ py: 3 }} data-testid='course-manage-page'>
                {header(
                    <CommitField
                        variant='standard'
                        fieldDraft={draftFor('course', 'name')}
                        value={outline.settings.name}
                        onCommit={(name) =>
                            commitField({ type: 'setCourseSettings', settings: { name } })
                        }
                        placeholder={t('untitled')}
                        autoFocus={!outline.settings.name}
                        sx={{ flexGrow: 1, minWidth: 0, gridColumn: '1 / -1' }}
                        slotProps={{
                            htmlInput: { 'aria-label': t('courseName') },
                            input: { sx: { typography: 'h6' } },
                        }}
                    />,
                    <>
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
                            {exists || unsaved ? label.text : ''}
                        </Typography>
                        <LinkButton
                            href={previewHref}
                            onFollow={follow}
                            variant='outlined'
                            startIcon={<Visibility />}
                            sx={{ flexShrink: 0 }}
                        >
                            {t('preview')}
                        </LinkButton>
                        <Button
                            variant='contained'
                            startIcon={<Check />}
                            onClick={leave}
                            sx={{ flexShrink: 0 }}
                        >
                            {t('done')}
                        </Button>
                    </>,
                )}

                {taskId && user && (
                    <CoursePartSwitcher
                        courseRef={outline.ref}
                        taskId={taskId}
                        user={user}
                        onFollow={follow}
                    />
                )}
                <Box
                    sx={{
                        display: 'grid',
                        gap: 2,
                        alignItems: 'start',
                        gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 380px' },
                    }}
                >
                    <Stack sx={{ gap: 2, minWidth: 0 }}>
                        {readerFailure && !gone && (
                            <Alert severity='warning' variant='outlined'>
                                {t(`openFailed.${readerFailure}`)}
                            </Alert>
                        )}
                        <CourseNotice
                            editor={editor}
                            state={state}
                            refusal={refusal}
                            onDismissRefusal={() => setRefusal(undefined)}
                            onDiscard={discard}
                        />
                        {showTabs && (
                            <Tabs
                                value={tab}
                                onChange={(_, next: typeof tab) => setTab(next)}
                                aria-label={t('milestones.navigation')}
                                sx={{ borderBottom: 1, borderColor: 'divider' }}
                            >
                                <Tab
                                    id='manage-chapters-tab'
                                    aria-controls='manage-content'
                                    value='chapters'
                                    label={t('contents.title')}
                                />
                                <Tab
                                    id='manage-milestones-tab'
                                    aria-controls='manage-content'
                                    value='milestones'
                                    label={t('milestones.tab')}
                                />
                            </Tabs>
                        )}
                        <Box
                            role={showTabs ? 'tabpanel' : undefined}
                            id={showTabs ? 'manage-content' : undefined}
                            aria-labelledby={showTabs ? `manage-${tab}-tab` : undefined}
                        >
                            {!showMilestones ? (
                                <ContentsCard
                                    outline={outline}
                                    current={currentItem?.id}
                                    onSelectItem={setCurrent}
                                    checked={checkedHere}
                                    onCheck={setChecked}
                                    onAddChapters={() => setAdding(true)}
                                    apply={apply}
                                />
                            ) : (
                                <MilestoneSettingsCard
                                    outline={outline}
                                    apply={commitField}
                                    draftFor={draftFor}
                                />
                            )}
                        </Box>
                        {mayEditCourseProfile && (
                            <CourseAboutCard
                                advancedSettings={advancedSettings}
                                kind={outline.settings.kind}
                                draftFor={(field) => draftFor('course', field)}
                                save={commitField}
                            />
                        )}
                    </Stack>
                    <Stack sx={{ gap: 2, minWidth: 0 }}>
                        <SettingsCard
                            advancedSettings={advancedSettings}
                            onMilestones={() => {
                                setTab('milestones');
                                document.getElementById('manage-milestones-tab')?.focus();
                            }}
                            apply={apply}
                            outline={outline}
                            setCover={
                                mayEditCourseProfile ? (image) => editor.setCover(image) : undefined
                            }
                            onDelete={deleteUser && (() => removeCourse(deleteUser))}
                            onDeleted={discard}
                        />
                        {currentItem && !showMilestones && (
                            <SelectedItemCard
                                item={currentItem}
                                section={outline.sections.find((section) =>
                                    section.items.includes(currentItem),
                                )}
                                course={outline.settings}
                                fieldDraft={draftFor({ item: currentItem.id }, 'name')}
                                apply={commitField}
                                readerHref={readerHref}
                                onFollow={follow}
                            />
                        )}
                        <AdvancedSwitch
                            advanced={advanced}
                            onAdvancedChange={changeAdvanced}
                            count={advancedSettings.count}
                        />
                    </Stack>
                </Box>

                {adding && (
                    <AddChaptersDialog
                        advanced={advanced}
                        onAdvancedChange={changeAdvanced}
                        editor={editor}
                        outline={outline}
                        onClose={() => setAdding(false)}
                        onAdded={(added) => setCurrent(added[0])}
                    />
                )}
                {leaveDialog}
            </Container>
        </DraftCounter.Provider>
    );
}
