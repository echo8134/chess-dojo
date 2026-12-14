import { BlockBoardKeyboardShortcuts } from '@/board/pgn/PgnBoard';
import { MoveTextSlot } from '@/board/pgn/pgnText/MoveTextSlot';
import { Chess, EventType, Move } from '@jackstenglein/chess';
import { Stack, TextField } from '@mui/material';
import { useTranslations } from 'next-intl';
import {
    ReactNode,
    useCallback,
    useEffect,
    useMemo,
    useReducer,
    useState,
    useSyncExternalStore,
} from 'react';
import {
    BoundBoard,
    ItemPlan,
    readIntro,
    readLesson,
    readMoveTexts,
    TextResult,
    UnsafeText,
} from '../courseEditor';

interface TextEditorProps {
    chess: Chess;
    binding: BoundBoard;
    plan: ItemPlan;
}

export function ChapterTextProvider({
    chess,
    binding,
    plan,
    children,
}: TextEditorProps & { children: ReactNode }) {
    const subscribe = useCallback(
        (notify: () => void) => {
            const observer = {
                types: [
                    EventType.LegalMove,
                    EventType.Initialized,
                    EventType.DeleteMove,
                    EventType.DeleteBeforeMove,
                ],
                handler: notify,
            };
            chess.addObserver(observer);
            return () => chess.removeObserver(observer);
        },
        [chess],
    );
    const read = useCallback(() => chess.currentMove(), [chess]);
    const move = useSyncExternalStore(subscribe, read, read);
    const slot = useMemo(
        () => ({
            move,
            field: <ChapterText chess={chess} binding={binding} plan={plan} move={move} />,
        }),
        [binding, chess, move, plan],
    );
    return <MoveTextSlot.Provider value={slot}>{children}</MoveTextSlot.Provider>;
}

function ChapterText({ chess, binding, plan, move }: TextEditorProps & { move: Move | null }) {
    const t = useTranslations('study.edit');
    const [, refresh] = useReducer((tick: number) => tick + 1, 0);
    useEffect(() => {
        const observer = {
            types: [EventType.UpdateCommand, EventType.UpdateComment, EventType.PromoteVariation],
            handler: refresh,
        };
        chess.addObserver(observer);
        return () => chess.removeObserver(observer);
    }, [chess]);
    if (!move) {
        return (
            <Stack sx={{ p: '2px' }}>
                <TextEntry
                    label={t('intro')}
                    value={readIntro(chess)}
                    write={(intro) => binding.setIntro(intro)}
                />
            </Stack>
        );
    }

    const lesson = plan.mode === 'lesson' ? readLesson(chess, plan) : undefined;
    const step = lesson?.step(move);
    const parent = lesson && !step ? chess.getVariantParent(move) : null;
    const expected = parent && lesson?.step(parent);
    const answer =
        expected?.by === 'student' && expected.answered.some((entry) => entry.move === move);
    const { comment, hint, wrong } = readMoveTexts(move);
    return (
        <Stack
            sx={{
                p: '2px',
                gap: 1.5,
                py: answer ? 1 : undefined,
                pb: step?.by === 'student' ? 1 : undefined,
            }}
        >
            <TextEntry
                label={t(answer ? 'variation' : 'comment')}
                outlinedLabel={answer}
                value={comment}
                write={(comment) => binding.setTexts(move, { comment })}
            />
            {step?.by === 'student' && (
                <>
                    <TextEntry
                        label={t('hint')}
                        outlinedLabel
                        compact
                        value={hint}
                        write={(hint) => binding.setTexts(move, { hint })}
                    />
                    <TextEntry
                        label={t('wrong')}
                        outlinedLabel
                        compact
                        value={wrong}
                        write={(wrong) => binding.setTexts(move, { wrong })}
                    />
                </>
            )}
        </Stack>
    );
}

function TextEntry({
    label,
    outlinedLabel,
    compact,
    value,
    write,
}: {
    label: string;
    outlinedLabel?: boolean;
    compact?: boolean;
    value: string;
    write: (text: string) => TextResult;
}) {
    const t = useTranslations('study.edit');
    const [found, setFound] = useState<UnsafeText['found']>();
    const [focused, setFocused] = useState(false);
    return (
        <TextField
            multiline
            fullWidth
            size='small'
            label={outlinedLabel ? label : undefined}
            placeholder={outlinedLabel ? undefined : label}
            value={value}
            maxRows={compact ? (focused ? 6 : 1) : undefined}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(event) => {
                const result = write(event.target.value);
                setFound(
                    !result.ok && result.error.kind === 'unsafeText'
                        ? result.error.found
                        : undefined,
                );
            }}
            error={!!found}
            helperText={found && t('unsafeText', { token: found })}
            slotProps={{
                htmlInput: { 'aria-label': label, className: BlockBoardKeyboardShortcuts },
                inputLabel: { shrink: true },
                input: { sx: { typography: 'body2', p: outlinedLabel ? 1 : '4px' } },
            }}
        />
    );
}
