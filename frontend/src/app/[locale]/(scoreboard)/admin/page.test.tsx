import { renderWithIntl } from '@/i18n/intl.test';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('@/components/navigation/Link', () => ({
    Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
        <a href={href}>{children}</a>
    ),
}));

afterEach(cleanup);

it('links to Courses for Reader directly below Courses', () => {
    renderWithIntl(<Page />);

    const courses = screen.getByRole('link', { name: 'Courses' });
    const reader = screen.getByRole('link', { name: 'Courses for Reader' });
    expect(reader).toHaveAttribute('href', '/admin/courses/study');
    const links = screen.getAllByRole('link');
    expect(links[links.indexOf(courses) + 1]).toBe(reader);
});
