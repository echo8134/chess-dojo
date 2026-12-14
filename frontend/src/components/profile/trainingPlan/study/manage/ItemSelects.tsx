import { FormControl, InputLabel, MenuItem, Select, SxProps, Theme } from '@mui/material';
import { useTranslations } from 'next-intl';
import { ITEM_MODES, ItemSettings } from '../courseEditor';

export const MODE_CHOICES: ItemSettings['mode'][] = [...ITEM_MODES, 'inherit'];
export const SIDE_CHOICES: ItemSettings['side'][] = ['white', 'black', 'auto'];

/**
 * Use `cell` in a grid row, `field` for a labeled form control and `action` for a compact
 * select that names the action in its placeholder.
 */
type Look = 'cell' | 'field' | 'action';

interface ChoiceSelectProps<T extends string> {
    look: Look;
    label: string;
    /** In action mode, leave the value empty to show the label until the user chooses an option. */
    value: T | '';
    choices: T[];
    labelOf: (choice: T) => string;
    onChange: (choice: T) => void;
    disabled?: boolean;
    sx?: SxProps<Theme>;
}

function ChoiceSelect<T extends string>({
    look,
    label,
    value,
    choices,
    labelOf,
    onChange,
    disabled,
    sx,
}: ChoiceSelectProps<T>) {
    const options = choices.map((choice) => (
        <MenuItem key={choice} value={choice}>
            {labelOf(choice)}
        </MenuItem>
    ));
    if (look === 'field') {
        return (
            <FormControl fullWidth sx={sx} disabled={disabled}>
                <InputLabel>{label}</InputLabel>
                <Select
                    label={label}
                    value={value}
                    onChange={(event) => onChange(event.target.value as T)}
                    inputProps={{ 'aria-label': label }}
                >
                    {options}
                </Select>
            </FormControl>
        );
    }
    if (look === 'action') {
        return (
            <Select
                size='small'
                displayEmpty
                value=''
                disabled={disabled}
                onChange={(event) => onChange(event.target.value as T)}
                renderValue={() => label}
                inputProps={{ 'aria-label': label }}
                sx={{ minWidth: 132, ...sx }}
            >
                {options}
            </Select>
        );
    }
    return (
        <Select
            variant='standard'
            disableUnderline
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value as T)}
            inputProps={{ 'aria-label': label }}
            // Keep the grid from using Space and the arrow keys to navigate cells.
            onKeyDown={(event) => event.stopPropagation()}
            sx={{ fontSize: 'body2.fontSize', ...sx }}
        >
            {options}
        </Select>
    );
}

interface ItemSelectProps<T extends string> {
    look: Look;
    value: T | '';
    onChange: (choice: T) => void;
    /** The selection bar uses an action label here. */
    label?: string;
    disabled?: boolean;
    sx?: SxProps<Theme>;
}

export function ModeSelect(props: ItemSelectProps<ItemSettings['mode']>) {
    const t = useTranslations('study.manage');
    return (
        <ChoiceSelect
            {...props}
            label={props.label ?? t('mode')}
            choices={MODE_CHOICES}
            labelOf={(mode) => t(`modes.${mode}`)}
        />
    );
}

export function SideSelect(props: ItemSelectProps<ItemSettings['side']>) {
    const t = useTranslations('study.manage');
    return (
        <ChoiceSelect
            {...props}
            label={props.label ?? t('side')}
            choices={SIDE_CHOICES}
            labelOf={(side) => t(`sides.${side}`)}
        />
    );
}

/** Use a labeled field for fixed choices on the settings card. */
export function FieldSelect<T extends string>(
    props: Omit<ChoiceSelectProps<T>, 'look'> & { look?: never },
) {
    return <ChoiceSelect {...props} look='field' />;
}
