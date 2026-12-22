import { CloseFullscreen, Fullscreen, SettingsOutlined } from '@mui/icons-material';
import {
    Button,
    Divider,
    IconButton,
    Popover,
    Slider,
    Stack,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
    useMediaQuery,
    type Theme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { useLocalStorage } from 'usehooks-ts';
import { z } from 'zod';

const spacing = ['compact', 'regular', 'loose'] as const;
const widths = ['narrow', 'standard', 'wide'] as const;
const schema = z.object({
    // Absent means automatic: the size follows the viewport width.
    size: z.number().int().min(12).max(32).optional().catch(undefined),
    spacing: z.enum(spacing).catch('regular'),
    width: z.enum(widths).catch('wide'),
});
type Settings = z.infer<typeof schema>;
const defaults: Settings = schema.parse({});
const deserialize = (stored: string) => schema.catch(defaults).parse(JSON.parse(stored));

function useAutomaticSize() {
    const tablet = useMediaQuery((theme: Theme) => theme.breakpoints.up('sm'));
    const fhd = useMediaQuery('(min-width:1920px)');
    const qhd = useMediaQuery('(min-width:2560px)');
    if (qhd) return 24;
    if (fhd) return 20;
    return tablet ? 18 : 16;
}

/** Returns the stored settings, their setter, and the effective text size in px. */
export function useBookSettings() {
    const automaticSize = useAutomaticSize();
    const [settings, change] = useLocalStorage('study.bookSettings', defaults, {
        deserializer: deserialize,
        initializeWithValue: false,
    });
    return [settings, change, settings.size ?? automaticSize] as const;
}

function Choices<T extends string>({
    label,
    values,
    selected,
    onSelect,
    name,
}: {
    label: string;
    values: readonly T[];
    selected: T;
    onSelect: (value: T) => void;
    name: (value: T) => string;
}) {
    return (
        <Stack spacing={0.5}>
            <Typography variant='subtitle2'>{label}</Typography>
            <ToggleButtonGroup
                size='small'
                fullWidth
                exclusive
                value={selected}
                aria-label={label}
                onChange={(_, value: T | null) => {
                    if (value !== null) onSelect(value);
                }}
            >
                {values.map((value) => (
                    <ToggleButton key={value} value={value}>
                        {name(value)}
                    </ToggleButton>
                ))}
            </ToggleButtonGroup>
        </Stack>
    );
}

export function BookSettings({
    settings,
    size,
    change,
    screen,
    toggle,
    container,
    error,
}: {
    settings: Settings;
    size: number;
    change: (settings: Settings) => void;
    screen: boolean;
    toggle: () => void;
    container: () => HTMLElement | null;
    error: string | null;
}) {
    const t = useTranslations('study.bookView');
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const titleId = useId();
    const action = t(screen ? 'exitScreen' : 'screen');
    const sizeLabelId = useId();
    const iconSx = { border: 1, borderColor: 'divider', borderRadius: 1, width: 34, height: 34 };
    return (
        <>
            <IconButton
                size='small'
                sx={iconSx}
                title={action}
                aria-label={action}
                aria-pressed={screen}
                onClick={toggle}
            >
                {screen ? <CloseFullscreen fontSize='small' /> : <Fullscreen fontSize='small' />}
            </IconButton>
            <IconButton
                size='small'
                sx={iconSx}
                title={t('settings')}
                aria-label={t('settings')}
                aria-haspopup='dialog'
                aria-expanded={Boolean(anchor)}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                <SettingsOutlined fontSize='small' />
            </IconButton>
            <Popover
                open={Boolean(anchor)}
                anchorEl={anchor}
                container={container}
                onKeyDown={(event) => {
                    // Escape dismisses this popover before the enclosing Focus dialog.
                    if (event.key === 'Escape') event.preventDefault();
                }}
                onClose={() => setAnchor(null)}
                anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
                transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                slotProps={{
                    paper: {
                        role: 'dialog',
                        'aria-labelledby': titleId,
                        sx: {
                            mb: 1,
                            transform: 'translateY(-6px)',
                            width: 296,
                            p: 2,
                            border: 1,
                            borderColor: 'divider',
                        },
                    },
                }}
            >
                <Stack spacing={1.5}>
                    <Stack
                        direction='row'
                        sx={{ alignItems: 'center', justifyContent: 'space-between' }}
                    >
                        <Typography id={titleId} variant='subtitle1' sx={{ fontWeight: 600 }}>
                            {t('settings')}
                        </Typography>
                        <Button size='small' onClick={() => change(defaults)}>
                            {t('reset')}
                        </Button>
                    </Stack>
                    <Stack>
                        <Stack
                            direction='row'
                            sx={{ justifyContent: 'space-between', alignItems: 'baseline' }}
                        >
                            <Typography id={sizeLabelId} variant='subtitle2'>
                                {t('size')}
                            </Typography>
                            <Typography
                                component='output'
                                variant='body2'
                                sx={{ fontVariantNumeric: 'tabular-nums' }}
                            >
                                {t('sizeValue', { size })}
                            </Typography>
                        </Stack>
                        <Slider
                            min={12}
                            max={32}
                            step={1}
                            value={size}
                            aria-labelledby={sizeLabelId}
                            getAriaValueText={(size) => t('sizeValue', { size })}
                            onChange={(_, size) => change({ ...settings, size })}
                            sx={{ mx: 1, width: 'calc(100% - 16px)' }}
                        />
                    </Stack>
                    <Choices
                        label={t('lineSpacing')}
                        values={spacing}
                        selected={settings.spacing}
                        onSelect={(spacing) => change({ ...settings, spacing })}
                        name={(value) => t(value)}
                    />
                    <Choices
                        label={t('textWidth')}
                        values={widths}
                        selected={settings.width}
                        onSelect={(width) => change({ ...settings, width })}
                        name={(value) => t(value)}
                    />
                    <Divider />
                    <Button
                        size='small'
                        variant='outlined'
                        startIcon={screen ? <CloseFullscreen /> : <Fullscreen />}
                        onClick={() => {
                            setAnchor(null);
                            toggle();
                        }}
                    >
                        {action}
                    </Button>
                </Stack>
            </Popover>
            {error && (
                <Typography role='alert' variant='caption' color='error'>
                    {error}
                </Typography>
            )}
        </>
    );
}
