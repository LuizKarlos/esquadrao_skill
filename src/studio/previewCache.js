// Cache sob demanda de previews de 5 s por preset de legenda.
// Reutiliza o motor drawtext, o canvas 640x360 e as fontes de assets/fonts/.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { ensureBundledPath } from '../binaries.js';
import { getCaptionTemplate, buildTemplateCaptionFilters } from '../captionTemplates.js';
import { resolveStateDir, ensureStateLayout } from './stateDir.js';

const PKG = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const WIDTH = 1080;
const HEIGHT = 1920;
const DURATION = 5;
const SAMPLE_TEXT = 'O MAIOR SEGREDO';

const INFLIGHT = new Map();

export function previewHash(template) {
  return crypto.createHash('sha256')
    .update(`${template.id}|${JSON.stringify(template)}|${PKG.version}`)
    .digest('hex')
    .slice(0, 8);
}

export function previewPathFor(id, stateDir = resolveStateDir()) {
  const template = getCaptionTemplate(id);
  return path.join(stateDir, 'previews', `${template.id}-${previewHash(template)}.mp4`);
}

function runFfmpeg(args) {
  ensureBundledPath();
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg falhou ao gerar preview (exit ${code}): ${stderr.split('\n').slice(-3).join(' ').trim()}`));
    });
  });
}

/**
 * Gera (ou reaproveita) o preview de 5 s de um template.
 * @returns {Promise<{path: string, size: number, cached: boolean}>}
 */
export function getPreview(id, { stateDir = resolveStateDir(), force = false } = {}) {
  const template = getCaptionTemplate(id);
  ensureStateLayout(stateDir);
  const file = previewPathFor(template.id, stateDir);
  const cached = !force && fs.existsSync(file) && fs.statSync(file).size > 1024;
  if (cached) return Promise.resolve({ path: file, size: fs.statSync(file).size, cached: true });
  if (INFLIGHT.has(file)) return INFLIGHT.get(file).then((result) => ({ ...result, cached: true }));

  const job = (async () => {
    const tempFiles = [];
    try {
      const filters = buildTemplateCaptionFilters(
        { text: SAMPLE_TEXT, timeline_start_ms: 0, duration_ms: DURATION * 1000 },
        template,
        { width: WIDTH, height: HEIGHT, tempFiles },
      );
      const tmp = `${file}.tmp-${crypto.randomBytes(4).toString('hex')}.mp4`;
      await runFfmpeg([
        '-y',
        '-f', 'lavfi',
        '-i', `color=c=black:s=${WIDTH}x${HEIGHT}:r=30:d=${DURATION}`,
        '-vf', filters,
        '-an',
        '-t', String(DURATION),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        tmp,
      ]);
      try { fs.renameSync(tmp, file); } catch { fs.copyFileSync(tmp, file); try { fs.unlinkSync(tmp); } catch {} }
      return { path: file, size: fs.statSync(file).size, cached: false };
    } finally {
      for (const temp of tempFiles) {
        try { fs.unlinkSync(temp); } catch {}
      }
    }
  })().finally(() => INFLIGHT.delete(file));

  INFLIGHT.set(file, job);
  return job;
}
