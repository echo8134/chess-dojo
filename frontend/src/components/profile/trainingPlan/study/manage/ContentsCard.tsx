import { useLightMode } from '@/style/useLightMode';
import {
    Add,
    ChevronRight,
    CreateNewFolderOutlined,
    DeleteOutlined,
    ExpandMore,
    LockOutlined,
    MoreVert,
    UploadFile,
} from '@mui/icons-material';
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    IconButton,
    ListItemText,
    Menu,
    MenuItem,
    Stack,
    TextField,
    Tooltip,
    Typography,
    useMediaQuery,
    useTheme,
} from '@mui/material';
import {
    DataGridPro,
    GRID_CHECKBOX_SELECTION_COL_DEF,
    GRID_REORDER_COL_DEF,
    GRID_TREE_DATA_GROUPING_FIELD,
    GridColDef,
    GridRenderCellParams,
    GridRowId,
    GridRowOrderChangeParams,
    GridRowParams,
    GridRowSelectionModel,
    useGridApiRef,
} from '@mui/x-data-grid-pro';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import {
    CourseEditor,
    CourseOutline,
    EditOp,
    ItemId,
    ItemView,
    SectionId,
    SectionView,
} from '../courseEditor';
import { useDirtyDraft } from './CommitField';
import { editErrorText, kilobytes } from './CourseNotice';
import { ModeSelect, SideSelect } from './ItemSelects';
import { cardColor, ManageCard } from './ManageCard';

/** One grid row: a section is a group, its items are the group's children. */
type ContentsRow =
    | { kind: 'section'; id: string; path: string[]; section: SectionView }
    | {
          kind: 'item';
          id: string;
          path: string[];
          item: ItemView;
          section: SectionView;
          /** The item's place in the whole course, as the reader numbers it. */
          number: number;
      };

// A section id and an item id come from different sources and could be equal.
const sectionRowId = (id: SectionId) => `section:${id}`;
const itemRowId = (id: ItemId) => `item:${id}`;

function rowsOf(outline: CourseOutline): ContentsRow[] {
    let number = 0;
    return outline.sections.flatMap((section): ContentsRow[] => {
        const parent = sectionRowId(section.id);
        return [
            { kind: 'section', id: parent, path: [parent], section },
            ...section.items.map((item): ContentsRow => ({
                kind: 'item',
                id: itemRowId(item.id),
                path: [parent, itemRowId(item.id)],
                item,
                section,
                number: ++number,
            })),
        ];
    });
}

const ROW_HEIGHT = 44;

export interface ContentsCardProps {
    outline: CourseOutline;
    /** The item the selected item card shows. */
    current?: ItemId;
    onSelectItem: (item: ItemId) => void;
    checked: ItemId[];
    onCheck: (items: ItemId[]) => void;
    onAddChapters: () => void;
    /** Applies an op and shows a refusal by the contents. */
    apply: CourseEditor['apply'];
}

type SectionNameEdit = Extract<EditOp, { type: 'addSection' | 'renameSection' }>;

export function ContentsCard(props: ContentsCardProps) {
    const t = useTranslations('study.manage');
    const { outline, apply, onAddChapters } = props;
    const [nameEdit, setNameEdit] = useState<SectionNameEdit>();

    if (outline.sections.length === 0) {
        return (
            <ManageCard title={t('contents.title')}>
                <Stack
                    direction='row'
                    sx={{
                        gap: 2,
                        alignItems: 'center',
                        p: 2,
                        border: 1,
                        borderStyle: 'dashed',
                        borderColor: 'divider',
                        borderRadius: 1,
                    }}
                    data-testid='contents-empty'
                >
                    <UploadFile color='action' />
                    <Typography variant='body2' sx={{ color: 'text.secondary', flexGrow: 1 }}>
                        {t('contents.empty')}
                    </Typography>
                    <Button
                        variant='outlined'
                        size='small'
                        startIcon={<Add />}
                        onClick={onAddChapters}
                    >
                        {t('contents.addChapters')}
                    </Button>
                </Stack>
            </ManageCard>
        );
    }

    return (
        <ManageCard
            title={t('contents.title')}
            sx={{ pb: 0, px: 0, '& > :first-of-type': { px: 2 } }}
            action={
                <Stack direction='row' sx={{ gap: 1 }}>
                    <Button
                        size='small'
                        startIcon={<CreateNewFolderOutlined />}
                        onClick={() =>
                            setNameEdit({
                                type: 'addSection',
                                name: t('sectionNumber', { number: outline.sections.length + 1 }),
                            })
                        }
                    >
                        {t('contents.addSection')}
                    </Button>
                    <Button size='small' startIcon={<Add />} onClick={onAddChapters}>
                        {t('contents.addChapters')}
                    </Button>
                </Stack>
            }
        >
            <SelectionBar {...props} />
            <ContentsGrid
                {...props}
                onRename={(section) =>
                    setNameEdit({ type: 'renameSection', section: section.id, name: section.name })
                }
            />
            {nameEdit && (
                <SectionNameDialog
                    edit={nameEdit}
                    onClose={() => setNameEdit(undefined)}
                    onSave={(name) => {
                        const result = apply({ ...nameEdit, name });
                        if (result.ok) return;
                        if (nameEdit.type === 'renameSection' && result.error.kind === 'tooLarge') {
                            return t('contents.renameTooLarge', {
                                size: kilobytes(t, result.error.bytes),
                                limit: kilobytes(t, result.error.limit),
                            });
                        }
                        return editErrorText(t, result.error, outline);
                    }}
                />
            )}
        </ManageCard>
    );
}

/** With items checked: set their mode or side, or delete them. */
function SelectionBar({ checked, onCheck, apply }: ContentsCardProps) {
    const t = useTranslations('study.manage');
    const [confirming, setConfirming] = useState(false);
    if (checked.length === 0) return null;
    return (
        <Stack
            direction='row'
            sx={{
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1.5,
                px: 2,
                py: 1,
                bgcolor: 'action.hover',
            }}
            data-testid='contents-selection'
        >
            <Typography variant='body2' sx={{ mr: 0.5, width: { xs: 1, sm: 'auto' } }}>
                {t('contents.selected', { count: checked.length })}
            </Typography>
            <ModeSelect
                look='action'
                sx={{ minWidth: { xs: 0, sm: 132 }, flexGrow: { xs: 1, sm: 0 } }}
                label={t('contents.setMode')}
                value=''
                onChange={(mode) =>
                    apply({ type: 'setItemSettings', items: checked, settings: { mode } })
                }
            />
            <SideSelect
                look='action'
                sx={{ minWidth: { xs: 0, sm: 132 }, flexGrow: { xs: 1, sm: 0 } }}
                label={t('contents.setSide')}
                value=''
                onChange={(side) =>
                    apply({ type: 'setItemSettings', items: checked, settings: { side } })
                }
            />
            <Box sx={{ flexGrow: 1, display: { xs: 'none', sm: 'block' } }} />
            <Button
                color='error'
                size='small'
                startIcon={<DeleteOutlined />}
                onClick={() => setConfirming(true)}
            >
                {t('contents.delete')}
            </Button>
            <Dialog open={confirming} onClose={() => setConfirming(false)}>
                <DialogTitle>{t('contents.deleteTitle', { count: checked.length })}</DialogTitle>
                <DialogContent>
                    <DialogContentText>{t('contents.deleteBody')}</DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirming(false)}>{t('cancel')}</Button>
                    <Button
                        color='error'
                        variant='contained'
                        onClick={() => {
                            setConfirming(false);
                            if (apply({ type: 'deleteItems', items: checked }).ok) onCheck([]);
                        }}
                    >
                        {t('contents.deleteConfirm')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Stack>
    );
}

function ContentsGrid({
    outline,
    current,
    onSelectItem,
    checked,
    onCheck,
    apply,
    onRename,
}: ContentsCardProps & { onRename: (section: SectionView) => void }) {
    const t = useTranslations('study.manage');
    const apiRef = useGridApiRef();
    const sectionDrop = useRef<GridRowId | undefined>(undefined);
    const light = useLightMode();
    const narrow = useMediaQuery(useTheme().breakpoints.down('sm'));
    const rows = useMemo(() => rowsOf(outline), [outline]);
    const byId = useMemo(() => new Map(rows.map((row) => [row.id as GridRowId, row])), [rows]);

    const setSettings = (item: ItemId, settings: Partial<ItemView['settings']>) =>
        apply({ type: 'setItemSettings', items: [item], settings });

    const columns: GridColDef<ContentsRow>[] = [
        {
            ...GRID_CHECKBOX_SELECTION_COL_DEF,
            renderCell: (params) =>
                params.row.kind === 'item'
                    ? GRID_CHECKBOX_SELECTION_COL_DEF.renderCell?.(params)
                    : null,
        },
        {
            ...GRID_REORDER_COL_DEF,
            width: 36,
            renderCell: (params) =>
                params.row.kind === 'item' ? GRID_REORDER_COL_DEF.renderCell?.(params) : null,
        },
        {
            field: 'number',
            headerName: '#',
            width: 56,
            sortable: false,
            renderCell: ({ row }) => (row.kind === 'item' ? row.number : null),
            cellClassName: 'contents-number',
        },
        // Holds the place of the tree's column, which the grid builds from groupingColDef. The
        // grid keeps this placeholder's width and flex.
        { field: GRID_TREE_DATA_GROUPING_FIELD, flex: 1, minWidth: 220 },
        {
            field: 'mode',
            headerName: t('mode'),
            width: 170,
            sortable: false,
            renderCell: ({ row }) =>
                row.kind === 'item' && (
                    <ModeSelect
                        look='cell'
                        value={row.item.settings.mode}
                        onChange={(mode) => setSettings(row.item.id, { mode })}
                    />
                ),
        },
        {
            field: 'side',
            headerName: t('side'),
            width: 170,
            sortable: false,
            renderCell: ({ row }) =>
                row.kind === 'item' && (
                    <SideSelect
                        look='cell'
                        value={row.item.settings.side}
                        onChange={(side) => setSettings(row.item.id, { side })}
                    />
                ),
        },
    ];

    const itemRowIds = rows.filter((row) => row.kind === 'item').map((row) => row.id);
    const selection: GridRowSelectionModel = {
        type: 'include',
        ids: new Set(checked.map(itemRowId)),
    };
    const onSelection = (model: GridRowSelectionModel) => {
        const ids =
            model.type === 'include'
                ? [...model.ids]
                : itemRowIds.filter((id) => !model.ids.has(id));
        onCheck(
            ids.flatMap((id) => {
                const row = byId.get(id);
                return row?.kind === 'item' ? [row.item.id] : [];
            }),
        );
    };

    const onMove = ({ row, targetIndex, newParent }: GridRowOrderChangeParams) => {
        const moved = byId.get(row.id as GridRowId);
        const target = newParent === null ? undefined : byId.get(newParent);
        if (moved?.kind !== 'item' || target?.kind !== 'section') {
            apiRef.current?.setRows(rows);
            return;
        }
        // A checked item drags the other checked items with it.
        const items = checked.includes(moved.item.id) ? checked : [moved.item.id];
        // The grid positions only the dragged row. The editor skips any other selected anchor.
        const before =
            sectionDrop.current === newParent
                ? undefined
                : target.section.items.filter((item) => item.id !== moved.item.id)[targetIndex]?.id;
        sectionDrop.current = undefined;
        if (!apply({ type: 'moveItems', items, to: { section: target.section.id, before } }).ok) {
            apiRef.current?.setRows(rows);
        }
    };

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 240px)' }}>
            <DataGridPro<ContentsRow>
                apiRef={apiRef}
                treeData
                rows={rows}
                columns={columns}
                columnVisibilityModel={narrow ? { mode: false, side: false, number: false } : {}}
                getTreeDataPath={(row) => row.path}
                setTreeDataPath={(path, row) => ({ ...row, path })}
                defaultGroupingExpansionDepth={-1}
                groupingColDef={{
                    headerName: t('contents.chapter'),
                    flex: 1,
                    minWidth: 210,
                    sortable: false,
                    colSpan: (_value, row) => (row.kind === 'section' ? 3 : 1),
                    renderCell: (params) =>
                        params.row.kind === 'section' ? (
                            <SectionHeader
                                params={params}
                                onToggle={(expanded) =>
                                    apiRef.current?.setRowChildrenExpansion(params.id, expanded)
                                }
                                section={params.row.section}
                                outline={outline}
                                apply={apply}
                                onRename={onRename}
                            />
                        ) : (
                            <Box
                                sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    height: 1,
                                    minWidth: 0,
                                }}
                            >
                                <Typography variant='body2' noWrap>
                                    {params.row.item.title}
                                </Typography>
                            </Box>
                        ),
                }}
                checkboxSelection
                disableRowSelectionOnClick
                isRowSelectable={({ row }) => row.kind === 'item'}
                rowSelectionPropagation={{ parents: false, descendants: false }}
                rowSelectionModel={selection}
                onRowSelectionModelChange={onSelection}
                rowReordering
                isRowReorderable={({ row }) =>
                    (row as ContentsRow).kind === 'item' && !(row as ContentsRow).section.locked
                }
                isValidRowReorder={({ targetNode, dropPosition }) => {
                    const target = byId.get(targetNode.id);
                    // rowOrderChange reports index zero for both a header and its first child.
                    sectionDrop.current = dropPosition === 'inside' ? targetNode.id : undefined;
                    if (!target || target.section.locked) return false;
                    // An item lands between items, or at the end of a section dropped onto.
                    return target.kind === 'item'
                        ? dropPosition !== 'inside'
                        : dropPosition === 'inside';
                }}
                onRowOrderChange={onMove}
                onRowClick={({ row }: GridRowParams<ContentsRow>) =>
                    row.kind === 'item' && onSelectItem(row.item.id)
                }
                getRowClassName={({ row }) =>
                    row.kind === 'section'
                        ? 'contents-section'
                        : row.item.id === current
                          ? 'contents-current'
                          : ''
                }
                rowHeight={ROW_HEIGHT}
                columnHeaderHeight={ROW_HEIGHT}
                hideFooter
                disableColumnMenu
                disableColumnResize
                disableColumnReorder
                sx={{
                    border: 0,
                    borderRadius: 0,
                    '--DataGrid-t-header-background-base': cardColor(light),
                    '& .MuiDataGrid-columnHeaderTitle': { color: 'text.secondary' },
                    '& .MuiDataGrid-columnSeparator': { display: 'none' },
                    '& .contents-section': { bgcolor: 'action.hover' },
                    '& .contents-current': { bgcolor: 'action.selected' },
                    '& .contents-number': { color: 'text.secondary' },
                    '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within': {
                        outline: 'none',
                    },
                }}
            />
        </Box>
    );
}

/** A section's row: open and close it, its name and count, why it is locked, and its actions. */
function SectionHeader({
    params,
    onToggle,
    section,
    outline,
    apply,
    onRename,
}: {
    params: GridRenderCellParams<ContentsRow>;
    onToggle: (expanded: boolean) => void;
    section: SectionView;
    outline: CourseOutline;
    apply: CourseEditor['apply'];
    onRename: (section: SectionView) => void;
}) {
    const t = useTranslations('study.manage');
    const [menu, setMenu] = useState<HTMLElement>();
    const [deleting, setDeleting] = useState(false);
    const node = params.rowNode;
    const expanded = node.type === 'group' && node.childrenExpanded;
    const index = outline.sections.findIndex((s) => s.id === section.id);
    const name = section.name || t('contents.unnamedSection');

    const move = (before: SectionView | undefined) => {
        setMenu(undefined);
        apply({ type: 'moveSection', section: section.id, before: before?.id });
    };
    const remove = () => {
        setDeleting(false);
        apply({ type: 'deleteSection', section: section.id });
    };

    return (
        <Stack
            direction='row'
            sx={{ alignItems: 'center', gap: 1, width: 1, height: 1, minWidth: 0 }}
        >
            {node.type === 'group' ? (
                <IconButton
                    size='small'
                    sx={{ ml: -1 }}
                    aria-label={
                        expanded ? t('contents.collapse', { name }) : t('contents.expand', { name })
                    }
                    aria-expanded={expanded}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggle(!expanded);
                    }}
                >
                    {expanded ? <ExpandMore fontSize='small' /> : <ChevronRight fontSize='small' />}
                </IconButton>
            ) : (
                <Box sx={{ width: 26, ml: -1, flexShrink: 0 }} />
            )}
            <Typography variant='body2' sx={{ fontWeight: 500 }} noWrap>
                {name}
            </Typography>
            <Typography variant='body2' sx={{ color: 'text.secondary', flexShrink: 0 }}>
                {t('contents.count', { count: section.items.length })}
            </Typography>
            {section.locked && (
                <Tooltip title={t('contents.lockedWhy')}>
                    <Stack
                        direction='row'
                        sx={{ alignItems: 'center', gap: 0.5, flexShrink: 0 }}
                        data-testid='section-locked'
                    >
                        <LockOutlined fontSize='small' color='action' />
                        <Typography variant='caption' sx={{ color: 'text.secondary' }}>
                            {t('contents.locked')}
                        </Typography>
                    </Stack>
                </Tooltip>
            )}
            <Box sx={{ flexGrow: 1 }} />
            <IconButton
                size='small'
                aria-label={t('contents.sectionActions', { name })}
                onClick={(event) => {
                    event.stopPropagation();
                    setMenu(event.currentTarget);
                }}
            >
                <MoreVert fontSize='small' />
            </IconButton>
            <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(undefined)}>
                <MenuItem
                    onClick={() => {
                        setMenu(undefined);
                        onRename(section);
                    }}
                >
                    {t('contents.rename')}
                </MenuItem>
                <MenuItem disabled={index <= 0} onClick={() => move(outline.sections[index - 1])}>
                    {t('contents.moveUp')}
                </MenuItem>
                <MenuItem
                    disabled={index >= outline.sections.length - 1}
                    onClick={() => move(outline.sections[index + 2])}
                >
                    {t('contents.moveDown')}
                </MenuItem>
                <MenuItem
                    disabled={section.locked}
                    onClick={() => {
                        setMenu(undefined);
                        if (section.items.length === 0) remove();
                        else setDeleting(true);
                    }}
                >
                    <ListItemText
                        primary={t('contents.deleteSection')}
                        secondary={section.locked ? t('contents.lockedShort') : undefined}
                    />
                </MenuItem>
            </Menu>
            <Dialog open={deleting} onClose={() => setDeleting(false)}>
                <DialogTitle>{t('contents.deleteSectionTitle', { name })}</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        {t('contents.deleteSectionBody', { count: section.items.length })}
                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDeleting(false)}>{t('cancel')}</Button>
                    <Button color='error' variant='contained' onClick={remove}>
                        {t('contents.deleteConfirm')}
                    </Button>
                </DialogActions>
            </Dialog>
        </Stack>
    );
}

function SectionNameDialog({
    edit,
    onClose,
    onSave,
}: {
    edit: SectionNameEdit;
    onClose: () => void;
    onSave: (name: string) => string | undefined;
}) {
    const t = useTranslations('study.manage');
    const [name, setName] = useState(edit.name);
    const [failure, setFailure] = useState<string>();
    useDirtyDraft(name !== edit.name);
    const save = () => {
        const sectionName = name.trim() || edit.name;
        if (edit.type === 'addSection' || sectionName !== edit.name) {
            const error = onSave(sectionName);
            if (error) {
                setFailure(error);
                return;
            }
        }
        onClose();
    };
    return (
        <Dialog open onClose={onClose} fullWidth maxWidth='xs'>
            <DialogTitle>
                {t(edit.type === 'addSection' ? 'contents.addSection' : 'contents.renameTitle')}
            </DialogTitle>
            <DialogContent>
                <TextField
                    autoFocus
                    fullWidth
                    label={t('contents.sectionName')}
                    value={name}
                    onChange={(event) => {
                        setName(event.target.value);
                        setFailure(undefined);
                    }}
                    onKeyDown={(event) => event.key === 'Enter' && save()}
                    sx={{ mt: 1 }}
                />
                {failure && (
                    <Alert severity='warning' variant='outlined' sx={{ mt: 2 }}>
                        {failure}
                    </Alert>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('cancel')}</Button>
                <Button variant='contained' onClick={save}>
                    {t('contents.save')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
