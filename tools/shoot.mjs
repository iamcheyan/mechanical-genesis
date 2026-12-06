/**
 * Headless still-frame renderer.
 *
 *   node tools/shoot.mjs 12.5 26 40 --out shots/
 *
 * Boots the film in headless Chrome (SwiftShader), seeks the transport to the
 * requested film times and writes graded PNGs. Used to art-direct the piece
 * and to smoke-test every shader path.
 */
import puppeteer from 'puppeteer';
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const args = process.argv.slice(2);
const times = args.filter(a => !a.startsWith('--')).map(Number);
const SHOT_SHOTS = process.env.MG_SHOTS === '1';
const outDir = resolve(ROOT, (args.find(a => a.startsWith('--out=')) || '--out=shots').split('=')[1]);
const W = parseInt((args.find(a => a.startsWith('--w=')) || '--w=1280').split('=')[1], 10);
const H = parseInt((args.find(a => a.startsWith('--h=')) || '--h=720').split('=')[1], 10);
const PORT = 5199;

if (!times.length) { console.error('usage: node tools/shoot.mjs <t1> <t2> ... [--out=dir] [--w=1280] [--h=720]'); process.exit(1); }
mkdirSync(outDir, { recursive: true });

/* ---- static server ---- */
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1', '--outDir', 'dist'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => serverLog += d);
server.stderr.on('data', d => serverLog += d);

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function waitForServer(timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/`);
      if (r.ok) return true;
    } catch (e) { /* not up yet */ }
    await wait(250);
  }
  throw new Error('preview server never came up:\n' + serverLog);
}

const TIER = process.env.MG_TIER || 'low';
const browser = await puppeteer.launch({
  protocolTimeout: 900000,
  headless: 'new',
  args: [
    '--no-sandbox', '--disable-setuid-sandbox',
    '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    `--window-size=${W},${H}`
  ]
});

const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
const cdp = await page.createCDPSession();
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await page.evaluateOnNewDocument((tier, dbg) => {
  window.__MG_TEXTURE_BUDGET = tier;
  if (dbg) {
    // exposed for art-direction passes: no fog / no DOF / isolate a group
    window.__DBG__ = (f, t) => {
      if (dbg.includes('nofog') && f.scene.fog) f.scene.fog.density = 0;
      if (dbg.includes('nodof')) f.dofEnabled = false;
      if (dbg.includes('nobloom')) f.post.gradeMat.uniforms.uBloom.value = 0;
      if (dbg.includes('flat')) { f.scene.fog.density = 0; f.dofEnabled = false; }
      const iso = dbg.match(/only=(\w+)/);
      if (iso) {
        const g = { seed: f.seed.root, tree: f.tree.root, ecology: f.ecology.root, studio: f.studio.root };
        for (const k in g) g[k].visible = (k === iso[1]);
      }
    };
  }
}, TIER, process.env.MG_DBG || '');
console.log(`  texture tier: ${TIER}  (${W}x${H})`);
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));

let exitCode = 0;
try {
  await waitForServer();
  const Q = [process.env.MG_QUERY, process.env.MG_EXTRA].filter(Boolean).join('&');
  await page.goto(`http://127.0.0.1:${PORT}/?${Q}`, { waitUntil: 'networkidle0', timeout: 120000 });
  await page.waitForFunction('window.__MG__ && window.__MG__._ready', { timeout: 900000, polling: 1000, timeoutMessage: 'film never became ready' });
  await page.evaluate(() => window.__MG_START__);
  await page.waitForFunction('document.getElementById("loader").classList.contains("done")', { timeout: 300000, polling: 300 });
  await page.evaluate(() => {
    const f = window.__MG__;
    f.transport.pause();
    f.setQuality(window.__QUALITY__ || 'high');
    f.resize(window.innerWidth, window.innerHeight);
  });

  for (const t of times) {
    const t0 = Date.now();
    await page.evaluate((tt) => {
      const f = window.__MG__;
      // debug hook: ?nofog=1 to see geometry without atmospheric attenuation
      if (window.__NOFOG__ && f.scene.fog) { f.scene.fog.density = 0; }
      f.transport.seek(tt);
      f.update(tt);
      if (window.__NOFOG__ && f.scene.fog) { f.scene.fog.density = 0; }
    }, t);
    // a couple of extra frames so async shader compilation settles
    await page.evaluate((tt) => { window.__MG__.update(tt); }, t);
    if (process.env.MG_UI === '1') {
      const buf = await page.screenshot({ type: 'png' });
      const { writeFileSync } = await import('node:fs');
      writeFileSync(resolve(outDir, `t${t.toFixed(2).padStart(6, '0')}.png`), buf);
    } else {
      const dataUrl = await page.evaluate(() => {
        const c = document.getElementById('stage');
        const o = document.createElement('canvas');
        o.width = c.width; o.height = c.height;
        o.getContext('2d').drawImage(c, 0, 0);
        return o.toDataURL('image/png');
      });
      const { writeFileSync } = await import('node:fs');
      writeFileSync(resolve(outDir, `t${t.toFixed(2).padStart(6, '0')}.png`),
        Buffer.from(dataUrl.split(',')[1], 'base64'));
    }
    const name = `t${t.toFixed(2).padStart(6, '0')}.png`;
    console.log(`  ✓ ${name}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  // ---- isolation shots: MG_ONLY=seed|tree|ecology|studio ----
  const only = process.env.MG_ONLY;
  if (only) {
    await page.evaluate((tt, which) => {
      const f = window.__MG__;
      const groups = { seed: f.seed.root, tree: f.tree.root, ecology: f.ecology.root, studio: f.studio.root };
      for (const k in groups) groups[k].visible = (k === which);
      f.transport.seek(tt); f.update(tt);
    }, times[0], only);
    await page.evaluate((tt) => { window.__MG__.update(tt); }, times[0]);
    const dataUrl = await page.evaluate(() => {
      const c = document.getElementById('stage');
      const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
      o.getContext('2d').drawImage(c, 0, 0);
      return o.toDataURL('image/png');
    });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(resolve(outDir, `iso-${only}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
    console.log(`  ✓ iso-${only}.png`);
  }

  const info = await page.evaluate(() => {
    const f = window.__MG__;
    return { stats: f.stats, renderer: f.renderer.info.render, memory: f.renderer.info.memory, programs: f.renderer.info.programs?.length };
  });
  console.log('\n  stats:', JSON.stringify(info.stats));
  console.log('  programs:', info.programs, ' geometries:', info.memory.geometries, ' textures:', info.memory.textures);
} catch (err) {
  console.error('FAILED:', err.message);
  exitCode = 1;
} finally {
  if (logs.length) {
    console.log('\n--- page log ---');
    for (const l of logs.slice(-60)) console.log(' ', l);
  }
  await browser.close();
  server.kill('SIGTERM');
}
process.exit(exitCode);