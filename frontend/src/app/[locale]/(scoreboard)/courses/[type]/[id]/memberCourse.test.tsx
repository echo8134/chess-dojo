import { beforeEach, describe, expect, it, vi } from 'vitest';
import ModulePage from './[chapter]/[module]/page';
import CourseLandingPage from './page';

const mocks = vi.hoisted(() => ({
    redirect: vi.fn((args: { href: string; locale: string }) => {
        throw new Error(`NEXT_REDIRECT ${args.locale} ${args.href}`);
    }),
    hasAuthSession: vi.fn(),
    getPublicCourse: vi.fn(),
}));

vi.mock('@/i18n/navigation', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    redirect: mocks.redirect,
}));
vi.mock('@/auth/hasAuthSession', () => ({ hasAuthSession: mocks.hasAuthSession }));
vi.mock('./courseLanding', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getPublicCourse: mocks.getPublicCourse,
}));
vi.mock('./[chapter]/[module]/CoursePage', () => ({ CoursePage: () => null }));

const params = (type: string, locale = 'en') =>
    Promise.resolve({ locale, type, id: 'c-123', chapter: '1', module: '2' });

describe('a member course under the old course viewer', () => {
    beforeEach(() => {
        mocks.redirect.mockClear();
        mocks.hasAuthSession.mockReset().mockResolvedValue(true);
        mocks.getPublicCourse.mockReset().mockResolvedValue(null);
    });

    it('redirects the course page to the reader', async () => {
        await expect(CourseLandingPage({ params: params('MEMBER') })).rejects.toThrow(
            'NEXT_REDIRECT en /study/course/MEMBER/c-123',
        );
    });

    it('redirects a chapter and module page to the reader, in the same locale', async () => {
        await expect(ModulePage({ params: params('MEMBER', 'de') })).rejects.toThrow(
            'NEXT_REDIRECT de /study/course/MEMBER/c-123',
        );
    });

    it('redirects a visitor who is not signed in, so sign-in leads to the reader', async () => {
        mocks.hasAuthSession.mockResolvedValue(false);
        await expect(CourseLandingPage({ params: params('MEMBER') })).rejects.toThrow(
            'NEXT_REDIRECT en /study/course/MEMBER/c-123',
        );
    });

    it('leaves every other course type in the old viewer', async () => {
        await expect(CourseLandingPage({ params: params('OPENING') })).resolves.toBeTruthy();
        await expect(ModulePage({ params: params('STUDY') })).resolves.toBeTruthy();
        expect(mocks.redirect).not.toHaveBeenCalled();
    });
});
