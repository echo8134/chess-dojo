import { useApi } from '@/api/Api';
import { useAuth } from '@/auth/Auth';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CourseEditor, CourseRef, EditorState, OpenResult, openCourse } from '../courseEditor';
import { handedOver, retire } from './sessionHandoff';

export type Opening =
    | { status: 'loading' }
    | { status: 'failed'; error: Extract<OpenResult, { ok: false }>['error'] }
    | { status: 'ready'; editor: CourseEditor };

/** Opens the course for editing once the user is known, or takes the session New course started. */
export function useCourseSession(ref: CourseRef): Opening {
    const api = useApi();
    const { user } = useAuth();
    // Read the API and the user through refs so a user update does not open the course again.
    const deps = useRef({ api, user });
    useEffect(() => {
        deps.current = { api, user };
    }, [api, user]);
    const [opening, setOpening] = useState<Opening & { key: string }>();
    const key = JSON.stringify([user?.username, ref.type, ref.id]);

    useEffect(() => {
        const { api, user } = deps.current;
        if (!user) return;
        const handed = handedOver({ type: ref.type, id: ref.id }, user);
        if (handed) {
            setOpening({ key, status: 'ready', editor: handed });
            return;
        }
        let cancelled = false;
        void openCourse({ api, user }, { type: ref.type, id: ref.id }).then((result) => {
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
    }, [key, ref.type, ref.id]);

    // Leaving the page saves what is left.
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
