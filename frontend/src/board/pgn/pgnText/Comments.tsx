import { PositionComment } from '@/database/game';
import { CommentType, Event, EventType, Move } from '@jackstenglein/chess';
import { Divider } from '@mui/material';
import { use, useEffect, useState } from 'react';
import { useChess } from '../PgnBoard';
import InlinePositionComments from './InlinePositionComments';
import Markdown from './Markdown';
import { MoveTextSlot } from './MoveTextSlot';

interface CommentsProps {
    move: Move;
    type?: CommentType;
    inline?: boolean;
    inlineComments: PositionComment[];
}

export function Comments({ move, type, inline, inlineComments }: CommentsProps) {
    const { chess } = useChess();
    const [, setForceRender] = useState(0);

    useEffect(() => {
        if (chess) {
            const observer = {
                types: [EventType.UpdateComment],
                handler: (event: Event) => {
                    if (event.move === move) {
                        setForceRender((v) => v + 1);
                    }
                },
            };

            chess.addObserver(observer);
            return () => chess.removeObserver(observer);
        }
    }, [chess, move, setForceRender]);

    const text = type === CommentType.Before ? move.commentMove : move.commentAfter;
    const slot = use(MoveTextSlot);
    const field = type !== CommentType.Before && slot?.move === move ? slot.field : undefined;

    if (!field && !text && inlineComments.length === 0) {
        return null;
    }

    return (
        <>
            {field ?? (text && <Markdown text={text} inline={inline} move={move} />)}
            {(field || text) && inlineComments.length > 0 && !inline && <Divider />}
            <InlinePositionComments comments={inlineComments} inline={inline} />
        </>
    );
}
