import Board, { BoardApi, PrimitiveMove, toColor, toDests, toShapes } from '@/board/Board';
import { ChessContext } from '@/board/pgn/PgnBoard';
import { Chess } from '@jackstenglein/chess';
import { Box } from '@mui/material';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
    initialLessonState,
    LessonEvent,
    LessonState,
    readLesson,
    reduceLesson,
} from './courseEditor';
import { LessonControls } from './LessonCard';
import { PracticeLayout } from './PracticeLayout';
import { StudyBoard } from './useStudy';

/** A chapter without an intro has nothing to show before the first move. */
function startsAtOnce(state: LessonState): boolean {
    return state.phase === 'intro' && !state.text;
}

function showPosition(board: BoardApi, chess: Chess, state: LessonState) {
    const last = chess.currentMove();
    board.set({
        fen: chess.fen(),
        turnColor: toColor(chess),
        lastMove: last ? [last.from, last.to] : [],
        movable:
            state.phase === 'turn'
                ? { color: state.lesson.plan.side, dests: toDests(chess) }
                : { color: undefined, dests: undefined },
        drawable: { shapes: toShapes(chess), autoShapes: [] },
    });
}

export function LessonBoard({
    board,
    panel,
    onComplete,
}: {
    board: StudyBoard;
    panel: (status: LessonControls & { kind: 'lesson' }) => ReactNode;
    onComplete: () => void;
}) {
    const [chess] = useState(() => {
        const game = new Chess({ pgn: board.latestPgn() });
        game.seek(null);
        return game;
    });
    const [state, setState] = useState(() =>
        initialLessonState(readLesson(chess, { mode: 'lesson', side: board.orientation })),
    );
    // Move and timer callbacks can arrive before React renders the next position.
    const current = useRef(state);
    const ground = useRef<BoardApi>(undefined);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const completed = useRef(false);
    const complete = useRef(onComplete);
    useEffect(() => {
        complete.current = onComplete;
    }, [onComplete]);
    useEffect(() => () => clearTimeout(timer.current), []);

    const send = useCallback(
        function dispatch(event: LessonEvent) {
            const api = ground.current;
            if (!api) return;
            const previous = current.current;
            const result = reduceLesson(previous, event);
            if (result.state !== previous) {
                current.current = result.state;
                setState(result.state);
                if (event.type === 'move') chess.move(event.move);
                if (event.type === 'reset') chess.seek(null);
            }
            for (const effect of result.effects) {
                switch (effect.type) {
                    case 'play':
                        chess.seek(effect.move);
                        break;
                    case 'takeBack':
                        chess.seek(chess.previousMove());
                        break;
                    case 'arrow':
                        api.setAutoShapes([{ orig: effect.from, dest: effect.to, brush: 'green' }]);
                        break;
                    case 'timer':
                        clearTimeout(timer.current);
                        timer.current = setTimeout(
                            () => dispatch({ type: 'timeout', token: effect.token }),
                            effect.ms,
                        );
                        break;
                    case 'complete':
                        if (!completed.current) {
                            completed.current = true;
                            complete.current();
                        }
                        break;
                }
            }
            if (result.state !== previous && event.type !== 'hint') {
                showPosition(api, chess, result.state);
            }
            if (result.state !== previous && startsAtOnce(result.state)) {
                dispatch({ type: 'start' });
            }
        },
        [chess],
    );

    const onInitialize = useCallback(
        (api: BoardApi) => {
            ground.current = api;
            api.set({
                orientation: board.orientation,
                premovable: { enabled: false },
                drawable: { enabled: false },
            });
            showPosition(api, chess, current.current);
            if (startsAtOnce(current.current)) send({ type: 'start' });
        },
        [board.orientation, chess, send],
    );

    const onMove = useCallback(
        (_board: BoardApi, _chess: Chess, move: PrimitiveMove) => {
            send({
                type: 'move',
                move: { from: move.orig, to: move.dest, promotion: move.promotion },
            });
        },
        [send],
    );

    return (
        <PracticeLayout
            mode='lesson'
            boardKey={board.key}
            board={
                <ChessContext.Provider value={{ chess, orientation: board.orientation }}>
                    <Box data-testid='lesson-board' sx={{ width: 1, aspectRatio: '1' }}>
                        <Board onInitialize={onInitialize} onMove={onMove} />
                    </Box>
                </ChessContext.Provider>
            }
            panel={panel({ kind: 'lesson', state, send })}
        />
    );
}
