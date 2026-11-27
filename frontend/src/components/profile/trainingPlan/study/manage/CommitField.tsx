import { TextField, TextFieldProps } from '@mui/material';
import { useState } from 'react';

type CommitFieldProps = Omit<TextFieldProps, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & {
    value: string;
    /** Called once per edit, on blur or Enter, and only when the text changed. */
    onCommit: (value: string) => void;
};

/**
 * A text field that makes one edit of what was typed, instead of one per keystroke. Escape
 * restores the stored text. While it is not being edited it shows the stored text, so a
 * conflict that replaced the text shows through.
 */
export function CommitField({ value, onCommit, ...props }: CommitFieldProps) {
    const [draft, setDraft] = useState<string>();
    const commit = () => {
        if (draft !== undefined && draft !== value) onCommit(draft);
        setDraft(undefined);
    };
    return (
        <TextField
            {...props}
            value={draft ?? value}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    (event.target as HTMLElement).blur();
                } else if (event.key === 'Escape') {
                    setDraft(undefined);
                }
            }}
        />
    );
}
