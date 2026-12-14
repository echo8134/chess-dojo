import { expect, Page, test } from '@playwright/test';
import { getEnv } from '../../../lib/env';

/** Only the study links require material for the account's cohort on dev. */
const API = getEnv('apiBaseUrl');
const TASK_NAME = 'Study Master Games';

async function idToken(page: Page): Promise<string> {
    const cookies = await page.context().cookies();
    const cookie = cookies.find((c) => c.name.endsWith('.idToken'));
    if (!cookie) throw new Error('no id token cookie');
    return cookie.value;
}

async function ownCohort(page: Page): Promise<string> {
    const headers = { Authorization: `Bearer ${await idToken(page)}` };
    const user = (await (await page.request.get(`${API}/user`, { headers })).json()) as {
        dojoCohort: string;
    };
    return user.dojoCohort;
}

test.describe('Reader overview', () => {
    test('is reachable from the Learn menu', async ({ page }) => {
        test.setTimeout(90_000);
        // Keep Learn in the navbar so the test can open it directly.
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.goto('/');
        await page.getByRole('button', { name: 'Learn' }).click();
        await page.getByRole('menuitem', { name: 'Reader' }).click();
        await expect(page).toHaveURL(/\/study$/);
        await expect(page.getByTestId('reader-page')).toBeVisible({ timeout: 30_000 });
    });

    test('opens the current cohort in Study and another cohort in browse mode', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const cohort = await ownCohort(page);
        await page.goto('/study');
        // The overview waits for three requests to the shared dev server.
        await expect(page.getByTestId('reader-page')).toBeVisible({ timeout: 30_000 });
        test.skip(
            await page.getByTestId('reader-no-cohort-study').isVisible(),
            `${TASK_NAME} has no material on dev yet`,
        );

        // A cohort can have several studies. Open Study Master Games.
        const study = page.getByTestId('reader-cohort-study').filter({ hasText: TASK_NAME });
        await expect(study).toContainText(TASK_NAME);
        // Only the switch should display the cohort name.
        await expect(page.getByRole('combobox', { name: 'Cohort' })).toContainText(cohort);

        await expect(page.getByTestId('reader-viewing-other')).toHaveCount(0);
        await page.getByRole('combobox', { name: 'Cohort' }).click();
        const other = page.getByRole('option').filter({ hasNotText: cohort }).first();
        const otherCohort = (await other.textContent()) ?? '';
        await other.click();
        await expect(page.getByTestId('reader-viewing-other')).toContainText(otherCohort);
        const tile = page.getByTestId('reader-cohort-browse').first();
        await expect(tile).toBeVisible();

        await tile.getByTestId('reader-continue').click();
        await expect(page).toHaveURL(/\/study\/[^/?]+\?.*cohort=/);
        await expect(page.getByTestId('study-browse-notice')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('study-mark-done')).toHaveCount(0);

        await page.goto('/study');
        await page
            .getByTestId('reader-cohort-study')
            .filter({ hasText: TASK_NAME })
            .getByTestId('reader-continue')
            .click();
        await expect(page).toHaveURL(/\/study\/[^/?]+/);
        // The study page loads the account's games in batches before rendering.
        await expect(page.getByTestId('study-panel')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('study-catalog')).toContainText(TASK_NAME);
    });
});
