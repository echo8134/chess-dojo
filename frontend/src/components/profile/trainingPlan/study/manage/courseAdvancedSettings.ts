import {
    COURSE_ABOUT_KEYS,
    defaultCourseAbout,
    normalizeCourseAbout,
    type CourseAboutField,
    type CourseAboutKey,
} from '@jackstenglein/chess-dojo-common/src/database/course';
import { DEFAULT_OFFERED_MODES, type CourseSettings, type OfferedMode } from '../courseEditor';

type Setting =
    | CourseAboutKey
    | `display.${CourseAboutKey}`
    | 'aboutOrder'
    | 'milestones'
    | 'kind'
    | 'defaultMode'
    | 'offeredModes'
    | 'allowExport';

export function courseAboutAnswer(field: CourseAboutField): string {
    switch (field.key) {
        case 'introduction':
        case 'whenToCheck':
            return field.text ?? '';
        case 'steps':
            return (field.steps ?? []).join('\n');
        case 'outcomes':
            return (field.outcomes ?? []).join('\n');
        case 'references':
            return (field.references ?? []).map((r) => r.label).join(' · ');
    }
}

export function hasDefaultOfferedModes(modes: readonly OfferedMode[]): boolean {
    return (
        modes.length === DEFAULT_OFFERED_MODES.length &&
        DEFAULT_OFFERED_MODES.every((mode) => modes.includes(mode))
    );
}

export function courseAdvancedSettings(
    settings: CourseSettings,
    advanced: boolean,
    mayEditCourseProfile: boolean,
) {
    const fields = normalizeCourseAbout(settings.about) ?? defaultCourseAbout();
    const modes = settings.offeredModes ?? DEFAULT_OFFERED_MODES;
    const configured = new Map<Setting, boolean>([
        ['milestones', (settings.milestoneMode ?? 'off') !== 'off'],
        ['kind', !!settings.kind],
        ['defaultMode', !!settings.defaultMode],
        ['offeredModes', !hasDefaultOfferedModes(modes)],
        ['allowExport', settings.allowExport],
    ]);
    if (mayEditCourseProfile) {
        configured.set(
            'aboutOrder',
            fields.some((field, i) => field.key !== COURSE_ABOUT_KEYS[i]),
        );
        for (const field of fields) {
            configured.set(`display.${field.key}`, !!field.title || !!field.hidden);
            if (field.key !== 'introduction') configured.set(field.key, !!courseAboutAnswer(field));
        }
    }
    return {
        fields,
        count: [...configured.values()].filter(Boolean).length,
        shows: (key: Setting) => advanced || !configured.has(key),
    };
}

export type CourseAdvancedSettings = ReturnType<typeof courseAdvancedSettings>;
