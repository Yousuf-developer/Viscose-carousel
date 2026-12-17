/**
 * Renders the showcase poster video for Viscose to marketing/showcase/viscose.mp4 and .jpg: the carousel
 * exactly as it ships, in its phone layout (360 x 480 CSS px at 2x, so 720 x 960; the dark room, Rosso in front),
 * and the cursor's drop of goo dipping into the front card, opening into VIEW, and pulling back out on a thread
 * of honey that thins and snaps.
 *
 *   npm run dev            # in one terminal
 *   npm run clip           # another (CLIP_URL if the dev server is not on :3000)
 *
 * Needs Playwright and ffmpeg. A paused fake clock drives requestAnimationFrame and performance.now, so every
 * frame advances exactly 1/30 s and nothing drops; CSS transitions run on real time, so before each frame they
 * are paused and set to the fake clock too. The drop leaves from where it rests and comes back to it, so the
 * last frame flows into the first.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const URL = process.env.CLIP_URL ?? 'http://localhost:3000/';
const OUT = join(process.cwd(), 'marketing/showcase');
const WORK = join(OUT, '.frames');
const NAME = 'viscose';
const FPS = 30;
// a phone's width (the tight band, <= 640px), drawn at 2x for a 720 x 960 video
const SIZE = { width: 360, height: 480 };
const DPR = 2;
const MAX_BYTES = 1.5 * 1024 * 1024;

// The drop's path, in CSS px and seconds: from the dark under the card's corner, into it, out the same way.
const REST = [292, 362];
const CARD = [186, 246];
const MOVE = 0.8; // seconds to travel in, and out
const HOLD = 1.2; // seconds in the card, opened into VIEW
const AFTER = 1.3; // seconds back at rest: the thread snaps, the field settles
const POSTER = 0.42; // the poster: this far through the pull out, the thread at full stretch

const file = (i) => `${String(i).padStart(5, '0')}.png`;
const step = 1000 / FPS;
const smooth = (t) => t * t * (3 - 2 * t);

function encode(dir, output, crf) {
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-framerate', String(FPS), '-i', join(dir, '%05d.png'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf),
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
    output,
  ]);
}

// CHROMIUM_PATH: use an installed Chromium when Playwright's own build is not downloaded
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-lcd-text'],
});
try {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });

  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: DPR });
  await page.clock.install();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);

  // CSS animations on the fake clock: each is paused where it starts and moved on with performance.now
  await page.evaluate(() => {
    const born = new WeakMap();
    window.__syncCss = () => {
      const now = performance.now();
      for (const a of document.getAnimations()) {
        if (!born.has(a)) born.set(a, now - (a.currentTime ?? 0));
        a.pause();
        a.currentTime = now - born.get(a);
      }
    };
  });
  const tick = async () => {
    await page.clock.runFor(step);
    await page.evaluate(() => window.__syncCss());
  };

  // the entry: the load counter waits on real image loads, the timeline on the fake clock
  for (let i = 0; i < 300; i++) {
    await tick();
    if (i % 10 === 0) await page.waitForTimeout(20);
  }

  // the drop, parked at rest long enough for the field to settle
  await page.mouse.move(...REST);
  for (let i = 0; i < 2 * FPS; i++) await tick();

  const path = [];
  const travel = ([x0, y0], [x1, y1]) => {
    const n = Math.round(MOVE * FPS);
    for (let i = 1; i <= n; i++) {
      const e = smooth(i / n);
      path.push([x0 + (x1 - x0) * e, y0 + (y1 - y0) * e]);
    }
  };
  const stay = ([x, y], seconds) => {
    for (let i = 0; i < Math.round(seconds * FPS); i++) path.push([x, y]);
  };
  travel(REST, CARD);
  stay(CARD, HOLD);
  const outFrom = path.length;
  travel(CARD, REST);
  stay(REST, AFTER);
  const poster = outFrom + Math.round(POSTER * MOVE * FPS);

  let frames = 0;
  for (const [x, y] of path) {
    await page.mouse.move(x, y);
    await page.screenshot({ path: join(WORK, file(frames++)) });
    await tick();
  }
  await page.close();

  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(WORK, file(poster)), '-q:v', '2', join(OUT, `${NAME}.jpg`)]);

  const output = join(OUT, `${NAME}.mp4`);
  for (const crf of [16, 18, 20, 22, 24, 26, 28]) {
    encode(WORK, output, crf);
    if (statSync(output).size <= MAX_BYTES) {
      console.log(`${NAME}.mp4  ${(frames / FPS).toFixed(2)}s, crf ${crf}, ${(statSync(output).size / 1024).toFixed(0)} KB`);
      break;
    }
  }
  console.log(`${NAME}.jpg  frame ${poster}`);
} finally {
  await browser.close();
  rmSync(WORK, { recursive: true, force: true });
}
