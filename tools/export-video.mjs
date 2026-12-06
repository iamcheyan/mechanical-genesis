/**
 * VIDEO EXPORTER — deterministic, fixed-step, 1920×1080 @ 60 fps.
 *
 *   node tools/export-video.mjs                 # full film → out/mechanical-genesis.mp4
 *   node tools/export-video.mjs --from=10 --to=12 --scale=0.5
 *
 * The renderer is driven frame-by-frame (never by wall-clock), each frame is
 * captured as a PNG on disk, then handed to ffmpeg for H.264 encoding. Frames
 * are a pure function of `frame / fps`, so the output is reproducible and
 * resumable: an interrupted run picks up where it stopped.
 */
import puppeteer from 'puppeteer';
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const arg = (k, d) => {
  const a = process.argv.find(x => x.startsWith(`--${k}=`));
  return a ? a.split('=').slice(1).join('=') : d;
};
const FPS = parseInt(arg('fps', '60'), 10);
const W = parseInt(arg('w', '1920'), 10);
const H = parseInt(arg('h', '1080'), 10);
const DURATION = parseFloat(arg('duration', '64'));
const FROM = parseFloat(arg('from', '0'));
const TO = parseFloat(arg('to', String(DURATION)));
const SCALE = parseFloat(arg('scale', '1'));
const TIER = arg('tier', process.env.MG_TIER || 'high');
const QUALITY = arg('quality', 'high');
const DOF = arg('dof', '1') !== '0';
const OUT = resolve(ROOT, arg('out', 'out'));
const FRAMES = resolve(OUT, 'frames');
const CRF = arg('crf', '17');
const PRESET = arg('preset', 'slow');
const RESUME = arg('resume', '1') !== '0';

const cw = Math.round(W * SCALE / 2) * 2;
const ch = Math.round(H * SCALE / 2) * 2;
const f0 = Math.round(FROM * FPS);
const f1 = Math.round(TO * FPS);
const total = f1 - f0 + 1;

mkdirSync(FRAMES, { recursive: true });
mkdirSync(OUT, { recursive: true });

const log = (s) => process.stdout.write(`\r\x1b[K${s}`);

/* ------------------------- resume support ------------------------- */
const done = new Set();
if (RESUME && existsSync(FRAMES)) {
  for (const f of readdirSync(FRAMES)) {
    const m = f.match(/^(\d+)\.png$/);
    if (m) done.add(parseInt(m[1], 10));
  }
}
let pending = [];
for (let f = f0; f <= f1; f++) if (!done.has(f)) pending.push(f);

console.log(`\n  MECHANICAL GENESIS — export`);
console.log(`  ${cw}×${ch} @ ${FPS}fps   frames ${f0}–${f1} (${total})`);
console.log(`  tier=${TIER} quality=${QUALITY} dof=${DOF ? 'on' : 'off'}  resume=${RESUME ? 'on' : 'off'} (${done.size} cached)`);
console.log(`  rendering ${pending.length} frames\n`);

/* ------------------------- static server ------------------------- */
const PORT = 5310;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1', '--outDir', 'dist'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe']
});
let slog = '';
server.stdout.on('data', d => slog += d);
server.stderr.on('data', d => slog += d);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function up() {
  const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) return; } catch (e) { }
    await wait(250);
  }
  throw new Error('preview server failed:\n' + slog);
}

const browser = await puppeteer.launch({
  protocolTimeout: 3600000,
  headless: 'new',
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    `--window-size=${cw},${ch}`
  ]
});

const page = await browser.newPage();
await page.setViewport({ width: cw, height: ch, deviceScaleFactor: 1 });
const cdp = await page.createCDPSession();
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await page.evaluateOnNewDocument((tier) => { window.__MG_TEXTURE_BUDGET = tier; }, TIER);

let failed = 0;
try {
  await up();
  const url = `http://127.0.0.1:${PORT}/?tier=${TIER}&quality=${QUALITY}&dof=${DOF ? 1 : 0}&pr=1`;
  await page.goto(url, { waitUntil: 'networkidle0', timeout: 180000 });
  await page.waitForFunction('window.__MG__ && window.__MG__._ready', { timeout: 1800000, polling: 1000 });
  await page.evaluate(() => window.__MG_START__);
  await page.waitForFunction('document.getElementById("loader").classList.contains("done")', { timeout: 1800000, polling: 500 });
  await page.evaluate(() => {
    const f = window.__MG__;
    f.transport.pause();
    f.setUIHidden(true);
    f.dofEnabled = window.__MG_DOF__ !== false;
    f.resize(window.innerWidth, window.innerHeight);
  });
  // hide every DOM overlay so the frame is pure picture
  await page.addStyleTag({ content: '#hud,#titles,#loader,#btn-show,.hint{display:none!important}' });

  const t0 = Date.now();
  let rendered = 0;
  for (const f of pending) {
    const time = f / FPS;
    await page.evaluate((tt) => {
      const film = window.__MG__;
      film.transport.seek(tt);
      film.update(tt, true);
    }, time);
    // second pass ensures lazily-compiled shaders settle before capture
    await page.evaluate((tt) => { window.__MG__.update(tt, true); }, time);

    const dataUrl = await page.evaluate(() => {
      const c = document.getElementById('stage');
      const o = document.createElement('canvas');
      o.width = c.width; o.height = c.height;
      const ctx = o.getContext('2d');
      ctx.drawImage(c, 0, 0);
      return o.toDataURL('image/png');
    });
    writeFileSync(join(FRAMES, `${String(f).padStart(5, '0')}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
    rendered++;

    if (rendered % 3 === 0 || rendered === pending.length) {
      const el = (Date.now() - t0) / 1000;
      const rate = rendered / Math.max(el, 0.001);
      const left = (pending.length - rendered) / Math.max(rate, 0.001);
      log(`  frame ${f}/${f1}  ·  ${rendered}/${pending.length}  ·  ${rate.toFixed(2)} fps  ·  ETA ${Math.ceil(left / 60)}m ${Math.round(left % 60)}s`);
    }
  }
  log('\n');
  console.log(`  ✓ ${rendered} frames rendered in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
} catch (err) {
  console.error('\n  RENDER FAILED:', err.message);
  failed = 1;
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

/* ------------------------- encode ------------------------- */
if (!failed) {
  // build a concat list covering exactly f0..f1
  const listPath = join(OUT, 'list.txt');
  const lines = [];
  for (let f = f0; f <= f1; f++) lines.push(`file '${join(FRAMES, `${String(f).padStart(5, '0')}.png`)}'`);
  writeFileSync(listPath, lines.join('\n') + '\n');

  const mp4 = join(OUT, 'mechanical-genesis.mp4');
  console.log(`\n  encoding → ${mp4}`);
  await new Promise((res, rej) => {
    const ff = spawn('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-vf', `fps=${FPS},scale=${W}:${H}:flags=lanczos,format=yuv420p`,
      '-c:v', 'libx264', '-preset', PRESET, '-crf', CRF,
      '-profile:v', 'high', '-level', '4.2',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-r', String(FPS), mp4
    ], { stdio: 'inherit' });
    ff.on('close', code => code === 0 ? res() : rej(new Error('ffmpeg exited ' + code)));
    ff.on('error', rej);
  });
  console.log(`  ✓ encoded ${mp4}`);
}
process.exit(failed);