// Run with Node and @playwright/test resolvable (install locally or use NODE_PATH).
// QA_OUT must point outside the published website; no server stays alive after exit.
const { chromium, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.env.QA_OUT || path.join(root, '..', 'company-qa'));
assert(!out.startsWith(root + path.sep) && out !== root, 'QA_OUT must be outside the site');
fs.mkdirSync(out, { recursive: true });
const results = [];
const heroFilm = 'https://framerusercontent.com/assets/B1E36n5Z6jDij8UJYkjAIGrRups.mp4';

const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); return res.end();
  }
  const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp' }[path.extname(file)];
  res.setHeader('Content-Type', type || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ ...(process.env.QA_CHROMIUM_PATH ? { executablePath: process.env.QA_CHROMIUM_PATH } : { channel: process.env.QA_BROWSER || 'msedge' }), headless: true });
    // Link crawlers read the initial HTML and fetch the image in a separate request.
    const crawler = await browser.newContext({ javaScriptEnabled: false, reducedMotion: 'reduce' });
    try {
      const page = await crawler.newPage();
      const publicOrigin = 'https://esgology.co.kr';
      const imagePath = '/assets/esgology-share-logo-v1.png';
      for (const pathname of ['/', '/product.html', '/contact.html', '/careers.html']) {
        await page.goto(origin + pathname);
        await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', publicOrigin + pathname);
        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', publicOrigin + imagePath);
        await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', publicOrigin + imagePath);
      }
      const response = await page.request.get(origin + imagePath);
      assert.equal(response.status(), 200);
      assert.equal(response.headers()['content-type'], 'image/png');
      const png = await response.body();
      assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
    } finally {
      await crawler.close();
    }
    // A one-second synthetic clip verifies playback controls without relying on the external CDN.
    const playback = await browser.newContext({ viewport: { width: 375, height: 812 } });
    try {
      const page = await playback.newPage();
      await page.route(heroFilm, route => route.fulfill({
        contentType: 'video/webm', path: path.join(__dirname, 'fixtures/playback.webm'),
      }));
      await page.goto(origin);
      const video = page.locator('#hero-video'), toggle = page.locator('#video-toggle');
      await expect(video).toHaveCSS('opacity', '1');
      await expect.poll(() => video.evaluate(el => el.currentTime)).toBeGreaterThan(0);
      await expect(toggle).toHaveAccessibleName('영상 일시정지');
      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAccessibleName('영상 재생');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(toggle).toBeHidden();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(toggle).toBeVisible();
      await expect.poll(() => video.evaluate(el => el.paused)).toBe(true);
      await toggle.focus();
      await page.keyboard.press('Space');
      await expect(toggle).toHaveAccessibleName('영상 일시정지');
      await expect.poll(() => video.evaluate(el => el.paused)).toBe(false);
    } finally {
      await playback.close();
    }
    // Hold the large media response and the deferred script independently, as on a cold visit.
    const cold = await browser.newContext();
    try {
      const page = await cold.newPage();
      let sendFilm, sendScript;
      const scriptGate = new Promise(resolve => { sendScript = resolve; });
      const filmGate = new Promise(resolve => { sendFilm = resolve; });
      const requests = [];
      page.on('request', req => requests.push(req.url()));
      await page.route('**/site.js*', async route => { await scriptGate; await route.continue(); });
      await page.route(heroFilm, async route => {
        await filmGate;
        await route.fulfill({contentType:'video/webm', path:path.join(__dirname,'fixtures/playback.webm')});
      });
      await page.goto(origin, {waitUntil:'commit'});
      await expect.poll(() => requests.includes(heroFilm)).toBe(true);
      const frame = page.locator('.hero-frame');
      await expect(frame).toHaveCSS('background-image','none');
      await expect(page.locator('#hero-video')).toHaveCSS('opacity','1');
      assert(!requests.some(url => url.endsWith('/hero-atrium.webp')));
      sendFilm();
      await expect.poll(() => page.locator('#hero-video').evaluate(el => el.currentTime)).toBeGreaterThan(0);
      sendScript();
      await expect(page.locator('#video-toggle')).toHaveAccessibleName('영상 일시정지');
    } finally {
      await cold.close();
    }
    for (const javaScriptEnabled of [true, false]) {
      for (const reducedMotion of ['no-preference', 'reduce']) {
        for (const [width, height] of [[1440,960],[768,960],[375,812],[320,568],[1440,600],[1920,740]]) {
          const context = await browser.newContext({ viewport: { width, height }, javaScriptEnabled, reducedMotion });
          const page = await context.newPage();
          const errors = [], external = [];
          page.on('pageerror', e => errors.push(e.message));
          await page.route('**/*', route => {
            if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
            return route.continue();
          });
          await page.goto(origin);
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href','https://esgology.co.kr/');
          await expect(page.locator('meta[name="description"]')).not.toHaveAttribute('content',/시안|교체 예정/);
          await page.evaluate(async () => {
            await Promise.all([...document.images].map(img => { img.loading = 'eager'; return img.decode(); }));
          });
          assert(await page.evaluate(() => [...document.images].every(img => new URL(img.currentSrc).pathname.endsWith('.webp'))), 'images must use delivery WebP');
          if (width <= 600 || height < 800 || reducedMotion === 'reduce' || !javaScriptEnabled) {
            const backgrounds = await page.locator('.scene-copy').evaluateAll(elements => elements.map(el => getComputedStyle(el).backgroundImage));
            assert.equal(backgrounds.length, 3);
            for (const background of backgrounds) {
              const match = /url\("([^"\n]+)"\)/.exec(background);
              assert(match, `missing mobile scene image: ${background}`);
              const url = new URL(match[1]);
              assert.equal(url.origin, origin);
              assert(url.pathname.endsWith('.webp'));
              const response = await page.request.get(url.href);
              assert.equal(response.status(), 200);
              assert.equal(response.headers()['content-type'], 'image/webp');
            }
          }
          const video = page.locator('#hero-video');
          const allowMotion = javaScriptEnabled && reducedMotion === 'no-preference';
          await expect(video).toHaveAttribute('data-src', heroFilm);
          if (allowMotion) {
            await expect.poll(() => video.evaluate(el => !!el.error)).toBe(true);
            await expect(page.locator('.hero-frame')).toHaveClass(/film-fallback/);
            await expect(video).toBeHidden();
          } else {
            await expect(video).not.toHaveAttribute('src', /./);
          }
          await expect(page.locator('#video-toggle')).toBeHidden();
          if (javaScriptEnabled) {
            await expect(page.locator('.hero-frame')).toHaveCSS('background-image', /hero-atrium\.webp/);
          } else {
            await expect(page.locator('.hero-fallback')).toBeVisible();
          }
          const frame = page.locator('.hero-frame');
          await expect(frame).toHaveCSS('border-radius','0px');
          const bounds = await frame.boundingBox();
          assert.equal(bounds.x, 0);
          assert.equal(bounds.width, width);
          assert.equal(bounds.height, height);
          await page.evaluate(() => scrollBy({top:120,behavior:'instant'}));
          assert.equal(Math.round((await frame.boundingBox()).y), -120);
          assert.equal(Math.round((await page.locator('#intro').boundingBox()).y), height - 120);
          await page.evaluate(() => scrollTo({top:0,behavior:'instant'}));
          assert.equal(new Set(await page.locator('.case-card img').evaluateAll(els => els.map(el => el.getAttribute('src')))).size,3);
          await expect(page.locator('.case-card img').nth(2)).toHaveAttribute('src','assets/transition.webp');
          await expect(page.locator('.closing-forest')).toHaveCSS('background-image',/assets\/closing-forest\.webp/);
          await expect(page.locator('.workspace-example')).toContainText('원본 검토');
          await expect(page.locator('.workspace-example')).toContainText('375 MWh');
          await expect(page.locator('.capture-label')).toContainText('화면 예시');
          await expect(page.locator('.product-caption')).toContainText('자료 → 관계 지도 → 원본 대조 → 정정 이력');
          await expect(page.locator('body')).not.toContainText('출시 준비 중인 버전');
          await expect(page.locator('body')).not.toContainText('AI 답변 연결은 준비 중');
          await expect(page.locator('body')).not.toContainText('일은 계속되니까');
          await expect(page.locator('.product-capture a')).toHaveAttribute('href','https://esgcheck.kr/#demo');
          assert.equal(await page.locator('.app-window').count(),0);

          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `overflow ${width}x${height}`);
          await expect(page.locator('h1')).toBeVisible();
          const heroBounds = await page.locator('.hero-copy').boundingBox();
          assert(heroBounds.y >= 70, `hero overlaps nav: ${width}x${height}`);
          await page.keyboard.press('Tab');
          await expect(page.locator('.skip')).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page).toHaveURL(/#intro$/);
          for (const link of ['product.html','contact.html','careers.html']) {
            const response = await page.request.get(`${origin}/${link}`);
            assert.equal(response.status(), 200);
            assert((await response.text()).includes('<html lang="ko">'));
          }
          await expect(page.locator('a[href="https://esgcheck.kr/"]').first()).toBeAttached();
          if (javaScriptEnabled) {
            const trigger = page.locator('.closing [data-contact]');
            await trigger.click();
            await expect(page.locator('#contact-dialog')).toBeVisible();
            await expect(page.locator('#contact-dialog a')).toHaveAttribute('href', 'mailto:esgcheck@gmail.com');
            await page.keyboard.press('Escape');
            await expect(page.locator('#contact-dialog')).not.toBeVisible();
            await expect(trigger).toBeFocused();
            await page.locator('#credits-open').click();
            await expect(page.locator('#credits-dialog')).toContainText('AI로 생성한');
            await expect(page.locator('#credits-dialog')).toContainText('당사 시설이나 고객 사례를 촬영한 사진이 아닙니다');
            await page.locator('#credits-dialog [data-close]').click();
            const animated = width > 600 && height >= 800 && reducedMotion !== 'reduce';
            if (animated) {
              for (let i=0; i<3; i++) {
                await page.locator(`[data-scene="${i}"]`).click();
                await expect(page.locator('#scene-counter')).toHaveText(`0${i+1} / 03`);
                await expect(page.locator('.scene-copy[aria-hidden="false"]')).toHaveCount(1);
                await expect(page.locator('.scene-copy.active')).toHaveCSS('opacity', '1');
                await expect(page.locator('.scene.active')).toHaveCSS('opacity', '1');
              }
              if (width === 1440) {
                await page.screenshot({ path: path.join(out, 'approach.png') });
                await page.emulateMedia({ reducedMotion: 'reduce' });
                await expect(page.locator('html')).not.toHaveClass(/scenes-animated/);
                await expect(page.locator('.scene-copy[aria-hidden]')).toHaveCount(0);
                await expect(page.locator('.hero-copy')).not.toHaveAttribute('inert', '');
                await page.emulateMedia({ reducedMotion: 'no-preference' });
                await expect(page.locator('html')).toHaveClass(/scenes-animated/);
              }
            } else {
              for (let i=0; i<3; i++) await expect(page.locator('.scene-copy').nth(i)).toBeVisible();
              await expect(page.locator('.scene-copy[aria-hidden]')).toHaveCount(0);
            }
          } else {
            for (let i=0; i<3; i++) await expect(page.locator('.scene-copy').nth(i)).toBeVisible();
            await expect(page.locator('.script-notice')).toBeVisible();
          }
          if (javaScriptEnabled && reducedMotion === 'no-preference' && [1440,375].includes(width) && height > 700) {
            await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
            await expect(page.locator('.hero-copy')).not.toHaveAttribute('inert','');
            await page.screenshot({ path: path.join(out, `hero-${width}.png`) });
            await page.locator('#product').scrollIntoViewIfNeeded();
            await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
            await page.locator('#product').screenshot({ path: path.join(out, `product-${width}.png`) });
          }
          assert.deepEqual(errors, []);
          assert.deepEqual([...new Set(external)], allowMotion ? [heroFilm] : []);
          results.push({ width, height, javaScriptEnabled, reducedMotion, status: 'PASS' });
          await context.close();
        }
      }
    }
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ cases: results.length, results }, null, 2));
    console.log(JSON.stringify({ cases: results.length, status: 'PASS', output: out }));
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
