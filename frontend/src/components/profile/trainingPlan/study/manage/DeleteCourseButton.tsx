import { DeleteOutlined } from '@mui/icons-material';
import {
    Alert,
    Button,
    ButtonProps,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { deleteCourse } from '../courseEditor';

export type DeleteResult =
    Awaited<ReturnType<typeof deleteCourse>> | { ok: false; error: 'savePending' };
type DeleteFailure = Exclude<Extract<DeleteResult, { ok: false }>['error'], 'notFound'>;

export interface DeleteCourseButtonProps {
    name: string;
    /** The chapters deleted with the course, where they are known. */
    chapters?: number;
    label: string;
    variant?: ButtonProps['variant'];
    onDelete: () => Promise<DeleteResult>;
    /** Called once the course is gone, also when someone else deleted it first. */
    onDeleted: () => void;
}

/** Delete with a confirmation. A failure stays in the dialog, and confirming again retries. */
export function DeleteCourseButton({
    name,
    chapters,
    label,
    variant,
    onDelete,
    onDeleted,
}: DeleteCourseButtonProps) {
    const t = useTranslations('study.manage');
    const [status, setStatus] = useState<'closed' | 'confirming' | 'deleting' | DeleteFailure>(
        'closed',
    );
    const deleting = status === 'deleting';
    const failure =
        status !== 'closed' && status !== 'confirming' && !deleting ? status : undefined;

    const close = () => {
        if (!deleting) setStatus('closed');
    };
    const confirm = async () => {
        setStatus('deleting');
        const result = await onDelete();
        if (result.ok || result.error === 'notFound') {
            setStatus('closed');
            onDeleted();
        } else {
            setStatus(result.error);
        }
    };

    return (
        <>
            <Button
                color='error'
                variant={variant}
                size='small'
                startIcon={<DeleteOutlined />}
                onClick={() => setStatus('confirming')}
                sx={{ flexShrink: 0 }}
            >
                {label}
            </Button>
            <Dialog open={status !== 'closed'} onClose={close}>
                <DialogTitle>
                    {t('settings.deleteTitle', { name: name || t('untitled') })}
                </DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        {chapters === undefined
                            ? t('settings.deleteBodyAll')
                            : t('settings.deleteBody', { count: chapters })}
                    </DialogContentText>
                    {failure && (
                        <Alert severity='warning' variant='outlined' sx={{ mt: 2 }}>
                            {t(`settings.deleteFailed.${failure}`)}
                        </Alert>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={close} disabled={deleting}>
                        {t('cancel')}
                    </Button>
                    <Button
                        color='error'
                        variant='contained'
                        disabled={deleting}
                        onClick={() => void confirm()}
                    >
                        {t('settings.deleteConfirm')}
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
}
