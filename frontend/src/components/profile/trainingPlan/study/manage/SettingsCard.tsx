import { ChevronRight } from '@mui/icons-material';
import {
    ButtonBase,
    Checkbox,
    Divider,
    FormControl,
    FormControlLabel,
    FormGroup,
    FormHelperText,
    Stack,
    Switch,
    Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import {
    Audience,
    COURSE_KINDS,
    CourseEditor,
    CourseKind,
    CourseOutline,
    DEFAULT_OFFERED_MODES,
    ITEM_MODES,
    ItemMode,
    OFFERED_MODES,
    OfferedMode,
} from '../courseEditor';
import { hasDefaultOfferedModes, type CourseAdvancedSettings } from './courseAdvancedSettings';
import { CourseCoverField } from './CourseCoverField';
import { DeleteCourseButton, DeleteResult } from './DeleteCourseButton';
import { FieldSelect } from './ItemSelects';
import { ManageCard } from './ManageCard';

const AUDIENCES: Audience[] = ['editors', 'members'];

/**
 * The deployed server accepts only these modes in a course's list. Offer the others here once
 * courseService/set accepts them in every environment.
 */
const COURSE_MODES = ['read', 'solve', 'book'] as const satisfies readonly OfferedMode[];

export interface SettingsCardProps {
    advancedSettings: CourseAdvancedSettings;
    apply: CourseEditor['apply'];
    outline: CourseOutline;
    onMilestones: () => void;
    setCover?: CourseEditor['setCover'];
    /** Only owners of saved courses can delete them here. */
    onDelete?: () => Promise<DeleteResult>;
    onDeleted: () => void;
}

export function SettingsCard({
    advancedSettings: { shows },
    apply,
    outline,
    setCover,
    onMilestones,
    onDelete,
    onDeleted,
}: SettingsCardProps) {
    const t = useTranslations('study.manage');
    const { settings, family } = outline;
    const storedModes = settings.offeredModes ?? DEFAULT_OFFERED_MODES;
    const offeredModes = COURSE_MODES.filter((mode) => storedModes.includes(mode));
    const practice = offeredModes.includes('solve');
    const modeChoice = offeredModes.includes('book')
        ? 'withBook'
        : offeredModes.includes('read')
          ? practice
              ? 'both'
              : 'read'
          : practice
            ? 'solve'
            : 'own';
    const items = outline.sections.reduce((n, section) => n + section.items.length, 0);

    function setModeOffered(mode: OfferedMode, checked: boolean) {
        // Keep a stored mode that this card does not show.
        const selected = OFFERED_MODES.filter((choice) =>
            choice === mode ? checked : storedModes.includes(choice),
        );
        apply({
            type: 'setCourseSettings',
            settings: { offeredModes: hasDefaultOfferedModes(selected) ? undefined : selected },
        });
    }

    return (
        <ManageCard title={t('settings.title')}>
            <Stack sx={{ gap: 2.5 }}>
                {setCover && (
                    <CourseCoverField
                        coverUrl={outline.coverUrl}
                        kind={settings.kind}
                        setCover={setCover}
                    />
                )}
                {shows('milestones') && (
                    <ButtonBase
                        aria-label={t('milestones.setting', {
                            mode: t(`milestones.${settings.milestoneMode ?? 'off'}`),
                        })}
                        onClick={onMilestones}
                        sx={{
                            minHeight: 44,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            textAlign: 'left',
                            gap: 1,
                        }}
                    >
                        <Typography variant='body2'>{t('milestones.tab')}</Typography>
                        <Stack
                            direction='row'
                            sx={{ alignItems: 'center', color: 'primary.main', gap: 0.5 }}
                        >
                            <Typography variant='body2'>
                                {t(`milestones.${settings.milestoneMode ?? 'off'}`)}
                            </Typography>
                            <ChevronRight fontSize='small' />
                        </Stack>
                    </ButtonBase>
                )}
                {shows('kind') && (
                    <FieldSelect<CourseKind | 'none'>
                        label={t('settings.kind')}
                        value={settings.kind ?? 'none'}
                        choices={['none', ...COURSE_KINDS]}
                        labelOf={(kind) => t(`kinds.${kind}`)}
                        onChange={(kind) =>
                            apply({
                                type: 'setCourseSettings',
                                settings: { kind: kind === 'none' ? undefined : kind },
                            })
                        }
                    />
                )}
                {shows('defaultMode') && (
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
                                        defaultMode:
                                            defaultMode === 'auto' ? undefined : defaultMode,
                                    },
                                })
                            }
                        />
                        <Typography variant='caption' sx={{ color: 'text.secondary', px: 1.75 }}>
                            {!settings.defaultMode && t('settings.automaticHelper') + ' '}
                            {t('settings.defaultModeHelper')}
                        </Typography>
                    </Stack>
                )}
                {shows('offeredModes') && (
                    <FormControl
                        component='fieldset'
                        aria-label={t('settings.offeredModes')}
                        aria-describedby='offered-modes-help'
                    >
                        <FormControlLabel
                            label={t('settings.studentsCanSwitchModes')}
                            control={
                                <Switch
                                    checked={storedModes.length > 0}
                                    slotProps={{
                                        input: { 'aria-describedby': 'offered-modes-help' },
                                    }}
                                    onChange={(_, checked) =>
                                        apply({
                                            type: 'setCourseSettings',
                                            settings: { offeredModes: checked ? undefined : [] },
                                        })
                                    }
                                />
                            }
                        />
                        {storedModes.length > 0 && (
                            <FormGroup row>
                                {COURSE_MODES.map((mode) => (
                                    <FormControlLabel
                                        key={mode}
                                        label={t(`modes.${mode}`)}
                                        control={
                                            <Checkbox
                                                checked={offeredModes.includes(mode)}
                                                onChange={(_, checked) =>
                                                    setModeOffered(mode, checked)
                                                }
                                            />
                                        }
                                    />
                                ))}
                            </FormGroup>
                        )}
                        <FormHelperText id='offered-modes-help'>
                            {t(`settings.offeredModesHelp.${modeChoice}`)}
                        </FormHelperText>
                    </FormControl>
                )}
                <FieldSelect<Audience>
                    label={t('settings.audience')}
                    value={settings.audience}
                    choices={AUDIENCES}
                    labelOf={(audience) => t(`audiences.${family}.${audience}`)}
                    onChange={(audience) =>
                        apply({ type: 'setCourseSettings', settings: { audience } })
                    }
                />
                {shows('allowExport') && (
                    <FormControl>
                        <FormControlLabel
                            label={t('settings.allowExport')}
                            control={
                                <Switch
                                    checked={settings.allowExport}
                                    slotProps={{
                                        input: { 'aria-describedby': 'allow-export-help' },
                                    }}
                                    onChange={(_, allowExport) =>
                                        apply({
                                            type: 'setCourseSettings',
                                            settings: { allowExport },
                                        })
                                    }
                                />
                            }
                        />
                        <FormHelperText id='allow-export-help'>
                            {t(
                                settings.allowExport
                                    ? 'settings.exportEnabled'
                                    : 'settings.exportDisabled',
                            )}
                        </FormHelperText>
                    </FormControl>
                )}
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
