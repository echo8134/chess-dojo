import { UploadFile } from '@mui/icons-material';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControlLabel,
    Stack,
    Tab,
    Tabs,
    TextField,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import {
    blankGame,
    CourseEditor,
    CourseOutline,
    EditError,
    ItemId,
    ItemSettings,
    PgnImport,
    readPgnImport,
    SectionId,
} from '../courseEditor';
import { addImportSections, SectionSizeError } from './addImportSections';
import { addMyGames } from './addMyGames';
import { useDirtyDraft } from './CommitField';
import { editErrorText, kilobytes } from './CourseNotice';
import { FieldSelect, ModeSelect, SideSelect } from './ItemSelects';
import { MyGamesReading, MyGamesTab } from './MyGamesTab';

type Source = 'paste' | 'upload' | 'mygames' | 'empty' | 'fen';
const SOURCES: Source[] = ['paste', 'upload', 'mygames', 'empty', 'fen'];

/** At most this many left-out games are named. The rest are counted. */
const NAMED_PROBLEMS = 5;

const NEW_SECTION = 'new';

/** What the chosen tab would add, or why it cannot add anything yet. */
type Reading =
    | { kind: 'none' }
    | { kind: 'reading' }
    | { kind: 'fileUnreadable' }
    | ({ kind: 'games' } & PgnImport)
    | { kind: 'invalid'; detail: string };

function fromImport(read: PgnImport): Reading {
    return read.games.length || read.problems.length
        ? { kind: 'games', ...read }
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
    const [file, setFile] = useState<{ chosen: File; reading: Reading }>();
    const [splitHeadings, setSplitHeadings] = useState(true);
    const [fen, setFen] = useState('');
    const [mode, setMode] = useState<ItemSettings['mode']>('inherit');
    const [side, setSide] = useState<ItemSettings['side']>('auto');
    const lastOpen = outline.sections.findLast((section) => !section.locked);
    const [target, setTarget] = useState<string>(lastOpen?.id ?? NEW_SECTION);
    const [sectionName, setSectionName] = useState<string>();
    const [refusal, setRefusal] = useState<EditError | SectionSizeError>();
    const [myGames, setMyGames] = useState<MyGamesReading>();
    const onMyGames = useCallback((next: MyGamesReading) => {
        setMyGames(next);
        if (next.kind !== 'games') setRefusal(undefined);
    }, []);

    useDirtyDraft(
        !!(text || fen || file || (myGames && myGames.kind !== 'none')) ||
            sectionName !== undefined ||
            target !== (lastOpen?.id ?? NEW_SECTION) ||
            mode !== 'inherit' ||
            side !== 'auto',
    );

    const pasted = useDeferredValue(text);
    const pastedReading = useMemo(
        () => (pasted.trim() ? fromImport(readPgnImport(pasted)) : { kind: 'none' as const }),
        [pasted],
    );

    let reading: Reading;
    switch (source) {
        case 'paste':
            reading = pasted === text ? pastedReading : { kind: 'none' };
            break;
        case 'upload':
            reading = file?.reading ?? { kind: 'none' };
            break;
        case 'mygames':
            reading =
                myGames?.kind === 'games'
                    ? {
                          kind: 'games',
                          games: [...myGames.loose, ...myGames.sections.flatMap((s) => s.games)],
                          problems: [],
                      }
                    : { kind: myGames?.kind ?? 'none' };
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
        setSplitHeadings(true);
        setSectionName(undefined);
        setFile({ chosen, reading: { kind: 'reading' } });
        let reading: Reading;
        try {
            reading = fromImport(readPgnImport(await chosen.text()));
        } catch {
            reading = { kind: 'fileUnreadable' };
        }
        setFile((current) => (current?.chosen === chosen ? { chosen, reading } : current));
    };

    const defaultSectionName =
        source === 'upload' && file
            ? (reading.kind === 'games' && reading.studyName) ||
              file.chosen.name.replace(/\.pgn$/i, '')
            : t('sectionNumber', { number: outline.sections.length + 1 });

    const sections = source === 'upload' && reading.kind === 'games' ? reading.sections : undefined;
    const groups = splitHeadings ? sections : undefined;
    const importName = sectionName?.trim() || defaultSectionName;
    const chapterCount = groups
        ? groups.reduce((count, group) => count + group.games.length, 0)
        : games.length;
    const showName = groups ? !groups[0].heading : target === NEW_SECTION;
    const myGamesTarget = source === 'mygames' && myGames?.kind === 'games' ? myGames : undefined;
    const foldersOnly = !!myGamesTarget && !myGamesTarget.loose.length;

    const tooLarge = refusal?.kind === 'tooLarge' || refusal?.kind === 'sectionSize';

    const add = () => {
        const defaults = { mode, side };
        const untitled = t('untitledChapter');
        const newSections =
            groups?.map(({ heading, games }, i) => ({
                name: heading
                    ? heading.title ||
                      t('sectionNumber', { number: outline.sections.length + i + 1 })
                    : importName,
                games,
            })) ?? (target === NEW_SECTION ? [{ name: importName, games }] : undefined);
        const result = myGamesTarget
            ? addMyGames(
                  editor,
                  myGamesTarget,
                  target === NEW_SECTION
                      ? { newSection: importName }
                      : { section: target as SectionId },
                  defaults,
                  untitled,
              )
            : newSections
              ? addImportSections(editor, newSections, defaults, untitled)
              : editor.apply({
                    type: 'addItems',
                    to: { section: target as SectionId },
                    games,
                    defaults,
                    untitled,
                });
        if (!result.ok) {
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
                    variant='scrollable'
                    scrollButtons='auto'
                    allowScrollButtonsMobile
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
                                {file?.chosen.name ?? t('add.noFile')}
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
                                    onChange={(event) => {
                                        void chooseFile(event.target.files?.[0]);
                                        event.target.value = '';
                                    }}
                                />
                            </Button>
                        </Stack>
                        {sections ? (
                            <FormControlLabel
                                control={
                                    <Checkbox
                                        checked={splitHeadings}
                                        onChange={(_, checked) => {
                                            setSplitHeadings(checked);
                                            setRefusal(undefined);
                                        }}
                                    />
                                }
                                label={t('add.startSections')}
                            />
                        ) : (
                            <Typography
                                variant='caption'
                                sx={{ color: 'text.secondary', px: 1.75 }}
                            >
                                {t('add.eachGame')}
                            </Typography>
                        )}
                    </Stack>
                )}
                {(source === 'mygames' || myGames) && (
                    <Box sx={{ display: source === 'mygames' ? undefined : 'none' }}>
                        <MyGamesTab onChange={onMyGames} />
                    </Box>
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

                {!foldersOnly && (!groups || showName) && (
                    <Stack direction='row' sx={{ gap: 2, mt: 2.5 }}>
                        {!groups && (
                            <FieldSelect
                                label={t('add.addTo')}
                                value={target}
                                choices={[
                                    ...outline.sections.map((s) => s.id as string),
                                    NEW_SECTION,
                                ]}
                                labelOf={(choice) =>
                                    choice === NEW_SECTION
                                        ? t('add.newSection')
                                        : (outline.sections.find((s) => s.id === choice)?.name ??
                                          '')
                                }
                                onChange={(choice) => {
                                    setTarget(choice);
                                    setRefusal(undefined);
                                }}
                            />
                        )}
                        {showName && (
                            <TextField
                                fullWidth
                                label={t('add.sectionName')}
                                value={sectionName ?? defaultSectionName}
                                onChange={(event) => {
                                    setSectionName(event.target.value);
                                    setRefusal(undefined);
                                }}
                            />
                        )}
                    </Stack>
                )}
                <Stack direction='row' sx={{ gap: 2, mt: 2.5 }}>
                    <ModeSelect look='field' value={mode} onChange={setMode} />
                    <SideSelect look='field' value={side} onChange={setSide} />
                </Stack>

                {refusal && (
                    <Alert
                        severity='warning'
                        variant='outlined'
                        sx={{ mt: 2.5 }}
                        data-testid={tooLarge ? 'add-too-large' : 'add-refused'}
                    >
                        {refusal.kind === 'sectionSize'
                            ? [
                                  t('add.sectionLimit', { limit: kilobytes(t, refusal.limit) }),
                                  refusal.largest.length > 0 &&
                                      t('add.largestChapters', {
                                          titles: refusal.largest.join(', '),
                                      }),
                              ]
                                  .filter(Boolean)
                                  .join(' ')
                            : editErrorText(t, refusal, outline)}
                        {tooLarge &&
                            source === 'upload' &&
                            file &&
                            ` ${t('add.fileSize', { size: kilobytes(t, file.chosen.size) })}`}
                        {tooLarge &&
                            ` ${t(source === 'mygames' ? 'add.myGames.split' : 'add.split')}`}
                    </Alert>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('cancel')}</Button>
                <Button variant='contained' disabled={games.length === 0 || tooLarge} onClick={add}>
                    {chapterCount > 0
                        ? t('add.addCount', { count: chapterCount })
                        : groups
                          ? t('add.addSections', { count: groups.length })
                          : t('add.add')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

/** How many games were read and which were left out, and why. */
function ReadLine({ reading, source }: { reading: Reading; source: Source }) {
    const t = useTranslations('study.manage.add');
    if (source === 'empty' || source === 'fen' || source === 'mygames') return null;
    if (reading.kind === 'fileUnreadable') {
        return (
            <Alert severity='warning' variant='outlined' sx={{ mt: 1.5 }}>
                {t('fileUnreadable')}
            </Alert>
        );
    }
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
