import PgnBoard, { BlockBoardKeyboardShortcuts, PgnBoardSlots } from '@/board/pgn/PgnBoard';
import { EngineControlContext } from '@/board/pgn/pgnText/engine/EngineControl';
import { UnderboardPgnText } from '@/board/pgn/pgnText/PgnText';
import { GameContext } from '@/context/useGame';
import PgnErrorBoundary from '@/games/view/PgnErrorBoundary';
import LoadingPage from '@/loading/LoadingPage';
import { Chess } from '@jackstenglein/chess';
import { Check, MenuBook } from '@mui/icons-material';
import { Button, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import {
    Ref,
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    BoundBoard,
    CourseEditor,
    CourseRef,
    EditError,
    EditOp,
    EditorState,
    ItemView,
} from '../courseEditor';
import { CommitField } from '../manage/CommitField';
import { CourseNotice, saveLabel } from '../manage/CourseNotice';
import { ModeSelect, SideSelect } from '../manage/ItemSelects';
import { useCourseSession, useEditorState } from '../manage/useCourseSession';
import { StudyBoardActions } from '../StudyBoardActions';
import { ChapterTextProvider } from './ChapterText';

export interface ChapterEditorHandle {
    flush: () => Promise<boolean>;
    finish: () => Promise<void>;
}

interface ChapterEditorProps {
    courseRef: CourseRef;
    itemKey: string;
    onClose: (savedItem?: ItemView) => void;
    onDirtyChange?: (dirty: boolean) => void;
    showDone?: boolean;
    ref?: Ref<ChapterEditorHandle>;
}

const BOARD_SLOTS: PgnBoardSlots = { boardButtons: <StudyBoardActions /> };
const AUTHOR_GAME = { isOwner: true, silentUnsaved: true };

export function ChapterEditorPane({ courseRef, ...props }: ChapterEditorProps) {
    const t = useTranslations('study.manage');
    const opening = useCourseSession(courseRef);
    if (opening.status === 'loading') return <LoadingPage />;
    if (opening.status === 'failed') {
        return (
            <Stack sx={{ p: 2, alignItems: 'flex-start', gap: 1 }}>
                <Typography>{t(`openFailed.${opening.error}`)}</Typography>
                {props.showDone !== false && (
                    <Button onClick={() => props.onClose()}>{t('done')}</Button>
                )}
            </Stack>
        );
    }
    return <OpenChapter {...props} editor={opening.editor} />;
}

function OpenChapter({
    editor,
    itemKey,
    onClose,
    onDirtyChange,
    showDone = true,
    ref,
}: Omit<ChapterEditorProps, 'courseRef'> & { editor: CourseEditor }) {
    const t = useTranslations('study.manage');
    const state = useEditorState(editor);
    const item = state.outline.sections
        .flatMap((section) => section.items)
        .find((view) => view.key === itemKey);
    const unsaved = state.save.status !== 'saved';
    useLayoutEffect(() => {
        onDirtyChange?.(unsaved);
        return () => onDirtyChange?.(false);
    }, [unsaved, onDirtyChange]);
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved]);

    const [closing, setClosing] = useState(false);
    const flushing = useRef(false);
    const flush = async () => {
        if (flushing.current || state.epoch !== editor.getState().epoch) return false;
        flushing.current = true;
        setClosing(true);
        try {
            const saved = await editor.flush();
            return saved.status === 'saved' && state.epoch === editor.getState().epoch;
        } finally {
            flushing.current = false;
            setClosing(false);
        }
    };
    const finish = async () => {
        if (await flush()) {
            onClose(
                editor
                    .getState()
                    .outline.sections.flatMap((s) => s.items)
                    .find((i) => i.key === itemKey),
            );
        }
    };
    useImperativeHandle(ref, () => ({ flush, finish }));

    if (!item) {
        return (
            <Stack sx={{ p: 2, gap: 1, alignItems: 'flex-start' }}>
                <Typography>{t('errors.missing')}</Typography>
                <CourseNotice editor={editor} state={state} onDismissRefusal={() => undefined} />
                {showDone && (
                    <Button onClick={finish} disabled={closing}>
                        {t('done')}
                    </Button>
                )}
            </Stack>
        );
    }
    return (
        <EditBoard
            key={`${item.key}/${state.epoch}`}
            editor={editor}
            state={state}
            item={item}
            finish={finish}
            closing={closing}
            showDone={showDone}
        />
    );
}

function EditBoard({
    editor,
    state,
    item,
    finish,
    closing,
    showDone,
}: {
    finish: () => Promise<void>;
    closing: boolean;
    showDone: boolean;
    editor: CourseEditor;
    state: EditorState;
    item: ItemView;
}) {
    const t = useTranslations('study.edit');
    const tm = useTranslations('study.manage');
    const tNav = useTranslations('navbar');
    // Changing a field updates item.pgn. Reloading that PGN would reset the selected move and end its binding.
    const [pgn] = useState(item.pgn);
    const [board, setBoard] = useState<{ chess: Chess; binding: BoundBoard }>();
    const [engineOn, setEngineOn] = useState(false);
    const engine = useMemo(() => ({ enabled: engineOn, setEnabled: setEngineOn }), [engineOn]);
    const [refusal, setRefusal] = useState<EditError>();
    const root = useRef<HTMLDivElement>(null);
    const epoch = state.epoch;
    const current = useCallback(() => editor.getState().epoch === epoch, [editor, epoch]);
    const ready = !!board && !closing;
    const initialize = (_board: unknown, chess: Chess) => {
        if (root.current && current())
            setBoard({ chess, binding: editor.bindBoard(item.id, chess) });
    };
    useLayoutEffect(() => {
        if (!board) return;
        const unsubscribe = editor.subscribe(() => {
            if (root.current && !current()) root.current.inert = true;
        });
        return () => {
            unsubscribe();
            board.binding.release();
        };
    }, [editor, current, board]);

    const apply = (op: EditOp) => {
        if (!ready || !current()) return false;
        const result = editor.apply(op);
        setRefusal(result.ok ? undefined : result.error);
        return result.ok;
    };
    const save = saveLabel(tm, state.save);
    const block =
        state.save.status === 'blocked' && state.save.reason.kind === 'unreadableItem'
            ? state.save.reason
            : undefined;
    const boardLabel = block
        ? t(block.item === item.id ? 'boardUnreadable' : 'boardStranded')
        : board
          ? undefined
          : t('boardLoading');
    const section = state.outline.sections.find((s) => s.items.some((i) => i.id === item.id));
    const notice = (
        <CourseNotice
            editor={editor}
            state={state}
            refusal={refusal}
            onDismissRefusal={() => setRefusal(undefined)}
        />
    );
    const panel = (
        <Stack data-testid='study-panel' sx={{ flexGrow: 1, minHeight: 0 }}>
            <Stack sx={{ px: 1.5, pt: 1.5, pb: 1.5, flexShrink: 0 }}>
                <Stack direction='row' sx={{ alignItems: 'center', gap: 1 }}>
                    <CommitField
                        variant='standard'
                        fullWidth
                        value={item.title}
                        disabled={!ready}
                        slotProps={{
                            input: { sx: { typography: 'subtitle1', fontWeight: 500 } },
                            htmlInput: {
                                'aria-label': t('chapterName'),
                                className: BlockBoardKeyboardShortcuts,
                                sx: { py: 0, pb: 0.25 },
                            },
                        }}
                        onCommit={(title) => apply({ type: 'renameItem', item: item.id, title })}
                    />
                    {showDone && (
                        <Button
                            variant='contained'
                            size='small'
                            startIcon={<Check />}
                            disabled={!ready}
                            onClick={finish}
                        >
                            {tm('done')}
                        </Button>
                    )}
                </Stack>
                <Typography variant='body2' color='text.secondary' sx={{ mb: 2 }} noWrap>
                    {section && section.name !== item.title
                        ? section.name
                        : state.outline.settings.name}
                </Typography>
                <Stack direction='row' sx={{ gap: 1 }} className={BlockBoardKeyboardShortcuts}>
                    <ModeSelect
                        look='field'
                        disabled={!ready}
                        value={item.settings.mode}
                        onChange={(mode) =>
                            apply({ type: 'setItemSettings', items: [item.id], settings: { mode } })
                        }
                    />
                    <SideSelect
                        look='field'
                        disabled={!ready}
                        value={item.settings.side}
                        onChange={(side) =>
                            apply({ type: 'setItemSettings', items: [item.id], settings: { side } })
                        }
                    />
                </Stack>
            </Stack>
            <Stack sx={{ flexGrow: 1, minHeight: 0, borderTop: 1, borderColor: 'divider' }}>
                {board && (
                    <ChapterTextProvider
                        chess={board.chess}
                        binding={board.binding}
                        plan={item.plan}
                    >
                        <UnderboardPgnText />
                    </ChapterTextProvider>
                )}
            </Stack>
            <Stack
                sx={{
                    borderTop: 1,
                    borderColor: 'divider',
                    px: 1.5,
                    py: 1,
                    overflowY: 'auto',
                    maxHeight: '45%',
                    flexShrink: 0,
                    gap: 0.5,
                }}
            >
                {notice}
                <Stack
                    direction='row'
                    sx={{ justifyContent: 'space-between', gap: 1, alignItems: 'baseline' }}
                >
                    {boardLabel && (
                        <Typography variant='caption' color='text.secondary'>
                            {boardLabel}
                        </Typography>
                    )}
                    <Typography
                        variant='body2'
                        color={save.warn ? 'warning.main' : 'text.secondary'}
                        sx={{ ml: 'auto' }}
                        role='status'
                        data-testid='course-save-state'
                    >
                        {save.text}
                    </Typography>
                </Stack>
            </Stack>
        </Stack>
    );

    return (
        <PgnErrorBoundary
            pgn={pgn}
            fallbackActions={
                <Stack sx={{ alignItems: 'flex-start', gap: 1 }}>
                    {notice}
                    {showDone && (
                        <Button onClick={finish} disabled={closing}>
                            {tm('done')}
                        </Button>
                    )}
                </Stack>
            }
        >
            <div ref={root} inert={!ready}>
                <GameContext.Provider value={AUTHOR_GAME}>
                    <EngineControlContext.Provider value={engine}>
                        <PgnBoard
                            pgn={pgn}
                            onInitialize={initialize}
                            startOrientation={item.plan.side}
                            showPlayerHeaders={false}
                            underboardTabs={[]}
                            rightTabs={[
                                {
                                    name: 'reader',
                                    tooltip: tNav('reader'),
                                    icon: <MenuBook />,
                                    element: panel,
                                },
                            ]}
                            initialRightTab='reader'
                            allowMoveDeletion
                            allowDeleteBefore
                            slots={BOARD_SLOTS}
                        />
                    </EngineControlContext.Provider>
                </GameContext.Provider>
            </div>
        </PgnErrorBoundary>
    );
}
