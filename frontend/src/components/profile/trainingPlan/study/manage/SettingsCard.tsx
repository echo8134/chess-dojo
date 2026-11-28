import { Divider, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import {
    Audience,
    COURSE_KINDS,
    CourseEditor,
    CourseKind,
    CourseOutline,
    ITEM_MODES,
    ItemMode,
} from '../courseEditor';
import { DeleteCourseButton, DeleteResult } from './DeleteCourseButton';
import { FieldSelect } from './ItemSelects';
import { ManageCard } from './ManageCard';

const AUDIENCES: Audience[] = ['editors', 'members'];

export interface SettingsCardProps {
    apply: CourseEditor['apply'];
    outline: CourseOutline;
    /** Present only where the member may delete the course: their own stored course. */
    onDelete?: () => Promise<DeleteResult>;
    onDeleted: () => void;
}

export function SettingsCard({ apply, outline, onDelete, onDeleted }: SettingsCardProps) {
    const t = useTranslations('study.manage');
    const { settings, family } = outline;
    const items = outline.sections.reduce((n, section) => n + section.items.length, 0);

    return (
        <ManageCard title={t('settings.title')}>
            <Stack sx={{ gap: 2.5 }}>
                <FieldSelect<CourseKind>
                    label={t('settings.kind')}
                    value={settings.kind ?? ''}
                    choices={[...COURSE_KINDS]}
                    labelOf={(kind) => t(`kinds.${kind}`)}
                    onChange={(kind) => apply({ type: 'setCourseSettings', settings: { kind } })}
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
                            apply({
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
                        apply({ type: 'setCourseSettings', settings: { audience } })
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
                        <DeleteCourseButton
                            name={settings.name}
                            chapters={items}
                            label={t('settings.delete')}
                            variant='outlined'
                            onDelete={onDelete}
                            onDeleted={onDeleted}
                        />
                    </Stack>
                </>
            )}
        </ManageCard>
    );
}
