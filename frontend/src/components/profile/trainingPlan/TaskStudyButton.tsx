import { Link } from '@/components/navigation/Link';
import { CustomTask, hasMaterial, Requirement } from '@/database/requirement';
import { MenuBookOutlined } from '@mui/icons-material';
import { Box, Button } from '@mui/material';
import { useTranslations } from 'next-intl';

export function TaskStudyButton({
    task,
    placement,
    disabled,
}: {
    task: Requirement | CustomTask;
    placement: 'row' | 'card' | 'dialog';
    disabled?: boolean;
}) {
    const t = useTranslations('profile.trainingPlan.taskDialog');
    if (!hasMaterial(task)) return null;

    const label = t('study');
    const compact = placement === 'row';
    return (
        <Button
            {...(disabled
                ? { disabled }
                : { component: Link, href: `/study/${task.id}`, underline: 'none' })}
            aria-label={label}
            variant='outlined'
            size={placement === 'dialog' ? 'medium' : 'small'}
            data-testid={placement === 'dialog' ? 'task-study-button' : undefined}
            sx={{
                textTransform: 'none',
                flexShrink: 0,
                gap: 0.75,
                ...(compact && { minWidth: { xs: 32, sm: 64 }, px: { xs: 0.5, sm: 1 } }),
            }}
        >
            <MenuBookOutlined fontSize='small' />
            <Box
                component='span'
                sx={{ display: compact ? { xs: 'none', sm: 'inline' } : 'inline' }}
            >
                {label}
            </Box>
        </Button>
    );
}
