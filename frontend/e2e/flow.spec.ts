import { expect, test } from '@playwright/test';
import { addTask, register } from './helpers';

// Needs the real Python ML service running on :8000 (the backend's ML_SERVICE_URL).
test.describe('focus sessions, recommendations, dashboard, insights, settings', () => {
  test('focus sessions persist; recommendations propose slots; accept all moves them onto the planner; dashboard reflects it', async ({ page }) => {
    await register(page, 'Flow User');
    await addTask(page, 'Write report', { importance: 'Critical', due: '2030-01-15' }); await addTask(page, 'Gym session', { importance: 'Low' });

    await page.goto('/sessions'); await expect(page.getByText('No sessions yet')).toBeVisible();
    await page.getByLabel('Available Time (minutes)').fill('120'); await page.getByLabel('Longest Free Slot (minutes)').fill('90'); await page.getByRole('button', { name: 'Save Session' }).click();
    await expect(page.getByText('120 min ·')).toBeVisible(); await page.reload(); await expect(page.getByText('120 min ·')).toBeVisible();
    await page.getByLabel('Longest Free Slot (minutes)').fill('999'); await page.getByRole('button', { name: 'Save Session' }).click(); await expect(page.getByText('Cannot exceed the available time')).toBeVisible();

    // the page builds a plan on first visit: small cards with an exact time range, status and priority tags, and a reason
    await page.goto('/recommendations');
    const cards = page.getByTestId('plan-card'); await expect(cards.first()).toBeVisible({ timeout: 45_000 });
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText(/\d{1,2}:\d{2} (AM|PM) – \d{1,2}:\d{2} (AM|PM)/); await expect(cards.first()).toContainText('Proposed');
    await expect(page.getByText(/Score: \d/)).toHaveCount(0);

    // "Drop" means "not this slot": the task comes back in another slot
    const before = await cards.first().innerText(); await cards.first().getByRole('button', { name: 'Drop' }).click();
    await expect(cards).toHaveCount(2); await expect.poll(async () => (await cards.allInnerTexts()).join('|')).not.toContain(before);

    await page.getByRole('button', { name: 'Accept all' }).click(); await expect(page.getByText('No proposals waiting')).toBeVisible();
    await page.goto('/planner'); await expect(page.getByRole('button', { name: /Write report.*accepted/ })).toBeVisible();
    await page.goto('/dashboard'); await expect(page.getByRole('region', { name: "Today's plan" })).toBeVisible();

    // delete a task from the card menu
    await page.goto('/recommendations'); await page.getByTestId('plan-card').first().getByRole('button', { name: /More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Delete task' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete task' }).click();
    await expect(page.getByTestId('plan-card')).toHaveCount(1);
  });

  test('insights render real data with range filter and empty state for new accounts', async ({ page }) => {
    await register(page, 'Insight User'); await page.goto('/insights'); await expect(page.getByText('No data yet').first()).toBeVisible();
    await addTask(page, 'Done thing'); await page.getByLabel('Mark Done thing completed').check();
    await page.goto('/insights'); await expect(page.getByTestId('stat-Total Tasks')).toHaveText('1'); await expect(page.getByTestId('stat-Completion Rate')).toHaveText('100%');
    for (const label of ['Last 30 Days', 'Last 90 Days', 'Last 7 Days']) { await page.getByLabel('Time range').selectOption({ label }); await expect(page.getByRole('heading', { name: 'Task Completion Trend' })).toBeVisible(); }
    await expect(page.locator('.recharts-surface').first()).toBeVisible();
  });

  test('settings: profile, preferences (theme persists across reload), password change, session list', async ({ page }) => {
    await register(page, 'Settings User'); await page.goto('/settings');
    await page.getByLabel('Full Name').fill('Renamed User'); await page.getByRole('button', { name: 'Update Profile' }).click(); await expect(page.getByText('Profile updated')).toBeVisible(); await page.reload(); await expect(page.getByLabel('Full Name')).toHaveValue('Renamed User');
    await page.getByRole('tab', { name: 'Preferences' }).click(); await page.getByLabel('Theme').selectOption('dark'); await page.getByLabel('Default Energy Level').selectOption('High'); await page.getByRole('button', { name: 'Save Preferences' }).click(); await expect(page.getByText('Preferences saved')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('tab', { name: 'Account & Security' }).click(); await expect(page.getByText('This device')).toBeVisible();
    await page.getByLabel('Current Password', { exact: true }).fill('Password123'); await page.getByLabel('New Password', { exact: true }).fill('NewPassword456'); await page.getByLabel('Confirm New Password').fill('NewPassword456'); await page.getByRole('button', { name: 'Change Password' }).click();
    await expect(page.getByText(/Password changed/)).toBeVisible();
  });

  test('two users never see each other\'s data', async ({ browser }) => {
    const a = await (await browser.newContext()).newPage(); const b = await (await browser.newContext()).newPage();
    await register(a, 'User A'); await addTask(a, 'Secret task of A'); await register(b, 'User B'); await b.goto('/tasks');
    await expect(b.getByRole('button', { name: 'Secret task of A' })).toHaveCount(0); await expect(b.getByText('No tasks yet')).toBeVisible();
  });
});

test.describe('public pages', () => {
  test('landing page content and navigation', async ({ page }) => {
    await page.goto('/'); await expect(page.getByRole('heading', { name: 'Know What to Do Next' })).toBeVisible();
    for (const t of ['Smart Recommendations', 'Stay Focused', 'Track Progress']) await expect(page.getByText(t)).toBeVisible();
    await page.getByRole('link', { name: /Get Started Free/ }).click(); await expect(page).toHaveURL(/\/register/);
    await page.goto('/this-page-does-not-exist'); await expect(page.getByText('Page not found')).toBeVisible();
  });
});
