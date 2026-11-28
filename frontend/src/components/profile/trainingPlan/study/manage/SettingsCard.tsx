import { DeleteOutlined } from '@mui/icons-material';
import {
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Divider,
    Stack,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
    Audience,
    COURSE_KINDS,
    CourseEditor,
    CourseKind,
    CourseOutline,
    ITEM_MODES,
    ItemMode,
} from '../courseEditor';
import { FieldSelect } from './ItemSelects';
import { ManageCard } from './ManageCard';

const AUDIENCES: Audience[] = ['editors', 'members'];

export interface SettingsCardProps {
    editor: CourseEditor;
    outline: CourseOutline;
    /** Present only where the member may delete the course: their own stored course. */
    onDelete?: () => Promise<boolean>;
}

export function SettingsCard({ editor, outline, onDelete }: SettingsCardProps) {
    const t = useTranslations('study.manage');
    const { settings, family } = outline;
    const [confirming, setConfirming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const items = outline.sections.reduce((n, section) => n + section.items.length, 0);

    return (
        <ManageCard title={t('settings.title')}>
            <Stack sx={{ gap: 2.5 }}>
                <FieldSelect<CourseKind>
                    label={t('settings.kind')}
                    value={settings.kind ?? ''}
                    choices={[...COURSE_KINDS]}
                    labelOf={(kind) => t(`kinds.${kind}`)}
                    onChange={(kind) =>
                        editor.apply({ type: 'setCourseSettings', settings: { kind } })
                    }
                />
                <Stack sx={{ gap: 0.5 }}>
                    <FieldSelect<ItemMode | 'auto'>
                        label={t('settings.defaultMode')}
                        value={settings.defaultMode ?? 'auto'}
                        choices={['auto', ...ITEM_MODES]}
                        labelOf={(mode) =>
                            mode === 'auto' ? t('settings.automatic') : t(`modes.${mode}`)
                        }
                        onChange={(defaultMode) =>
                            editor.apply({
                                type: 'setCourseSettings',
                                settings: {
                                    defaultMode: defaultMode === 'auto' ? undefined : defaultMode,
                                },
                            })
                        }
                    />
                    <Typography variant='caption' sx={{ color: 'text.secondary', px: 1.75 }}>
                        {!settings.defaultMode && t('settings.automaticHelper') + ' '}
                        {t('settings.defaultModeHelper')}
                    </Typography>
                </Stack>
                <FieldSelect<Audience>
                    label={t('settings.audience')}
                    value={settings.audience}
                    choices={AUDIENCES}
                    labelOf={(audience) => t(`audiences.${family}.${audience}`)}
                    onChange={(audience) =>
                        editor.apply({ type: 'setCourseSettings', settings: { audience } })
                    }
                />
            </Stack>

            {onDelete && (
                <>
                    <Divider sx={{ my: 2.5 }} />
                    <Stack sx={{ gap: 1.5, alignItems: 'flex-start' }}>
                        <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                            {t('settings.deleteHint')}
                        </Typography>
                        <Button
                            color='error'
                            variant='outlined'
                            size='small'
                            startIcon={<DeleteOutlined />}
                            onClick={() => setConfirming(true)}
                        >
                            {t('settings.delete')}
                        </Button>
                    </Stack>
                    <Dialog open={confirming} onClose={() => setConfirming(false)}>
                        <DialogTitle>
                            {t('settings.deleteTitle', { name: settings.name || t('untitled') })}
                        </DialogTitle>
                        <DialogContent>
                            <DialogContentText>
                                {t('settings.deleteBody', { count: items })}
                            </DialogContentText>
                        </DialogContent>
                        <DialogActions>
                            <Button onClick={() => setConfirming(false)}>{t('cancel')}</Button>
                            <Button
                                color='error'
                                variant='contained'
                                disabled={deleting}
                                onClick={() => {
                                    setDeleting(true);
                                    void onDelete().then((deleted) => {
                                        setDeleting(false);
                                        if (!deleted) setConfirming(false);
                                    });
                                }}
                            >
                                {t('settings.deleteConfirm')}
                            </Button>
                        </DialogActions>
                    </Dialog>
                </>
            )}
        </ManageCard>
    );
}
