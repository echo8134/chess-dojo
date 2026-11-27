import { Alert, AlertTitle, Button, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { ReactNode } from 'react';
import {
    CourseEditor,
    CourseOutline,
    EditError,
    EditorState,
    ItemId,
    SaveState,
    TooLarge,
} from '../courseEditor';

type Translate = ReturnType<typeof useTranslations<'study.manage'>>;

/** The short words beside the course name. */
export function saveLabel(t: Translate, save: SaveState): { text: string; warn: boolean } {
    switch (save.status) {
        case 'saved':
            return { text: t('save.saved'), warn: false };
        case 'unsaved':
            return { text: t('save.unsaved'), warn: false };
        case 'saving':
            return { text: t('save.saving'), warn: false };
        case 'failed':
            return { text: t('save.failed'), warn: true };
        case 'blocked':
            return { text: t('save.blocked'), warn: true };
        case 'conflict':
            return { text: t('save.conflict'), warn: true };
    }
}

/** A size in kilobytes, as the limit is stated: 400 KB. */
export function kilobytes(t: Translate, bytes: number): string {
    return t('kilobytes', { value: Math.ceil(bytes / 1000) });
}

/** The size refusal: the limit, the size, and the largest items. */
export function tooLargeText(t: Translate, error: TooLarge): string {
    return t('tooLarge', {
        size: kilobytes(t, error.bytes),
        limit: kilobytes(t, error.limit),
        largest: error.largest
            .map((entry) =>
                t('largestItem', { title: entry.title, size: kilobytes(t, entry.bytes) }),
            )
            .join(', '),
    });
}

/** Why an edit was refused, in the member's words. */
export function editErrorText(t: Translate, error: EditError, outline: CourseOutline): string {
    switch (error.kind) {
        case 'missingItem':
        case 'unidentifiedItem':
        case 'missingSection':
            return t('errors.missing');
        case 'sectionLocked':
            return t('errors.sectionLocked', {
                name: outline.sections.find((s) => s.id === error.section)?.name ?? '',
            });
        case 'tooLarge':
            return tooLargeText(t, error);
        case 'invalid':
            return error.message;
    }
}

interface Notice {
    key: string;
    title: string;
    body: ReactNode;
    actions?: ReactNode;
}

function Actions({ children }: { children: ReactNode }) {
    return (
        <Stack direction='row' sx={{ gap: 1, mt: 1.5 }}>
            {children}
        </Stack>
    );
}

/** What the session needs the member to know or decide, by the contents it concerns. */
export function CourseNotice({
    editor,
    state,
    refusal,
    onDismissRefusal,
}: {
    editor: CourseEditor;
    state: EditorState;
    /** The last edit the session refused, until the member dismisses it. */
    refusal?: EditError;
    onDismissRefusal: () => void;
}) {
    const t = useTranslations('study.manage');
    const { save, report, outline } = state;
    const titleOf = (item: ItemId) =>
        outline.sections.flatMap((s) => s.items).find((view) => view.id === item)?.title ?? item;
    const titles = (items: ItemId[]) => items.map(titleOf).join(', ');
    const notices: Notice[] = [];

    if (save.status === 'conflict') {
        const { skipped, overwritten } = save.report;
        notices.push({
            key: 'conflict',
            title: t('conflict.title'),
            body: [
                skipped.length > 0 && t('conflict.skipped', { count: skipped.length }),
                overwritten.length > 0 &&
                    t('conflict.overwritten', { titles: titles(overwritten) }),
                save.uncertain && t('conflict.uncertain'),
                t('conflict.choices'),
            ]
                .filter(Boolean)
                .join(' '),
            actions: (
                <Actions>
                    <Button
                        variant='outlined'
                        color='warning'
                        size='small'
                        onClick={() => void editor.resolveConflict('keepMine')}
                    >
                        {t('conflict.keepMine')}
                    </Button>
                    <Button
                        color='warning'
                        size='small'
                        onClick={() => void editor.resolveConflict('takeTheirs')}
                    >
                        {t('conflict.takeTheirs')}
                    </Button>
                </Actions>
            ),
        });
    } else if (save.status === 'failed') {
        notices.push({
            key: 'failed',
            title: t('failed.title'),
            body: t('failed.body'),
            actions: (
                <Actions>
                    <Button
                        variant='outlined'
                        color='warning'
                        size='small'
                        onClick={() => void editor.flush()}
                    >
                        {t('failed.retry')}
                    </Button>
                </Actions>
            ),
        });
    } else if (save.status === 'blocked') {
        const reason = save.reason;
        switch (reason.kind) {
            case 'tooLarge':
                notices.push({
                    key: 'tooLarge',
                    title: t('blocked.tooLargeTitle'),
                    body: `${tooLargeText(t, reason)} ${t('blocked.notSaved')}`,
                });
                break;
            case 'invalid':
                notices.push({
                    key: 'invalid',
                    title: t('blocked.invalidTitle'),
                    body: `${reason.message} ${t('blocked.notSaved')}`,
                });
                break;
            case 'forbidden':
                notices.push({
                    key: 'forbidden',
                    title: t('blocked.forbiddenTitle'),
                    body: t('blocked.forbiddenBody'),
                });
                break;
            case 'notFound':
                notices.push({
                    key: 'notFound',
                    title: t('blocked.notFoundTitle'),
                    body: t('blocked.notFoundBody'),
                });
                break;
            case 'unreadableItem':
                notices.push({
                    key: 'unreadable',
                    title: t('blocked.unreadableTitle', { title: titleOf(reason.item) }),
                    body: t('blocked.unreadableBody'),
                    actions: (
                        <Actions>
                            <Button
                                variant='outlined'
                                color='warning'
                                size='small'
                                onClick={() => editor.discardBoardEdits(reason.item)}
                            >
                                {t('blocked.discardBoard')}
                            </Button>
                        </Actions>
                    ),
                });
                break;
        }
    }

    if (report.skipped.length > 0 || report.overwritten.length > 0) {
        notices.push({
            key: 'report',
            title:
                report.skipped.length > 0
                    ? t('report.skippedTitle', { count: report.skipped.length })
                    : t('report.overwrittenTitle'),
            body: [
                report.skipped.length > 0 && t('report.skipped'),
                report.overwritten.length > 0 &&
                    t('report.overwritten', { titles: titles(report.overwritten) }),
            ]
                .filter(Boolean)
                .join(' '),
            actions: (
                <Actions>
                    <Button
                        variant='outlined'
                        color='warning'
                        size='small'
                        onClick={() => editor.dismissReport()}
                    >
                        {t('report.dismiss')}
                    </Button>
                </Actions>
            ),
        });
    }

    if (refusal) {
        notices.push({
            key: 'refusal',
            title: t('errors.title'),
            body: editErrorText(t, refusal, outline),
            actions: (
                <Actions>
                    <Button
                        variant='outlined'
                        color='warning'
                        size='small'
                        onClick={onDismissRefusal}
                    >
                        {t('report.dismiss')}
                    </Button>
                </Actions>
            ),
        });
    }

    if (notices.length === 0) return null;
    return (
        <Stack sx={{ gap: 1.5 }} data-testid='course-notice'>
            {notices.map((notice) => (
                <Alert key={notice.key} severity='warning' variant='outlined'>
                    <AlertTitle>{notice.title}</AlertTitle>
                    <Typography variant='body2'>{notice.body}</Typography>
                    {notice.actions}
                </Alert>
            ))}
        </Stack>
    );
}
