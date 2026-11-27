import { UploadFile } from '@mui/icons-material';
import {
    Alert,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Stack,
    Tab,
    Tabs,
    TextField,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useMemo, useState } from 'react';
import {
    blankGame,
    CourseEditor,
    CourseOutline,
    EditError,
    ImportProblem,
    ItemId,
    ItemSettings,
    NewGame,
    PgnImport,
    readPgnImport,
    SectionId,
} from '../courseEditor';
import { editErrorText } from './CourseNotice';
import { FieldSelect, ModeSelect, SideSelect } from './ItemSelects';

type Source = 'paste' | 'upload' | 'empty' | 'fen';
const SOURCES: Source[] = ['paste', 'upload', 'empty', 'fen'];

/** At most this many left-out games are named. The rest are counted. */
const NAMED_PROBLEMS = 5;

const NEW_SECTION = 'new';

/** What the chosen tab would add, or why it cannot add anything yet. */
type Reading =
    | { kind: 'none' }
    | { kind: 'reading' }
    | { kind: 'games'; games: NewGame[]; problems: ImportProblem[] }
    | { kind: 'invalid'; detail: string };

function fromImport(read: PgnImport): Reading {
    return read.games.length || read.problems.length
        ? { kind: 'games', games: read.games, problems: read.problems }
        : { kind: 'none' };
}

export interface AddChaptersDialogProps {
    editor: CourseEditor;
    outline: CourseOutline;
    onClose: () => void;
    onAdded: (items: ItemId[]) => void;
}

export function AddChaptersDialog({ editor, outline, onClose, onAdded }: AddChaptersDialogProps) {
    const t = useTranslations('study.manage');
    const [source, setSource] = useState<Source>('paste');
    const [text, setText] = useState('');
    const [file, setFile] = useState<{ name: string; reading: Reading }>();
    const [fen, setFen] = useState('');
    const [mode, setMode] = useState<ItemSettings['mode']>('inherit');
    const [side, setSide] = useState<ItemSettings['side']>('auto');
    const lastOpen = outline.sections.findLast((section) => !section.locked);
    const [target, setTarget] = useState<string>(lastOpen?.id ?? NEW_SECTION);
    const [sectionName, setSectionName] = useState<string>();
    const [refusal, setRefusal] = useState<EditError>();

    const pasted = useDeferredValue(text);
    const pastedReading = useMemo(
        () => (pasted.trim() ? fromImport(readPgnImport(pasted)) : { kind: 'none' as const }),
        [pasted],
    );

    let reading: Reading;
    switch (source) {
        case 'paste':
            reading = pastedReading;
            break;
        case 'upload':
            reading = file?.reading ?? { kind: 'none' };
            break;
        case 'empty': {
            const blank = blankGame();
            reading = blank.ok
                ? { kind: 'games', games: [blank.game], problems: [] }
                : { kind: 'invalid', detail: blank.detail };
            break;
        }
        case 'fen': {
            const blank = fen.trim() ? blankGame(fen.trim()) : undefined;
            reading = !blank
                ? { kind: 'none' }
                : blank.ok
                  ? { kind: 'games', games: [blank.game], problems: [] }
                  : { kind: 'invalid', detail: blank.detail };
            break;
        }
    }
    const games = reading.kind === 'games' ? reading.games : [];

    const chooseFile = async (chosen: File | undefined) => {
        if (!chosen) return;
        setRefusal(undefined);
        setFile({ name: chosen.name, reading: { kind: 'reading' } });
        const content = await chosen.text();
        setFile({ name: chosen.name, reading: fromImport(readPgnImport(content)) });
    };

    const defaultSectionName =
        source === 'upload' && file
            ? file.name.replace(/\.pgn$/i, '')
            : t('sectionNumber', { number: outline.sections.length + 1 });

    const add = () => {
        let section = target as SectionId;
        let created: SectionId | undefined;
        if (target === NEW_SECTION) {
            const result = editor.apply({
                type: 'addSection',
                name: (sectionName ?? defaultSectionName).trim() || defaultSectionName,
            });
            if (!result.ok || !result.created.section) {
                setRefusal(result.ok ? undefined : result.error);
                return;
            }
            section = created = result.created.section;
        }
        const result = editor.apply({
            type: 'addItems',
            to: { section },
            games,
            defaults: { mode, side },
            untitled: t('untitledChapter'),
        });
        if (!result.ok) {
            // The new section was only made to hold these games.
            if (created) editor.apply({ type: 'deleteSection', section: created });
            setRefusal(result.error);
            return;
        }
        onAdded(result.created.items);
        onClose();
    };

    return (
        <Dialog open onClose={onClose} fullWidth maxWidth='sm'>
            <DialogTitle>{t('add.title')}</DialogTitle>
            <DialogContent>
                <Tabs
                    value={source}
                    onChange={(_, value: Source) => {
                        setSource(value);
                        setRefusal(undefined);
                    }}
                    sx={{ mb: 2.5 }}
                >
                    {SOURCES.map((value) => (
                        <Tab key={value} value={value} label={t(`add.tabs.${value}`)} />
                    ))}
                </Tabs>

                {source === 'paste' && (
                    <TextField
                        multiline
                        minRows={8}
                        maxRows={14}
                        fullWidth
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value);
                            setRefusal(undefined);
                        }}
                        placeholder={t('add.pastePlaceholder')}
                        helperText={t('add.eachGame')}
                        slotProps={{ htmlInput: { 'aria-label': t('add.pgn') } }}
                    />
                )}
                {source === 'upload' && (
                    <Stack sx={{ gap: 1 }}>
                        <Stack
                            direction='row'
                            sx={{
                                alignItems: 'center',
                                gap: 2,
                                p: 2,
                                border: 1,
                                borderStyle: 'dashed',
                                borderColor: 'divider',
                                borderRadius: 1,
                            }}
                        >
                            <UploadFile color='action' />
                            <Typography
                                variant='body2'
                                sx={{ color: 'text.secondary', flexGrow: 1, minWidth: 0 }}
                                noWrap
                            >
                                {file?.name ?? t('add.noFile')}
                            </Typography>
                            <Button
                                variant='outlined'
                                size='small'
                                component='label'
                                sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                            >
                                {t('add.chooseFile')}
                                <input
                                    hidden
                                    type='file'
                                    accept='.pgn,application/x-chess-pgn,text/plain'
                                    data-testid='add-file'
                                    onChange={(event) => void chooseFile(event.target.files?.[0])}
                                />
                            </Button>
                        </Stack>
                        <Typography variant='caption' sx={{ color: 'text.secondary', px: 1.75 }}>
                            {t('add.eachGame')}
                        </Typography>
                    </Stack>
                )}
                {source === 'empty' && (
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        {t('add.emptyBoard')}
                    </Typography>
                )}
                {source === 'fen' && (
                    <TextField
                        fullWidth
                        label={t('add.fen')}
                        value={fen}
                        onChange={(event) => setFen(event.target.value)}
                        error={reading.kind === 'invalid'}
                        helperText={
                            reading.kind === 'invalid' ? t('add.badFen') : t('add.fenHelper')
                        }
                    />
                )}

                <ReadLine reading={reading} source={source} />

                <Stack direction='row' sx={{ gap: 2, mt: 2.5 }}>
                    <FieldSelect
                        label={t('add.addTo')}
                        value={target}
                        choices={[...outline.sections.map((s) => s.id as string), NEW_SECTION]}
                        labelOf={(choice) =>
                            choice === NEW_SECTION
                                ? t('add.newSection')
                                : (outline.sections.find((s) => s.id === choice)?.name ?? '')
                        }
                        onChange={(choice) => {
                            setTarget(choice);
                            setRefusal(undefined);
                        }}
                    />
                    {target === NEW_SECTION && (
                        <TextField
                            fullWidth
                            label={t('add.sectionName')}
                            value={sectionName ?? defaultSectionName}
                            onChange={(event) => setSectionName(event.target.value)}
                        />
                    )}
                </Stack>
                <Stack direction='row' sx={{ gap: 2, mt: 2.5 }}>
                    <ModeSelect look='field' value={mode} onChange={setMode} />
                    <SideSelect look='field' value={side} onChange={setSide} />
                </Stack>

                {refusal && (
                    <Alert
                        severity='warning'
                        variant='outlined'
                        sx={{ mt: 2.5 }}
                        data-testid={refusal.kind === 'tooLarge' ? 'add-too-large' : 'add-refused'}
                    >
                        {editErrorText(t, refusal, outline)}
                        {refusal.kind === 'tooLarge' && ` ${t('add.split')}`}
                    </Alert>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('cancel')}</Button>
                <Button
                    variant='contained'
                    // A file that does not fit stays refused until another one is chosen.
                    disabled={games.length === 0 || refusal?.kind === 'tooLarge'}
                    onClick={add}
                >
                    {games.length > 0 ? t('add.addCount', { count: games.length }) : t('add.add')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

/** How many games were read and which were left out, and why. */
function ReadLine({ reading, source }: { reading: Reading; source: Source }) {
    const t = useTranslations('study.manage.add');
    if (source === 'empty' || source === 'fen') return null;
    if (reading.kind === 'reading') {
        return (
            <Typography variant='body2' sx={{ mt: 1.5 }} data-testid='add-read-line'>
                {t('reading')}
            </Typography>
        );
    }
    if (reading.kind !== 'games') return null;
    const named = reading.problems
        .slice(0, NAMED_PROBLEMS)
        .map((problem) =>
            problem.kind === 'cutShort'
                ? t('cutShort', { game: problem.game, count: problem.readMoves })
                : t('unreadable', { game: problem.game }),
        );
    const more = reading.problems.length - named.length;
    return (
        <Typography
            variant='body2'
            sx={{ mt: 1.5, color: reading.problems.length ? 'warning.main' : 'text.secondary' }}
            data-testid='add-read-line'
        >
            {[
                t('read', { count: reading.games.length }),
                ...named,
                more > 0 ? t('moreLeftOut', { count: more }) : '',
            ]
                .filter(Boolean)
                .join(' ')}
        </Typography>
    );
}
