import { expect, test, type APIRequestContext } from '@playwright/test';
import { seedPortfolio } from './portfolio-fixture';
import { installOfflineReview } from './offline-review';
import { fixVisualDate, stablePage } from './visual-ready';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

// Runs only against the disposable SQLite fixture created by run-fixture.mjs.
test.use({ video: 'off' });
test.beforeAll(async () => { await seedPortfolio('multiple'); });
test.afterAll(async () => { await seedPortfolio('multiple'); });

async function login(request: APIRequestContext) {
  const password = process.env.VISUAL_CAREER_PASSWORD;
  if (!password || !process.env.VISUAL_PAYLOAD_FIXTURE_STATE || !process.env.PAYLOAD_DATA_DIR) {
    throw new Error('Authenticated portfolio captures require the isolated Payload fixture.');
  }
  const data = { email: 'visual-career@example.invalid', password };
  if (!(await request.post('/api/users/login', { data })).ok()) {
    expect((await request.post('/api/users/first-register', { data })).status()).toBe(200);
  }
}

async function draft(request: APIRequestContext) {
  const techResponse = await request.post('/api/technologies?draft=true', { data: {
    name: 'Preview library', slug: 'preview-library', category: 'Libraries', iconKey: 'logos:python',
  } });
  expect(techResponse.status()).toBe(201);
  const technology = (await techResponse.json()).doc;
  const created = await request.post('/api/projects?locale=en&draft=true', { data: {
    title: 'Selected draft study', slug: 'selected-draft-study', type: 'Research', year: '2026',
    summary: 'I compared two layouts to make the experiment easier to inspect.',
    previewImages: [{ url: '/work-previews/llm-experiment.png', label: 'Draft experiment design' }],
    technologies: [{ technology: technology.id, importance: 'primary' }],
  } });
  expect(created.status()).toBe(201);
  const project = (await created.json()).doc;
  const translated = await request.patch(`/api/projects/${project.id}?locale=it&draft=true`, { data: {
    summary: 'Ho confrontato due layout per rendere più leggibile l’esperimento.',
    previewImages: [{ id: project.previewImages[0].id, url: '/work-previews/llm-experiment.png', label: 'Schema sperimentale in bozza' }],
  } });
  expect(translated.status()).toBe(200);
  // An unrelated incomplete draft must not prevent this selected preview from rendering.
  const unrelated = await request.post('/api/projects?locale=en&draft=true', { data: {
    title: 'Unselected private draft', slug: 'unselected-private-draft', summary: 'UNSELECTED PRIVATE CONTENT',
  } });
  expect(unrelated.status()).toBe(201);
  return { project, technology, unrelated: (await unrelated.json()).doc };
}

test('single-image caption keeps keyboard focus visible below the 260px container breakpoint', async ({ context }, testInfo) => {
  await installOfflineReview(context);
  await login(context.request);
  const { project, technology, unrelated } = await draft(context.request);
  const captures = await mkdtemp(join(tmpdir(), 'portfolio-gallery-focus-'));
  const images: string[] = [];
  try {
    for (const forcedColors of ['none', 'active'] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const page = await context.newPage();
        try {
          await page.setViewportSize({ width: 320, height: 900 });
          await fixVisualDate(page);
          await page.addInitScript(value => localStorage.setItem('theme', value), theme);
          await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce', forcedColors });
          expect((await page.goto('/en/about?preview=1&previewSource=portfolio&project=selected-draft-study'))?.status()).toBe(200);
          const caption = page.locator('.gallery-caption');
          const expand = page.locator('[data-media-enlarge]:visible');
          await expect(caption).toContainText('Draft experiment design');
          await expect(expand).toHaveCount(1);
          await stablePage(page);
          for (let step = 0; step < 40 && !(await expand.evaluate(el => el === document.activeElement)); step++) {
            await page.keyboard.press('Tab');
          }
          await expect(expand).toBeFocused();
          expect(await expand.evaluate(el => el.matches(':focus-visible'))).toBe(true);
          await expect(expand).toHaveCSS('outline-style', 'solid');
          await expect(expand).toHaveCSS('outline-width', '2px');
          const container = page.locator('.media-details');
          await expect(container).toHaveCSS('container-type', 'inline-size');
          expect((await container.boundingBox())!.width).toBeLessThanOrEqual(260);
          const toolbar = (await page.locator('.media-toolbar').boundingBox())!;
          const text = (await caption.boundingBox())!;
          const action = (await expand.boundingBox())!;
          expect(toolbar.width).toBeLessThanOrEqual(260);
          expect(text.x).toBeGreaterThanOrEqual(toolbar.x);
          expect(text.x + text.width).toBeLessThanOrEqual(action.x - 4);
          expect(action.x + action.width).toBeLessThanOrEqual(toolbar.x + toolbar.width);
          expect(Math.abs(text.y + text.height / 2 - action.y - action.height / 2)).toBeLessThan(1);
          await expect(expand).toBeInViewport();
          const capture = join(captures, `${theme}-${forcedColors}.png`);
          await page.screenshot({ path: capture, animations: 'disabled' });
          images.push(capture);
        } finally {
          await page.close();
        }
      }
    }
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...images.flatMap(path => ['-i', path]),
      '-filter_complex', 'hstack=inputs=4', '-frames:v', '1', '-threads', '1',
      testInfo.outputPath('portfolio-single-image-keyboard-focus-320-light-dark-forced-colors.png')]);
  } finally {
    for (const id of [project.id, unrelated.id]) expect((await context.request.delete(`/api/projects/${id}`)).ok()).toBeTruthy();
    expect((await context.request.delete(`/api/technologies/${technology.id}`)).ok()).toBeTruthy();
    await rm(captures, { recursive: true, force: true });
  }
});

for (const locale of ['en', 'it'] as const) {
  for (const width of [1280, 390]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${locale} ${width}px ${theme}: authenticated selected portfolio draft and incomplete translation`, async ({ page, context }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await installOfflineReview(context);
        await fixVisualDate(page);
        const request = page.request;
        await login(request);
        const { project, technology, unrelated } = await draft(request);
        const captureDirectory = await mkdtemp(join(tmpdir(), 'portfolio-preview-capture-'));
        const selectedCapture = join(captureDirectory, 'selected.png');
        const incompleteCapture = join(captureDirectory, 'incomplete.png');
        try {
          await page.addInitScript(value => localStorage.setItem('theme', value), theme);
          await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
          const preview = `/${locale}/about?preview=1&previewSource=portfolio&project=selected-draft-study`;
          const response = await page.goto(preview);
          expect(response?.status()).toBe(200);
          await expect(page.getByRole('heading', { name: 'Selected draft study', exact: true })).toBeVisible();
          await expect(page.locator('[data-work-content]')).toContainText(locale === 'en'
            ? 'I compared two layouts' : 'Ho confrontato due layout');
          const caption = page.locator('.gallery-caption');
          await expect(caption).toContainText(locale === 'en' ? 'Draft experiment design' : 'Schema sperimentale in bozza');
          const expand = page.locator('[data-media-enlarge]:visible');
          await expect(expand).toHaveCount(1);
          const action = (await expand.boundingBox())!;
          const text = (await caption.boundingBox())!;
          expect(text.x + text.width).toBeLessThanOrEqual(action.x);
          expect(Math.abs(text.y + text.height / 2 - action.y - action.height / 2)).toBeLessThan(1);
          const stack = page.locator('summary[data-stack-name="Preview library"]');
          await expect(stack).toBeVisible();
          await page.getByRole('heading', { name: 'Selected draft study', exact: true }).scrollIntoViewIfNeeded();
          await stack.click();
          await expect(page.locator('[data-work-stack-label]')).toContainText('Preview library');
          await stablePage(page);
          await expect(page.getByText('UNSELECTED PRIVATE CONTENT')).toHaveCount(0);
          await page.screenshot({ path: selectedCapture, fullPage: false, animations: 'disabled' });

          // Clear only the selected locale. Preview must keep the draft usable without
          // substituting the other language or allowing it onto the public page.
          const incomplete = await request.patch(`/api/projects/${project.id}?locale=${locale}&draft=true`, { data: {
            summary: '', previewImages: [{ id: project.previewImages[0].id, url: '/work-previews/llm-experiment.png', label: '' }],
          } });
          expect(incomplete.status()).toBe(200);
          await page.evaluate(() => window.postMessage({ type: 'payload-document-event' }, window.location.origin));
          await expect(page.getByRole('heading', { name: 'Selected draft study', exact: true })).toBeVisible();
          await expect(page.locator('[data-work-content]')).not.toContainText('I compared two layouts');
          await expect(page.locator('[data-work-content]')).not.toContainText('Ho confrontato due layout');
          await expect(caption).toHaveText('1 / 1');
          await expect(page.locator('summary[data-stack-name="Preview library"]')).toBeVisible();
          await page.locator('.gallery-caption').scrollIntoViewIfNeeded();
          await stablePage(page);
          await page.screenshot({ path: incompleteCapture, fullPage: false, animations: 'disabled' });
          execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', selectedCapture, '-i', incompleteCapture, '-filter_complex', 'hstack', '-frames:v', '1', '-threads', '1', testInfo.outputPath(`portfolio-selected-and-incomplete-draft-${locale}-${width}-${theme}.png`)]);
          expect((await page.goto(`/${locale}/about`))?.status()).toBe(200);
          await expect(page.getByRole('heading', { name: 'Selected draft study', exact: true })).toHaveCount(0);
          await expect(page.locator('summary[data-stack-name="Preview library"]')).toHaveCount(0);
        } finally {
          for (const id of [project.id, unrelated.id]) expect((await request.delete(`/api/projects/${id}`)).ok()).toBeTruthy();
          expect((await request.delete(`/api/technologies/${technology.id}`)).ok()).toBeTruthy();
          await rm(captureDirectory, { recursive: true, force: true });
        }
      });
    }
  }
}
