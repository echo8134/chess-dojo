import { useApi } from '@/api/Api';
import { useAuth } from '@/auth/Auth';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CourseEditor, CourseRef, EditorState, OpenResult, openCourse } from '../courseEditor';
import { handedOver, retire } from './sessionHandoff';

export type Opening =
    | { status: 'loading' }
    | { status: 'failed'; error: Extract<OpenResult, { ok: false }>['error'] }
    | { status: 'ready'; editor: CourseEditor };

/**
 * Once the user loads, reuse the session for a new course or open the saved course for editing.
 * Manual editors need their own session because shared sessions autosave.
 */
export function useCourseSession(
    ref: CourseRef,
    { manual = false }: { manual?: boolean } = {},
): Opening {
    const api = useApi();
    const { user } = useAuth();
    // Keep the API and user in refs so a user update does not reopen the course.
    const deps = useRef({ api, user });
    useEffect(() => {
        deps.current = { api, user };
    }, [api, user]);
    const [opening, setOpening] = useState<Opening & { key: string }>();
    const key = JSON.stringify([user?.username, ref.type, ref.id]);

    useEffect(() => {
        const { api, user } = deps.current;
        if (!user) return;
        const handed = manual ? undefined : handedOver({ type: ref.type, id: ref.id }, user);
        if (handed) {
            setOpening({ key, status: 'ready', editor: handed });
            return;
        }
        let cancelled = false;
        void openCourse({ api, user, manual }, { type: ref.type, id: ref.id }).then((result) => {
            if (cancelled) return;
            setOpening(
                result.ok
                    ? { key, status: 'ready', editor: result.editor }
                    : { key, status: 'failed', error: result.error },
            );
        });
        return () => {
            cancelled = true;
        };
    }, [key, ref.type, ref.id, manual]);

    // Save pending edits when the member leaves. A manual session only releases its board.
    const editor = opening?.status === 'ready' && opening.key === key ? opening.editor : undefined;
    useEffect(() => {
        if (!editor) return;
        return () => {
            void editor.close().then((settled) => {
                if (settled.status === 'saved' && editor.getState().stored) retire(editor);
            });
        };
    }, [editor]);

    return opening?.key === key ? opening : { status: 'loading' };
}

export function useEditorState(editor: CourseEditor): EditorState {
    const subscribe = useCallback((listener: () => void) => editor.subscribe(listener), [editor]);
    const read = useCallback(() => editor.getState(), [editor]);
    return useSyncExternalStore(subscribe, read, read);
}
