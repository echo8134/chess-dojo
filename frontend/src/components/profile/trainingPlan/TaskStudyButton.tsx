import { Link } from '@/components/navigation/Link';
import { CustomTask, hasMaterial, Requirement } from '@/database/requirement';
import { MenuBookOutlined } from '@mui/icons-material';
import { Button, IconButton, Tooltip } from '@mui/material';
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
    const link = disabled
        ? { disabled }
        : { component: Link, href: `/study/${task.id}`, underline: 'none' as const };

    // In a task row "Study" is one of the icons at the edge, like the pin and the timer.
    if (placement === 'row') {
        return (
            <Tooltip title={label}>
                <IconButton {...link} aria-label={label} color='primary'>
                    <MenuBookOutlined />
                </IconButton>
            </Tooltip>
        );
    }

    return (
        <Button
            {...link}
            aria-label={label}
            variant='outlined'
            size={placement === 'dialog' ? 'medium' : 'small'}
            data-testid={placement === 'dialog' ? 'task-study-button' : undefined}
            sx={{ textTransform: 'none', flexShrink: 0, gap: 0.75 }}
        >
            <MenuBookOutlined fontSize='small' />
            {label}
        </Button>
    );
}
