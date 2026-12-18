// Render from the actual WebGL engine, without the Agent overlay.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Playwright can be installed in an isolated build tools directory on NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(import.meta.dirname, '../../..');
const art = resolve(root, 'art/scenes/los-angeles/09_review');
const runtime = resolve(
  root,
  'apps/desktop/public/scenes/los-angeles/previews',
);
const origin = 'http://127.0.0.1:' + Number(process.env.LA_PORT || 1420);

async function review() {
  const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
    args: ['--enable-webgl', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1680, height: 1092 },
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.text().includes('GL_INVALID_'))
        errors.push(msg.text());
    });
    await page.route(origin + '/review.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
    );
    await page.goto(origin + '/review.html');
    const views = await page.evaluate(async () => {
      const { createHarbor } =
        await import('/src/terminal/agent/scenes/los-angeles/index.ts');
      const { views } =
        await import('/src/terminal/agent/scenes/los-angeles/config/preset.ts');
      const canvas = document.querySelector('canvas');
      const engine = await createHarbor(
        canvas,
        new AbortController().signal,
        () => window.paint(),
        false,
        'after',
      );
      engine.resize(innerWidth, innerHeight, 1);
      window.paint = () =>
        engine.render(
          4,
          { isDark: false },
          { colorMode: 'emerald', animated: false },
          null,
        );
      window.engine = engine;
      return views.map(([id]) => id);
    });
    mkdirSync(art, { recursive: true });
    mkdirSync(runtime, { recursive: true });
    for (const id of [...views, 'drive']) {
      await page.evaluate((id) => {
        if (id === 'drive') {
          if (!window.engine.setMode('drive'))
            throw new Error('Launch unavailable');
        } else window.engine.focusPreset(id);
        window.paint();
      }, id);
      await page.waitForLoadState('networkidle');
      const data = await page.evaluate(() => {
        window.paint();
        return document
          .querySelector('canvas')
          .toDataURL('image/webp', 0.94)
          .split(',')[1];
      });
      if (errors.length) throw new Error(errors.join('\n'));
      const target = resolve(id === 'overview' ? runtime : art, id + '.webp');
      writeFileSync(target, Buffer.from(data, 'base64'));
      console.log(target);
    }
    await page.evaluate(() => window.engine.dispose());
  } finally {
    await browser.close();
  }
}
review().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
