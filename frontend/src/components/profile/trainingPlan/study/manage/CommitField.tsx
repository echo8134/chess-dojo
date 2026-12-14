import { TextField, TextFieldProps } from '@mui/material';
import { createContext, useContext, useEffect, useState } from 'react';

/**
 * Count fields with uncommitted text so the page can warn about unsaved edits. Call the
 * returned function when the field no longer has a draft.
 */
export const DraftCounter = createContext<() => () => void>(() => () => undefined);

export function useDirtyDraft(dirty: boolean) {
    const countDraft = useContext(DraftCounter);
    useEffect(() => (dirty ? countDraft() : undefined), [dirty, countDraft]);
}

export interface FieldDraft {
    text?: string;
    change: (text?: string) => void;
}

type CommitFieldProps = Omit<TextFieldProps, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & {
    value: string;
    fieldDraft?: FieldDraft;
    /**
     * Commit changed text on blur or Enter. Return false to keep the draft available for
     * correction.
     */
    onCommit: (value: string) => boolean;
};

/**
 * Escape restores the stored value. Outside an edit, show the latest stored value so the
 * field reflects conflict resolution.
 */
export function CommitField({ value, onCommit, fieldDraft, ...props }: CommitFieldProps) {
    const [local, setLocal] = useState<string>();
    const draft = fieldDraft ? fieldDraft.text : local;
    const change = fieldDraft?.change ?? setLocal;
    const commit = () => {
        if (draft !== undefined && draft !== value && !onCommit(draft)) return;
        change(undefined);
    };

    return (
        <TextField
            {...props}
            value={draft ?? value}
            onChange={(event) =>
                change(event.target.value === value ? undefined : event.target.value)
            }
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === 'Enter' && !props.multiline) {
                    (event.target as HTMLElement).blur();
                } else if (event.key === 'Escape') {
                    change(undefined);
                }
            }}
        />
    );
}
