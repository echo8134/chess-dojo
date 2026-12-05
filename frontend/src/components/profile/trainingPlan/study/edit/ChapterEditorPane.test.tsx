import { restorePgn } from '@/board/pgn/restorePgn';
import { Course } from '@/database/course';
import { renderWithIntl } from '@/i18n/intl.test';
import { Chess } from '@jackstenglein/chess';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createRef, ReactNode, StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EditorDeps, ItemView } from '../courseEditor';
import * as courseEditor from '../courseEditor';
import { polgarPart1, user } from '../overviewFixtures';
import { ChapterEditorHandle, ChapterEditorPane } from './ChapterEditorPane';

const admin = user({ isAdmin: true });
let api: EditorDeps['api'];
const mocks = vi.hoisted(() => ({
    initialize: (chess: Chess): void => {
        throw new Error(`Board has not mounted at ${chess.fen()}`);
    },
    pgn: '',
    brokenBoard: false,
}));
vi.mock('@/api/Api', () => ({ useApi: () => api }));
vi.mock('@/auth/Auth', () => ({ useAuth: () => ({ user: admin }) }));
vi.mock('@/board/pgn/PgnBoard', () => ({
    BlockBoardKeyboardShortcuts: 'blockBoardKeyboardShortcuts',
    default: ({
        pgn,
        rightTabs,
        onInitialize,
    }: {
        pgn: string;
        rightTabs: { element: ReactNode }[];
        onInitialize: (board: unknown, chess: Chess) => void;
    }) => {
        if (mocks.brokenBoard) throw new Error('Unreadable PGN');
        mocks.initialize = (chess) => onInitialize({}, chess);
        mocks.pgn = pgn;
        return rightTabs[0].element;
    },
}));
vi.mock('@/board/pgn/pgnText/PgnText', () => ({ UnderboardPgnText: () => <div>Move list</div> }));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    mocks.brokenBoard = false;
});

async function fixture(selected = 0) {
    const [section] = polgarPart1.chapters ?? [];
    const course: Course = {
        ...polgarPart1,
        chapters: [
            {
                ...section,
                modules: section.modules.slice(0, 2).map((module) => ({ ...module, pgns: ['*'] })),
            },
        ],
    };
    const setCourse = vi
        .fn<EditorDeps['api']['setCourse']>()
        .mockImplementation((body) =>
            Promise.resolve({ data: body } as Awaited<ReturnType<EditorDeps['api']['setCourse']>>),
        );
    api = {
        getCourse: vi.fn().mockResolvedValue({ data: { course } }),
        setCourse,
    };
    const opening = vi.spyOn(courseEditor, 'openCourse');
    const key = courseEditor.readCourse(course).sections[0].items[selected].key;
    const onDirtyChange = vi.fn();
    const onClose = vi.fn<(item?: ItemView) => void>();
    const ref = createRef<ChapterEditorHandle>();
    const pane = (itemKey: string) => (
        <StrictMode>
            <ChapterEditorPane
                ref={ref}
                courseRef={course}
                itemKey={itemKey}
                onClose={onClose}
                onDirtyChange={onDirtyChange}
            />
        </StrictMode>
    );
    const view = renderWithIntl(pane(key));
    await waitFor(() => expect(ref.current).not.toBeNull());
    const result = opening.mock.settledResults.at(-1);
    if (result?.type !== 'fulfilled' || !result.value.ok)
        throw new Error('The pane did not open the course');
    const editor = result.value.editor;
    const items = editor.getState().outline.sections[0].items;
    return {
        editor,
        item: items[selected],
        items,
        onClose,
        onDirtyChange,
        setCourse,
        ref,
        select: (key: string) => view.rerender(pane(key)),
    };
}

function mountBoard() {
    const chess = new Chess({ pgn: mocks.pgn });
    act(() => mocks.initialize(chess));
    return chess;
}

function finish() {
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
}

it('flushes board moves and chapter settings before returning to the reader', async () => {
    const { editor, item, onClose, onDirtyChange, setCourse } = await fixture();
    const chess = mountBoard();
    const mode = screen.getByRole('combobox', { name: 'Mode' });
    expect(mode).toHaveTextContent('Course default');
    expect(mode).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText('Board ready')).toBeNull();
    act(() => {
        chess.move('d4');
    });
    await waitFor(() =>
        expect(screen.getByTestId('course-save-state')).toHaveTextContent('Unsaved changes'),
    );
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    const title = screen.getByRole('textbox', { name: 'Chapter name' });
    fireEvent.change(title, { target: { value: 'A new title' } });
    fireEvent.blur(title);
    for (const [label, choice] of [
        ['Mode', 'Lesson'],
        ['Student plays', 'Black'],
    ]) {
        fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
        fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: choice }));
    }
    expect(screen.getByTestId('course-save-state')).toHaveTextContent('Unsaved changes');
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(setCourse).toHaveBeenCalledOnce();
    const saved = editor.getState().outline.sections[0].items[0];
    expect(saved).toMatchObject({
        id: item.id,
        title: 'A new title',
        settings: { mode: 'lesson', side: 'black' },
    });
    expect(saved.pgn).toContain('1. d4');
    expect(onClose).toHaveBeenCalledWith(saved);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('keeps the editor open when a flush cannot save', async () => {
    const { editor, item, onClose, onDirtyChange } = await fixture();
    const chess = mountBoard();
    act(() => {
        chess.setComment('broken }');
    });
    finish();
    await screen.findByTestId('course-notice');
    expect(onClose).not.toHaveBeenCalled();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByText('Board changes could not be read')).toBeVisible();
    expect(editor.getState().save).toMatchObject({ status: 'blocked', reason: { item: item.id } });
});

it('waits for a fresh binding after a discarded board, then ignores old board edits', async () => {
    const { editor, item } = await fixture();
    const boardRoot = screen.getByTestId('study-panel').closest<HTMLElement>('[inert]');
    expect(boardRoot).not.toBeNull();
    const first = mountBoard();
    act(() => {
        editor.discardBoardEdits(item.id);
        expect(boardRoot?.inert).toBe(true);
    });
    expect(screen.getByText('Opening board…')).toBeVisible();
    expect(screen.getByTestId('study-panel').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('textbox', { name: 'Chapter name' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Mode' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('combobox', { name: 'Student plays' })).toHaveAttribute(
        'aria-disabled',
        'true',
    );
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(screen.queryByText('Move list')).toBeNull();
    const second = mountBoard();
    expect(screen.getByRole('textbox', { name: 'Chapter name' })).toBeEnabled();
    act(() => {
        first.move('e4');
        second.move('c4');
    });
    await act(async () => {
        await editor.flush();
    });
    expect(editor.getState().outline.sections[0].items[0].pgn).toContain('1. c4');
    expect(editor.getState().outline.sections[0].items[0].pgn).not.toContain('1. e4');
});

it('lets the author leave when the PGN board fails to initialize and keeps other keyboard handlers working', async () => {
    mocks.brokenBoard = true;
    const { ref, onClose } = await fixture();
    const keydown = vi.fn();
    window.addEventListener('keydown', keydown);
    try {
        fireEvent.keyDown(document.body, { key: 'Tab' });
        expect(keydown).toHaveBeenCalledOnce();
    } finally {
        window.removeEventListener('keydown', keydown);
    }
    await act(async () => {
        expect(await ref.current?.flush()).toBe(true);
    });
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it('opens the requested chapter and releases its board when switching away, before the next board binds', async () => {
    const { editor, items, select } = await fixture(1);
    const oldBoard = mountBoard();
    const staleInitialize = mocks.initialize;
    expect(screen.getByRole('textbox', { name: 'Chapter name' })).toHaveValue(items[1].title);
    expect(mocks.pgn).toBe(items[1].pgn);
    act(() => {
        oldBoard.move('c4');
    });
    select(items[0].key);
    expect(mocks.pgn).toBe(items[0].pgn);
    act(() => {
        staleInitialize(oldBoard);
        oldBoard.move('e5');
    });
    await act(async () => {
        await editor.flush();
    });
    const [first, second] = editor.getState().outline.sections[0].items;
    expect(first.pgn).not.toContain('c4');
    expect(second.pgn).toContain('1. c4');
    expect(second.pgn).not.toContain('e5');
});

it('flushes a live session when its selected chapter is missing', async () => {
    const { ref, editor, item, select, onClose } = await fixture();
    mountBoard();
    select('no-such-key');
    act(() => {
        editor.apply({ type: 'renameItem', item: item.id, title: 'Changed' });
    });
    await act(async () => {
        expect(await ref.current?.flush()).toBe(true);
    });
    expect(editor.getState().save.status).toBe('saved');
    await act(async () => {
        await ref.current?.finish();
    });
    expect(onClose).toHaveBeenCalledWith(undefined);
});

it('keeps a restored move and the next edit when Done follows Undo', async () => {
    const { onClose } = await fixture();
    const chess = mountBoard();
    act(() => {
        chess.move('e4');
        chess.move('e5');
    });
    const beforeDelete = chess.renderPgn();
    act(() => {
        chess.delete(chess.currentMove());
        restorePgn(chess, beforeDelete);
        chess.seek(chess.history()[1]);
        chess.setComment('My restored reply.');
    });
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onClose.mock.calls[0][0]?.pgn).toContain('1. e4 e5 { My restored reply. }');
});
