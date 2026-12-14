import { dojoCohorts } from '@/database/user';
import { FormControl, InputLabel, MenuItem, Select, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

export interface CohortSwitchProps {
    cohorts: string[];
    value: string;
    /** Selecting another cohort opens browse mode. */
    own: string;
    onChange: (cohort: string) => void;
}

/** The page owns the selection so each visit starts with the member's cohort. */
export function CohortSwitch({ cohorts, value, own, onChange }: CohortSwitchProps) {
    const t = useTranslations('study.overview');
    // Keep the member's cohort in the list so they can switch back even if it has no studies.
    const listed = dojoCohorts.filter((c) => c === own || c === value || cohorts.includes(c));
    const options = listed.includes(value) ? listed : [value, ...listed];
    return (
        <Stack direction='row' sx={{ gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            {value !== own && (
                <Typography
                    variant='body2'
                    sx={{ color: 'text.secondary' }}
                    data-testid='reader-viewing-other'
                >
                    {t('viewingOther', { cohort: value })}
                </Typography>
            )}
            <FormControl size='small' sx={{ minWidth: 160 }}>
                <InputLabel id='reader-cohort-switch-label'>{t('cohortSwitch')}</InputLabel>
                <Select
                    labelId='reader-cohort-switch-label'
                    label={t('cohortSwitch')}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    inputProps={{ 'data-testid': 'reader-cohort-switch' }}
                >
                    {options.map((cohort) => (
                        <MenuItem key={cohort} value={cohort}>
                            {cohort === own ? t('ownCohort', { cohort }) : cohort}
                        </MenuItem>
                    ))}
                </Select>
            </FormControl>
        </Stack>
    );
}
