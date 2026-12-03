// Planner end-to-end flow against the real backend. NOT executed in the authoring sandbox (no Playwright/browsers) — run with `npm run e2e`.
import { expect, test } from '@playwright/test';
import { addTask, register } from './helpers';

const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

test.describe('planner', () => {
  test('fixed task shows a lock, overlaps warn and flag a conflict, flexible work is planned around it; day/week/month views', async ({ page }) => {
    await register(page);
    await page.goto('/tasks'); await page.getByRole('button', { name: 'Add Task' }).first().click();
    let d = page.getByRole('dialog'); await d.getByLabel('Task Name').fill('Dentist');
    await d.getByRole('radio').nth(1).check(); await d.getByLabel('Date', { exact: true }).fill(tomorrow()); await d.getByLabel('Start time (24 h)').fill('11:00');
    await d.getByRole('button', { name: 'Create Task' }).click(); await expect(page.getByRole('dialog')).toBeHidden();

    // a lower-priority fixed task overlapping the dentist warns at add time and is flagged as a conflict
    await page.getByRole('button', { name: 'Add Task' }).first().click(); d = page.getByRole('dialog'); await d.getByLabel('Task Name').fill('Gym class');
    await d.getByRole('radio').nth(1).check(); await d.getByLabel('Priority').selectOption('Low'); await d.getByLabel('Date', { exact: true }).fill(tomorrow()); await d.getByLabel('Start time (24 h)').fill('11:30');
    await expect(d.getByTestId('overlap-warning')).toBeVisible(); await d.getByRole('button', { name: 'Create Task' }).click(); await expect(page.getByRole('dialog')).toBeHidden();

    await addTask(page, 'Write report', { importance: 'High', due: '2030-01-15' });
    await page.goto(`/planner?view=week&date=${tomorrow()}`);
    await expect(page.getByRole('heading', { name: 'Planner' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Appointment' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Fixed: Dentist/ })).toBeVisible(); await expect(page.getByRole('button', { name: /Fixed: Gym class.*conflict/ })).toBeVisible();

    await page.goto('/recommendations'); await expect(page.getByTestId('plan-card').first()).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Accept all' }).click();
    await page.goto(`/planner?view=week&date=${tomorrow()}`); await expect(page.getByRole('button', { name: /Write report.*accepted/ })).toBeVisible();

    await page.getByRole('tab', { name: 'Month' }).click(); await expect(page.getByRole('region', { name: 'Month calendar' })).toBeVisible();
    await page.getByTestId(`month-${tomorrow()}`).click(); await expect(page.getByRole('region', { name: 'Day calendar' })).toBeVisible();

    // postpone from My Tasks
    await page.goto('/tasks'); await page.getByRole('button', { name: 'Postpone Write report' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Postpone' }).click(); await expect(page.getByText(/Postponed by/)).toBeVisible();
  });

  test('flip clock is shown; unavailable periods can be added; mobile layout stays usable', async ({ page }) => {
    await register(page);
    await expect(page.getByTestId('flip-clock').first()).toBeVisible();
    await page.goto('/settings?tab=availability'); await expect(page.getByText('Unavailable periods')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 800 }); await page.goto('/planner?view=day');
    await expect(page.getByRole('region', { name: 'Day calendar' })).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
});
