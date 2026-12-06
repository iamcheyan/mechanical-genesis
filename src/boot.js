/**
 * Entry point. Reads optional ?key=value overrides so the exporter and the
 * still-frame tooling can boot the film with a specific configuration
 * (texture budget, resolution, quality) without touching the source.
 */
import { Film } from './main.js';

const q = new URLSearchParams(location.search);
const tier = q.get('tier');
if (tier) window.__MG_TEXTURE_BUDGET = tier;

const stage = document.getElementById('stage');
const params = {
  quality: q.get('quality') || 'high',
  dof: q.get('dof') !== '0',
  maxPR: parseFloat(q.get('pr') || '2')
};

try {
  const film = new Film(stage, params);
  window.__MG__ = film;
  window.__MG_START__ = film.start();
} catch (err) {
  const f = document.getElementById('fatal');
  f.style.display = 'flex';
  f.textContent = 'Unable to start: ' + (err && err.message ? err.message : err);
  console.error(err);
  window.__MG_ERROR__ = String(err && err.stack || err);
}
