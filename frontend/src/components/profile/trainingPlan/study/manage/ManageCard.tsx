import { useLightMode } from '@/style/useLightMode';
import { Card, getOverlayAlpha, Stack, SxProps, Theme, Typography } from '@mui/material';
import { ReactNode } from 'react';

/** The dark card's elevation, as the reader's catalog card has it. */
const ELEVATION = 3;

/**
 * The card's colour as one value: the paper with the dark elevation's white overlay mixed in.
 * The grid's sticky header needs a colour, not the card's overlay image.
 */
export function cardColor(light: boolean): string {
    const overlay = getOverlayAlpha(ELEVATION) * 100;
    return light
        ? 'var(--mui-palette-background-paper)'
        : `color-mix(in srgb, #fff ${overlay}%, var(--mui-palette-background-paper))`;
}

/** A card of the management page, in the reader shell's card look, with a title row. */
export function ManageCard({
    title,
    action,
    children,
    sx,
    'data-testid': testId,
}: {
    title: string;
    /** Sits at the right end of the title row. */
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
