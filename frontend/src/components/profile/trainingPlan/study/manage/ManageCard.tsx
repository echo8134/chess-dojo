import { useLightMode } from '@/style/useLightMode';
import { Card, getOverlayAlpha, Stack, SxProps, Theme, Typography } from '@mui/material';
import { ReactNode } from 'react';

/** Match the Reader catalog's elevation in dark mode. */
const ELEVATION = 3;

/**
 * The grid's sticky header needs a solid color. Blend the dark theme's white overlay into the
 * paper color.
 */
export function cardColor(light: boolean): string {
    const overlay = getOverlayAlpha(ELEVATION) * 100;
    return light
        ? 'var(--mui-palette-background-paper)'
        : `color-mix(in srgb, #fff ${overlay}%, var(--mui-palette-background-paper))`;
}

export function ManageCard({
    title,
    action,
    children,
    sx,
    'data-testid': testId,
}: {
    title: string;
    /** Show these controls on the right of the title row. */
    action?: ReactNode;
    children: ReactNode;
    sx?: SxProps<Theme>;
    'data-testid'?: string;
}) {
    const light = useLightMode();
    return (
        <Card
            elevation={light ? undefined : ELEVATION}
            variant={light ? 'outlined' : 'elevation'}
            sx={{ boxShadow: 'none', p: 2, ...sx }}
            data-testid={testId}
        >
            <Stack
                direction='row'
                sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 2 }}
            >
                <Typography variant='h6'>{title}</Typography>
                {action}
            </Stack>
            {children}
        </Card>
    );
}
