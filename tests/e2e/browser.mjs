import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CHROMIUM_PATH = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const BASE_URL = 'http://localhost:3000';

const ALL_VIEWPORTS = [
  { name: 'Desktop 1920px', width: 1920, height: 1080 },
  { name: 'Desktop 1440px', width: 1440, height: 900 },
  { name: 'Laptop 1366px', width: 1366, height: 768 },
  { name: 'Tablet Landscape 1024px', width: 1024, height: 768 },
  { name: 'Tablet Portrait 768px', width: 768, height: 1024 },
  { name: 'Mobile 430px', width: 430, height: 932 },
  { name: 'Mobile 390px', width: 390, height: 844 },
  { name: 'Small Mobile 360px', width: 360, height: 780 },
];

async function assertNoOverflow(page, label, viewports = ALL_VIEWPORTS) {
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(90);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (overflow.scrollWidth > overflow.innerWidth) {
      throw new Error(
        `${label} horizontal overflow on ${vp.name}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
      );
    }
  }
}

async function runBrowserAudit() {
  if (!fs.existsSync(CHROMIUM_PATH)) {
    throw new Error(`Chromium binary not found at ${CHROMIUM_PATH}`);
  }

  const browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 500) {
        failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Public Landing Page across all 8 viewports
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Your Documents Hold the Answers.');
    await assertNoOverflow(page, 'Landing Page');

    // 2. Test protected Next.js route redirect when signed out
    await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Sign in to FolioBrief', { timeout: 10000 });
    await assertNoOverflow(page, 'Login Page');

    // Test Back to Home on Login page
    await page.click('button:has-text("Back to Home")');
    await page.waitForSelector('text=Your Documents Hold the Answers.');

    // Navigate to Signup page via Hero CTA "Start for Free"
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('button:has-text("Start for Free")');
    await page.waitForSelector('text=Create your workspace');
    await assertNoOverflow(page, 'Signup Page');

    // 3. Sign up via real UI
    await page.setViewportSize({ width: 1440, height: 900 });
    const testEmail = `e2e_${Date.now()}@example.com`;
    const testPass = 'PlaywrightPass123!';
    await page.fill('#auth-name', 'Elena Playwright');
    await page.fill('#auth-email', testEmail);
    await page.fill('#auth-password', testPass);
    await page.click('button[type="submit"]');

    await page.waitForSelector('text=Welcome back, Elena', { timeout: 15000 });

    // 4. Verify Processing Monitor is NOT in the user-facing sidebar
    const monitorSidebarCount = await page
      .locator('aside a:has-text("Processing Monitor"), aside button:has-text("Processing Monitor")')
      .count();
    if (monitorSidebarCount > 0) {
      throw new Error('Processing Monitor should not appear in the user-facing sidebar!');
    }

    // Verify all expected sidebar links exist (Next.js <Link> anchors + Sign Out <button>)
    for (const label of ['Home', 'Dashboard', 'My Documents', 'AI Conversations', 'Settings', 'User Profile']) {
      const count = await page.locator(`aside a:has-text("${label}")`).count();
      if (count === 0) {
        throw new Error(`Missing sidebar link: ${label}`);
      }
    }
    const signOutCount = await page.locator('aside button:has-text("Sign Out")').count();
    if (signOutCount === 0) {
      throw new Error('Missing sidebar Sign Out button');
    }

    // Test collapsible sidebar toggle on desktop
    await page.click('button[aria-label="Collapse sidebar"]');
    await page.waitForSelector('button[aria-label="Expand sidebar"]');
    await page.click('button[aria-label="Expand sidebar"]');
    await page.waitForSelector('button[aria-label="Collapse sidebar"]');

    // Check Dashboard responsiveness across all 8 viewports
    await assertNoOverflow(page, 'Dashboard');

    // Check session persistence across reload
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('text=Welcome back, Elena', { timeout: 15000 });

    // 5. Test Home navigation (does NOT sign out)
    await page.click('aside a:has-text("Home")');
    await page.waitForSelector('text=Your Documents Hold the Answers.');
    await page.waitForSelector('button:has-text("Open Dashboard")');
    await page.click('button:has-text("Open Dashboard")');
    await page.waitForSelector('text=Welcome back, Elena', { timeout: 10000 });

    // 6. Test Mobile hamburger drawer at 360px
    await page.setViewportSize({ width: 360, height: 780 });
    await page.click('button[aria-label="Open navigation menu"]');
    await page.waitForSelector('button[aria-label="Close navigation menu"]');
    await page.click('div.fixed a:has-text("My Documents")');
    await page.waitForSelector('text=Drop PDF, DOCX, CSV');

    await page.setViewportSize({ width: 1440, height: 900 });

    // 7. Upload a real Markdown table file in My Documents
    const sampleMdPath = path.resolve('/tmp', 'Enterprise_Pricing.md');
    fs.writeFileSync(
      sampleMdPath,
      '# Enterprise Pricing\n\n| Plan | Price | Seats |\n| --- | --- | --- |\n| Pro | $99/mo | 10 |\n| Enterprise | $499/mo | Unlimited |\n',
      'utf8'
    );

    const fileInput = await page.locator('input[type="file"]').nth(1);
    await fileInput.setInputFiles(sampleMdPath);
    fs.unlinkSync(sampleMdPath);

    await page.waitForSelector('text=Enterprise Pricing', { timeout: 60000 });
    await page.waitForSelector('text=v1 · Ready', { timeout: 60000 });
    await assertNoOverflow(page, 'My Documents');

    // 8. Open Document Detail Page by clicking document title
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('article button:has-text("Enterprise Pricing")');
    await page.waitForSelector('text=Document Briefing', { timeout: 10000 });
    await page.waitForSelector('text=Version History (1)', { timeout: 10000 });
    await assertNoOverflow(page, 'Document Detail');

    // Return to My Documents and verify Inspect Parsed modal -> Tables Only
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('button:has-text("Back to My Documents")');
    await page.waitForSelector('button:has-text("Inspect parsed")');
    await page.click('button:has-text("Inspect parsed")');
    await page.waitForSelector('button:has-text("Tables Only")');
    await page.click('button:has-text("Tables Only")');
    await page.waitForSelector('td:has-text("$499/mo")');
    await page.click('button[aria-label="Close inspector"]');

    // 9. Chat with document and inspect citations across all 8 viewports
    await page.click('button:has-text("Chat")');
    await page.waitForSelector('textarea');
    await page.fill('textarea', 'What is the Enterprise plan price and seat limit?');
    await page.click('button:has-text("Send")');

    await page.waitForSelector('text=$499/mo', { timeout: 45000 });
    await page.waitForSelector('text=Source Citation Panel', { timeout: 15000 });
    await page.waitForSelector('button[title*="What is the Enterprise plan price"]', { timeout: 10000 });
    await assertNoOverflow(page, 'AI Chat Workspace');

    // Close citation panel on mobile and verify composer & Conversations drawer button reachable
    await page.setViewportSize({ width: 360, height: 780 });
    await page.click('button[aria-label="Close source citation panel"]');
    await page.locator('button:has-text("Conversations") >> visible=true').first().waitFor({ timeout: 5000 });

    // 10. Check User Profile and Settings across all 8 viewports
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('aside a[aria-label="User Profile"]');
    await page.waitForSelector('text=Account Information');
    await assertNoOverflow(page, 'User Profile');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('aside a[aria-label="Settings"]');
    await page.waitForSelector('text=Account & Workspace Settings');
    await assertNoOverflow(page, 'Settings');

    // 11. Sign Out (with confirmation modal) -> redirects to Landing Page -> protected route blocked
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('aside button[aria-label="Sign Out"]');
    await page.waitForSelector('text=Sign out of FolioBrief?');
    await page.click('div[role="dialog"] button:has-text("Sign Out")');
    await page.waitForSelector('text=Your Documents Hold the Answers.', { timeout: 10000 });

    // Confirm protected Next.js URL redirects to login after logout
    await page.goto(`${BASE_URL}/documents`, { waitUntil: 'networkidle' });
    await page.waitForSelector('text=Sign in to FolioBrief', { timeout: 10000 });

    // 12. Sign back in and clean up uploaded doc
    await page.fill('#auth-email', testEmail);
    await page.fill('#auth-password', testPass);
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=Welcome back, Elena', { timeout: 15000 });

    await page.click('aside a[aria-label="My Documents"]');
    await page.waitForSelector('button:has-text("Delete")');
    await page.click('button:has-text("Delete")');
    await page.click('button:has-text("Confirm delete")');
    await page.waitForSelector('text=No documents uploaded yet', { timeout: 15000 });

    const brokenImages = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('img')).filter(
        (img) => !img.complete || img.naturalWidth === 0
      ).length;
    });

    if (consoleErrors.length > 0) {
      throw new Error(`Console errors detected: ${consoleErrors.join(' | ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught page errors detected: ${pageErrors.join(' | ')}`);
    }
    if (failedRequests.length > 0) {
      throw new Error(`HTTP 5xx errors detected: ${failedRequests.join(' | ')}`);
    }
    if (brokenImages > 0) {
      throw new Error(`Broken images detected: ${brokenImages}`);
    }

    console.log(
      'PLAYWRIGHT_E2E_PASSED: Next.js App Router + Express backend, auth redirects, Home/Sign Out, sidebar cleanup, Profile, Document Detail, Chat citations, Delete, and all 8 viewports verified with 0 errors.'
    );
  } finally {
    await browser.close();
  }
}

runBrowserAudit().catch((err) => {
  console.error('PLAYWRIGHT_E2E_FAILED:', err);
  process.exit(1);
});
