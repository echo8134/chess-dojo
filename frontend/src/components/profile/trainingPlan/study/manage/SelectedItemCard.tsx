import { Edit } from '@mui/icons-material';
import { Stack } from '@mui/material';
import { useTranslations } from 'next-intl';
import { CourseEditor, ItemView } from '../courseEditor';
import { CommitField } from './CommitField';
import { ModeSelect, SideSelect } from './ItemSelects';
import { LinkButton } from './LinkButton';
import { ManageCard } from './ManageCard';

export interface SelectedItemCardProps {
    editor: CourseEditor;
    item: ItemView;
    /** The reader's address of the course. Absent until the server holds the course. */
    readerHref?: string;
}

export function SelectedItemCard({ editor, item, readerHref }: SelectedItemCardProps) {
    const t = useTranslations('study.manage');
    return (
        <ManageCard title={t('selected.title')} data-testid='selected-item'>
            <Stack sx={{ gap: 2.5 }}>
                <CommitField
                    label={t('selected.name')}
                    value={item.title}
                    onCommit={(title) => editor.apply({ type: 'renameItem', item: item.id, title })}
                    fullWidth
                />
                <Stack direction='row' sx={{ gap: 1 }}>
                    <ModeSelect
                        look='field'
                        value={item.settings.mode}
                        onChange={(mode) =>
                            editor.apply({
                                type: 'setItemSettings',
                                items: [item.id],
                                settings: { mode },
                            })
                        }
                    />
                    <SideSelect
                        look='field'
                        value={item.settings.side}
                        onChange={(side) =>
                            editor.apply({
                                type: 'setItemSettings',
                                items: [item.id],
                                settings: { side },
                            })
                        }
                    />
                </Stack>
                <LinkButton
                    href={readerHref && `${readerHref}?item=${encodeURIComponent(item.key)}`}
                    variant='outlined'
                    startIcon={<Edit />}
                    sx={{ alignSelf: 'flex-start' }}
                >
                    {t('selected.editMoves')}
                </LinkButton>
            </Stack>
        </ManageCard>
    );
}
