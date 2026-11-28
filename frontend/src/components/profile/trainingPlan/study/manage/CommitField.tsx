import { TextField, TextFieldProps } from '@mui/material';
import { createContext, useContext, useEffect, useState } from 'react';

/**
 * Counts the fields that hold typed text not yet committed, so the page counts it as unsaved.
 * A field calls it when it starts holding such text and calls what it returns when it stops.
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
     * Called once per edit, on blur or Enter, and only when the text changed. Returns whether
     * the edit was made. A refused text stays in the field for correcting.
     */
    onCommit: (value: string) => boolean;
};

/**
 * A text field that makes one edit of what was typed, instead of one per keystroke. Escape
 * restores the stored text. While it is not being edited it shows the stored text, so a
 * conflict that replaced the text shows through.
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
