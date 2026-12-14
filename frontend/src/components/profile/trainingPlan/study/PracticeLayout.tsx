import { AreaSizes, getSizes } from '@/board/pgn/resize';
import { useLightMode } from '@/style/useLightMode';
import { useWindowSizeEffect } from '@/style/useWindowSizeEffect';
import { Box, Card, Stack } from '@mui/material';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';

export function PracticeLayout({
    board,
    panel,
    boardKey,
    mode,
}: {
    board: ReactNode;
    panel: ReactNode;
    boardKey: string;
    mode: 'solve' | 'lesson';
}) {
    const light = useLightMode();
    const paneRef = useRef<HTMLDivElement>(null);
    const [sizes, setSizes] = useState<AreaSizes>();
    const measure = useCallback(() => {
        const width = paneRef.current?.getBoundingClientRect().width ?? 0;
        setSizes(getSizes(width, false, true, { showPgn: true }));
    }, []);
    useEffect(measure, [measure]);
    useWindowSizeEffect(measure);

    return (
        <Stack
            ref={paneRef}
            direction='row'
            data-testid={`study-${mode}-pane`}
            data-board-key={boardKey}
            sx={{
                width: 1,
                justifyContent: 'center',
                flexWrap: 'wrap',
                rowGap: 0.5,
                columnGap: { xs: 0.5, md: 1 },
            }}
        >
            {sizes && (
                <>
                    <Box sx={{ width: sizes.board.width, height: sizes.board.width }}>{board}</Box>
                    <Card
                        elevation={light ? undefined : 3}
                        variant={light ? 'outlined' : 'elevation'}
                        sx={{
                            width: sizes.pgn.width,
                            height: sizes.pgn.height,
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: 'none',
                        }}
                    >
                        {panel}
                    </Card>
                </>
            )}
        </Stack>
    );
}
