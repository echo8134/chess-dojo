import { renderWithIntl } from '@/i18n/intl.test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CourseSettings } from '../courseEditor';
import { AdvancedSwitch } from './AdvancedSwitch';
import { type AboutDraftKey, CourseAboutCard } from './CourseAboutCard';
import { courseAdvancedSettings } from './courseAdvancedSettings';

afterEach(cleanup);

describe('About this course in simple mode', () => {
    const settings = { name: 'Endgames', audience: 'editors', allowExport: false } as const;
    const save = vi.fn(() => true);

    it('opens the introduction when only an advanced question has an answer', () => {
        renderWithIntl(
            <CourseAboutCard
                advancedSettings={courseAdvancedSettings(
                    { ...settings, about: [{ key: 'whenToCheck', text: 'After two minutes.' }] },
                    false,
                    true,
                )}
                draftFor={() => ({ change: vi.fn() })}
                save={save}
            />,
        );
        expect(screen.getByRole('button', { name: /About this course/ })).toHaveAttribute(
            'aria-expanded',
            'true',
        );
        expect(screen.getByRole('textbox', { name: 'What will the reader study?' })).toBeVisible();
        expect(screen.queryByText('Display options')).toBeNull();
        expect(screen.queryByDisplayValue('After two minutes.')).toBeNull();
    });

    it('opens the introduction after hiding the only answer used by the collapsed summary', () => {
        const course: CourseSettings = {
            ...settings,
            about: [{ key: 'whenToCheck', text: 'After two minutes.' }],
        };
        const card = (advanced: boolean) => (
            <CourseAboutCard
                advancedSettings={courseAdvancedSettings(course, advanced, true)}
                draftFor={() => ({ change: vi.fn() })}
                save={save}
            />
        );
        const { rerender } = renderWithIntl(card(false));
        rerender(card(true));
        fireEvent.click(screen.getByRole('button', { name: /About this course/ }));
        expect(screen.getByRole('button', { name: /About this course/ })).toHaveTextContent(
            'After two minutes.',
        );
        rerender(card(false));
        expect(screen.getByRole('textbox', { name: 'What will the reader study?' })).toBeVisible();
        expect(screen.queryByText('After two minutes.')).toBeNull();
    });

    it('keeps a rejected reference and its validation visible while other options are hidden', () => {
        const draftFor = (key: AboutDraftKey) => ({
            text: key === 'reference.0.url' ? 'ftp://invalid' : undefined,
            change: vi.fn(),
        });
        renderWithIntl(
            <CourseAboutCard
                advancedSettings={courseAdvancedSettings(settings, false, true)}
                draftFor={draftFor}
                save={save}
            />,
        );
        const input = screen.getByRole('textbox', { name: 'Link 1 (optional)' });
        expect(input).toHaveAttribute('aria-invalid', 'true');
        expect(input).toHaveValue('ftp://invalid');
        expect(screen.queryByText('Display options')).toBeNull();
        expect(screen.queryByRole('textbox', { name: /How should the reader work/ })).toBeNull();
    });
});

describe('the advanced settings count', () => {
    const simple: CourseSettings = {
        name: 'Endgames',
        audience: 'members',
        allowExport: false,
        milestoneMode: 'off',
        offeredModes: ['solve', 'read'],
        about: [{ key: 'introduction', text: 'Study rook endgames.' }],
    };
    const custom: CourseSettings = {
        ...simple,
        kind: 'endgame',
        defaultMode: 'book',
        offeredModes: [],
        about: [
            { key: 'introduction', text: 'Study rook endgames.', title: 'Overview' },
            { key: 'outcomes', outcomes: ['Use the opposition.'], hidden: true },
            { key: 'steps', steps: ['Set up the board.'] },
            { key: 'whenToCheck', text: 'After two minutes.' },
            { key: 'references', references: [{ label: 'Workbook' }] },
        ],
    };

    it.each([
        { course: simple, mayEditAbout: true, count: 0 },
        { course: custom, mayEditAbout: true, count: 10 },
        { course: custom, mayEditAbout: false, count: 3 },
    ])('shows $count settings for the available controls', ({ course, mayEditAbout, count }) => {
        const presentation = courseAdvancedSettings(course, false, mayEditAbout);
        renderWithIntl(
            <AdvancedSwitch
                advanced={false}
                onAdvancedChange={vi.fn()}
                count={presentation.count}
            />,
        );
        const toggle = screen.getByRole('switch', { name: 'Advanced' });
        if (count > 0) {
            expect(toggle).toHaveAccessibleDescription(
                `${count} advanced settings are set in this course.`,
            );
        } else {
            expect(toggle).not.toHaveAccessibleDescription();
        }
    });
});
