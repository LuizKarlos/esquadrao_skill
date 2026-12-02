// Companion visual local: HTTP + SSE em 127.0.0.1, Node stdlib apenas.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { listCaptionTemplates } from '../captionTemplates.js';
import {
  resolveStateDir,
  ensureStateLayout,
  addWorkspace,
  listWorkspaces,
  findWorkspace,
  resolveInside,
  writeFileAtomic,
} from './stateDir.js';
import { STAGES, TERMINAL_STAGES, readJob, listJobs, sanitizeLog } from './jobTelemetry.js';
import { summarizePlan } from './planSummary.js';
import { getPreview } from './previewCache.js';

const PKG_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const UI_FILE = path.join(PKG_ROOT, 'assets', 'studio-ui', 'index.html');
const CLI_FILE = path.join(PKG_ROOT, 'bin', 'cli.js');

const COMMANDS = new Set(['render', 'auto-clip', 'batch', 'cutout', 'onboard']);
const JOB_ID = /^[A-Za-z0-9._-]{1,120}$/;
const MAX_BODY = 1024 * 1024;

export function buildChildEnv(base = process.env, extra = {}) {
  const allowed = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL'];
  const env = {};
  for (const key of allowed) if (base[key]) env[key] = base[key];
  for (const [key, value] of Object.entries(base)) {
    if (key.startsWith('ESQUADRAO_') && key !== 'ESQUADRAO_NO_TELEMETRY') env[key] = value;
  }
  return { ...env, ...extra };
}

function json(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function requireToken(req, token) {
  const header = req.headers['x-esquadrao-token'] || '';
  const auth = String(req.headers.authorization || '');
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const provided = String(header || bearer);
  if (!provided || provided.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(token));
}

function sameOrigin(req, port) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const allowed = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  return allowed.has(origin);
}

function hostAllowed(req, port) {
  const host = String(req.headers.host || '');
  if (!host) return true;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

function sendFile(req, res, file, contentType = 'video/mp4') {
  let stat;
  try { stat = fs.statSync(file); } catch { json(res, 404, { error: 'not_found' }); return; }
  const size = stat.size;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
    return;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
  if (!match || (match[1] === '' && match[2] === '')) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    return res.end();
  }
  let start = match[1] === '' ? size - Number(match[2]) : Number(match[1]);
  let end = match[2] === '' ? size - 1 : Number(match[2]);
  start = Math.max(0, start);
  end = Math.min(end, size - 1);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    return res.end();
  }
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${size}`,
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('invalid_json')); }
    });
    req.on('error', reject);
  });
}

function readCatalog(workspace) {
  const file = path.join(workspace, '.esquadrao', 'broll-catalog.json');
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.items)) return data.items;
    if (Array.isArray(data.videos)) return data.videos;
    if (Array.isArray(data.catalog)) return data.catalog;
    return [];
  } catch {
    return [];
  }
}

function findArtifact(workspaces, id) {
  for (const workspace of workspaces) {
    const manifestPath = path.join(workspace.path, 'studio.json');
    if (!fs.existsSync(manifestPath)) continue;
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { continue; }
    const record = (manifest.artifacts || []).find((a) => a.id === id || path.basename(String(a.path || ''), '.mp4') === id);
    if (!record) continue;
    const resolved = resolveInside(workspace.path, record.path);
    if (resolved && fs.existsSync(resolved)) return resolved;
  }
  return null;
}

function createServedJob(stateDir, { command, workspace, args }) {
  const id = `job-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;
  const dir = path.join(stateDir, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  const record = {
    id,
    command,
    argv: args.map((a) => sanitizeLog(a)),
    workspace,
    status: 'queued',
    stage: 'queued',
    owner: 'serve',
    created_at: now,
    started_at: now,
    finished_at: null,
    exit_code: null,
    error: null,
    updated_at: now,
  };
  writeFileAtomic(path.join(dir, 'job.json'), JSON.stringify(record, null, 2) + '\n');
  fs.appendFileSync(path.join(dir, 'events.ndjson'), JSON.stringify({ seq: 1, ts: now, type: 'stage', stage: 'queued', payload: {} }) + '\n', 'utf8');
  return { id, dir, record };
}

function openBrowser(url) {
  try {
    if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  } catch {}
}

export async function startServer(options = {}) {
  const env = options.env || process.env;
  const stateDir = path.resolve(options.stateDir || resolveStateDir(env));
  ensureStateLayout(stateDir);

  const requested = options.dest ? path.resolve(options.dest) : process.cwd();
  let activeWorkspace;
  try {
    activeWorkspace = addWorkspace(stateDir, requested).path;
  } catch (err) {
    throw new Error(`Workspace inválido para o serve: ${err.message}`);
  }

  const token = crypto.randomBytes(32).toString('hex');
  const port = options.port === undefined ? 4310 : Number(options.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Porta inválida: ${options.port}. Use um inteiro entre 0 e 65535.`);
  }
  let active = null;
  const inflight = new Set();

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const pathname = decodeURIComponent(url.pathname);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');

      if (!hostAllowed(req, actualPort)) return json(res, 403, { error: 'host_not_allowed' });
      if (req.method === 'POST' && !sameOrigin(req, actualPort)) return json(res, 403, { error: 'origin_not_allowed' });

      if (pathname === '/') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method_not_allowed' });
        if (!fs.existsSync(UI_FILE)) return json(res, 500, { error: 'ui_missing' });
        const html = fs.readFileSync(UI_FILE);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'self'",
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(html);
      }

      if (!pathname.startsWith('/api/')) return json(res, 404, { error: 'not_found' });
      if (!requireToken(req, token)) return json(res, 401, { error: 'unauthorized' });

      if (pathname === '/api/catalog' && req.method === 'GET') {
        const workspace = url.searchParams.get('workspace') || activeWorkspace;
        const allowed = findWorkspace(stateDir, workspace);
        if (!allowed) return json(res, 403, { error: 'workspace_not_allowed' });
        return json(res, 200, {
          workspace: allowed.path,
          items: readCatalog(allowed.path),
          templates: listCaptionTemplates(),
        });
      }

      if (pathname === '/api/workspaces' && req.method === 'GET') {
        return json(res, 200, { active: activeWorkspace, workspaces: listWorkspaces(stateDir) });
      }

      if (pathname === '/api/jobs' && req.method === 'GET') {
        return json(res, 200, { jobs: listJobs(stateDir) });
      }

      const preview = /^\/api\/previews\/([^/]+)\.mp4$/.exec(pathname);
      if (preview && (req.method === 'GET' || req.method === 'HEAD')) {
        try {
          const result = await getPreview(preview[1], { stateDir });
          return sendFile(req, res, result.path);
        } catch (err) {
          const status = /Unknown caption template/.test(err.message) ? 404 : 500;
          return json(res, status, { error: status === 404 ? 'template_not_found' : 'preview_failed', message: err.message });
        }
      }

      if (pathname === '/api/jobs' && req.method === 'POST') {
        let body;
        try { body = await readBody(req); } catch (err) { return json(res, 400, { error: err.message }); }
        const command = String(body.command || '');
        if (!COMMANDS.has(command)) return json(res, 400, { error: 'invalid_command', allowed: [...COMMANDS] });
        const args = body.args === undefined ? [] : body.args;
        if (!Array.isArray(args) || args.some((a) => typeof a !== 'string' || a.includes('\0') || a.length > 512)) {
          return json(res, 400, { error: 'invalid_args' });
        }
        if (args.some((a) => a === '--openai' || a.startsWith('--openai='))) {
          return json(res, 400, { error: 'openai_not_allowed_in_ui' });
        }
        if (args.some((a) => a === '--dest' || a.startsWith('--dest='))) {
          return json(res, 400, { error: 'dest_not_allowed' });
        }
        const workspace = findWorkspace(stateDir, body.workspace || activeWorkspace);
        if (!workspace) return json(res, 403, { error: 'workspace_not_allowed' });
        if (active) return json(res, 409, { error: 'job_in_progress', job_id: active.id });

        const job = createServedJob(stateDir, { command, workspace: workspace.path, args });
        const childArgs = command === 'onboard'
          ? [CLI_FILE, 'onboard', ...args, '--dest', workspace.path]
          : [CLI_FILE, 'studio', command, ...args, '--dest', workspace.path];
        const child = spawn(process.execPath, childArgs, {
          cwd: workspace.path,
          env: buildChildEnv(env, { ESQUADRAO_JOB_DIR: job.dir, ESQUADRAO_STATE_DIR: stateDir }),
          stdio: ['ignore', 'ignore', 'pipe'],
          shell: false,
        });
        let stderrTail = '';
        child.stderr.on('data', (chunk) => {
          stderrTail = (stderrTail + chunk.toString()).slice(-4000);
        });
        active = { id: job.id, dir: job.dir, child };
        inflight.add(job.id);
        const finalize = (code) => {
          inflight.delete(job.id);
          const current = readJob(job.dir);
          if (!current || !TERMINAL_STAGES.has(current.status)) {
            const status = code === 0 ? 'done' : (code === 130 || code === null ? 'canceled' : 'failed');
            const now = new Date().toISOString();
            const next = {
              ...(current || job.record),
              status,
              stage: status,
              exit_code: typeof code === 'number' ? code : null,
              error: status === 'failed' ? sanitizeLog(stderrTail.split('\n').slice(-4).join(' ')) : (current?.error || null),
              finished_at: now,
              updated_at: now,
            };
            try { writeFileAtomic(path.join(job.dir, 'job.json'), JSON.stringify(next, null, 2) + '\n'); } catch {}
          }
          if (active && active.id === job.id) active = null;
        };
        child.on('exit', (code) => finalize(code));
        child.on('error', () => finalize(1));
        return json(res, 202, { job_id: job.id, status: 'queued', workspace: workspace.path });
      }

      const events = /^\/api\/jobs\/([^/]+)\/events$/.exec(pathname);
      if (events && req.method === 'GET') {
        const id = events[1];
        if (!JOB_ID.test(id)) return json(res, 400, { error: 'invalid_job_id' });
        const dir = path.join(stateDir, 'jobs', id);
        if (!JOB_ID.test(path.basename(dir)) || !fs.existsSync(path.join(dir, 'job.json'))) {
          return json(res, 404, { error: 'job_not_found' });
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const send = (event) => {
          try { res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`); } catch {}
        };
        const file = path.join(dir, 'events.ndjson');
        let offset = 0;
        const pump = () => {
          if (!fs.existsSync(file)) return;
          const content = fs.readFileSync(file, 'utf8');
          if (content.length <= offset) return;
          const chunk = content.slice(offset);
          offset = content.length;
          for (const line of chunk.split('\n')) {
            if (!line.trim()) continue;
            try { send(JSON.parse(line)); } catch {}
          }
        };
        pump();
        let watcher = null;
        try { watcher = fs.watch(dir, { persistent: false }, () => pump()); } catch {}
        const timer = setInterval(pump, 500);
        const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
        const stop = () => {
          clearInterval(timer);
          clearInterval(heartbeat);
          try { watcher?.close(); } catch {}
          try { res.end(); } catch {}
        };
        req.on('close', stop);
        const job = readJob(dir);
        if (job && TERMINAL_STAGES.has(job.status)) {
          setTimeout(stop, 50);
        }
        return;
      }

      const cancel = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(pathname);
      if (cancel && req.method === 'POST') {
        const id = cancel[1];
        if (!JOB_ID.test(id)) return json(res, 400, { error: 'invalid_job_id' });
        const dir = path.join(stateDir, 'jobs', id);
        const job = readJob(dir);
        if (!job) return json(res, 404, { error: 'job_not_found' });
        if (TERMINAL_STAGES.has(job.status)) return json(res, 409, { error: 'job_already_finished', status: job.status });
        let pid = null;
        try { pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim()); } catch {}
        if (!pid && active && active.id === id) pid = active.child.pid;
        if (!pid) return json(res, 409, { error: 'job_pid_unavailable' });
        try {
          if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }, () => {});
          else process.kill(pid, 'SIGINT');
        } catch (err) {
          return json(res, 409, { error: 'cancel_failed', message: err.message });
        }
        return json(res, 202, { job_id: id, status: 'canceling', pid });
      }

      const artifact = /^\/api\/artifacts\/([^/]+)$/.exec(pathname);
      if (artifact && (req.method === 'GET' || req.method === 'HEAD')) {
        const id = artifact[1];
        if (!JOB_ID.test(id)) return json(res, 400, { error: 'invalid_artifact_id' });
        const file = findArtifact(listWorkspaces(stateDir), id);
        if (!file) return json(res, 404, { error: 'artifact_not_found' });
        return sendFile(req, res, file);
      }

      return json(res, 404, { error: 'not_found' });
    } catch (err) {
      try { json(res, 500, { error: 'internal_error', message: err.message }); } catch {}
    }
  };

  const server = http.createServer(handler);
  let actualPort = port;

  await new Promise((resolve, reject) => {
    server.once('error', (err) => reject(new Error(`Não foi possível escutar em 127.0.0.1:${port}: ${err.message}`)));
    server.listen(port, '127.0.0.1', () => {
      actualPort = server.address().port;
      resolve();
    });
  });

  const url = `http://127.0.0.1:${actualPort}/#t=${token}`;
  const close = () => new Promise((resolve) => {
    if (active) {
      try { active.child.kill('SIGINT'); } catch {}
      active = null;
    }
    server.close(() => resolve());
  });

  const onSigint = () => { close().then(() => process.exit(130)); };
  process.once('SIGINT', onSigint);
  server.once('close', () => process.removeListener('SIGINT', onSigint));

  if (options.open !== false && !options.json) openBrowser(url);

  if (options.json) {
    console.log(JSON.stringify({ status: 'listening', url, port: actualPort, state_dir: stateDir }, null, 2));
  } else {
    console.log('Esquadrão Studio — companion visual local');
    console.log(`- URL: ${url}`);
    console.log(`- Workspace: ${activeWorkspace}`);
    console.log(`- Estado: ${stateDir}`);
    console.log('- Bind: 127.0.0.1 (apenas esta máquina). Ctrl+C encerra.');
  }

  return {
    server,
    port: actualPort,
    token,
    url,
    stateDir,
    workspace: activeWorkspace,
    activeJob: () => (active ? active.id : null),
    close,
  };
}

export const SUPPORTED_COMMANDS = [...COMMANDS];
export { STAGES, summarizePlan };
