import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, buildChildEnv } from '../src/studio/server.js';
import { listJobs } from '../src/studio/jobTelemetry.js';

const repoRoot = path.join(fileURLToPath(import.meta.url), '../..');
const CLI = path.join(repoRoot, 'bin', 'cli.js');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'esq-serve-'));
const ws = path.join(tmpRoot, 'workspace');
let server;
let base;
let planPath;
let artifactId;

const plan = {
  schema_version: 1,
  mode: 'dark',
  clips: [{ kind: 'text', text: 'Esquadrão Serve', duration_ms: 1200, timeline_start_ms: 0 }],
  output: { width: 1080, height: 1920, fps_num: 30, fps_den: 1, video_codec: 'h264', audio_codec: 'aac' },
};

const longPlan = {
  schema_version: 1,
  mode: 'dark',
  clips: [{ kind: 'text', text: 'Longo', duration_ms: 600000, timeline_start_ms: 0 }],
  output: plan.output,
};

function api(pathname, { method = 'GET', body, headers = {} } = {}) {
  return fetch(`${base}${pathname}`, {
    method,
    headers: {
      'X-Esquadrao-Token': server.token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function startJob(command, args) {
  const res = await api('/api/jobs', { method: 'POST', body: { command, workspace: ws, args } });
  assert.equal(res.status, 202);
  return (await res.json()).job_id;
}

async function waitFor(check, timeoutMs = 5000, interval = 100) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return false;
}

async function waitForJob(id, predicate, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const data = await (await api('/api/jobs')).json();
    const job = data.jobs.find((j) => j.id === id);
    if (job && predicate(job)) return job;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`timeout aguardando job ${id}`);
}

before(async () => {
  fs.mkdirSync(path.join(ws, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'packages'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'artifacts'), { recursive: true });
  planPath = path.join(ws, 'packages', 'editplan.json');
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2));
  fs.writeFileSync(path.join(ws, 'packages', 'long.json'), JSON.stringify(longPlan, null, 2));

  const env = { ...process.env };
  delete env.ESQUADRAO_NO_TELEMETRY;
  server = await startServer({
    port: 0,
    dest: ws,
    open: false,
    json: true,
    stateDir: path.join(tmpRoot, 'state'),
    env,
  });
  base = `http://127.0.0.1:${server.port}`;
});

after(async () => {
  await server.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('CLI-15 — help do serve e bind estrito em 127.0.0.1', () => {
  const help = execFileSync(process.execPath, [CLI, 'studio', '--help'], { encoding: 'utf8' });
  for (const token of ['serve', '--port', '--no-open']) {
    assert.ok(help.includes(token), `--help deve listar ${token}`);
  }
  assert.equal(server.server.address().address, '127.0.0.1');
  assert.equal(server.token.length, 64);
});

test('CLI-15 — --json anuncia status, url, porta e state_dir', async () => {
  const child = spawn(process.execPath, [CLI, 'studio', 'serve', '--port', '0', '--no-open', '--json', '--dest', ws], {
    env: { ...process.env, ESQUADRAO_STATE_DIR: path.join(tmpRoot, 'state-json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('serve não anunciou listening')), 15000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      if (buffer.includes('"listening"') && buffer.includes('state_dir')) {
        clearTimeout(timer);
        resolve(buffer);
      }
    });
    child.on('error', reject);
  });
  child.kill('SIGINT');
  const data = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1));
  assert.equal(data.status, 'listening');
  assert.match(data.url, /^http:\/\/127\.0\.0\.1:\d+\/#t=[0-9a-f]{64}$/);
  assert.ok(Number.isInteger(data.port) && data.port > 0);
  assert.equal(data.state_dir, path.join(tmpRoot, 'state-json'));
});

test('CLI-15 — job da UI percorre estágios, grava job.json/events.ndjson/pid e resume o plano', async () => {
  const id = await startJob('render', ['packages/editplan.json', '--json']);
  const dir = path.join(server.stateDir, 'jobs', id);
  assert.ok(await waitFor(() => fs.existsSync(path.join(dir, 'pid'))), 'pid deve aparecer durante a execução');
  assert.ok(fs.existsSync(path.join(dir, 'job.json')), 'job.json deve existir durante a execução');
  assert.match(fs.readFileSync(path.join(dir, 'pid'), 'utf8'), /^\d+\n$/);

  const job = await waitForJob(id, (j) => ['done', 'failed', 'canceled'].includes(j.status));
  assert.equal(job.status, 'done');
  const stages = job.events.filter((e) => e.type === 'stage').map((e) => e.stage);
  assert.deepEqual(stages, ['queued', 'planning', 'rendering', 'qa', 'done']);

  const summary = job.events.find((e) => e.type === 'plan_summary');
  assert.ok(summary, 'plan_summary deve ser emitido');
  assert.match(summary.payload.text, /^1 texto · 1,2 s · 1080x1920$/);

  const artifact = job.events.find((e) => e.type === 'artifact');
  assert.ok(artifact && /^ART-[0-9a-f]{8}$/.test(artifact.payload.id));
  artifactId = artifact.payload.id;
  assert.ok(fs.existsSync(path.join(ws, 'artifacts', `${artifactId}.mp4`)));
});

test('CLI-15 — job externo aparece como ativo e transmite pelo SSE', async () => {
  const id = 'job-externo-teste';
  const dir = path.join(server.stateDir, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({
    id,
    command: 'studio render',
    argv: ['packages/editplan.json'],
    workspace: ws,
    status: 'running',
    stage: 'rendering',
    created_at: now,
    started_at: now,
    finished_at: null,
    exit_code: null,
    error: null,
    updated_at: now,
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'pid'), '999999\n');
  const events = [
    { seq: 1, ts: now, type: 'stage', stage: 'queued', payload: {} },
    { seq: 2, ts: now, type: 'stage', stage: 'planning', payload: {} },
    { seq: 3, ts: now, type: 'plan_summary', stage: 'planning', payload: { text: '1 clipe · 12,0 s · 1080x1920' } },
    { seq: 4, ts: now, type: 'stage', stage: 'rendering', payload: {} },
  ];
  fs.writeFileSync(path.join(dir, 'events.ndjson'), events.map((event) => JSON.stringify(event)).join('\n') + '\n');

  const listed = await (await api('/api/jobs')).json();
  const active = listed.jobs.find((job) => job.id === id);
  assert.ok(active, 'job externo deve aparecer em GET /api/jobs');
  assert.equal(active.status, 'running');
  assert.equal(active.stage, 'rendering');

  const sse = await api(`/api/jobs/${id}/events`);
  assert.equal(sse.status, 200);
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let received = '';
  const deadline = Date.now() + 10000;
  const readUntil = async (needle) => {
    while (!received.includes(needle) && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
  };

  await readUntil('"stage":"rendering"');
  assert.match(received, /"type":"plan_summary"/);
  assert.match(received, /1 clipe · 12,0 s/);

  fs.appendFileSync(path.join(dir, 'events.ndjson'), JSON.stringify({
    seq: 5, ts: new Date().toISOString(), type: 'stage', stage: 'done', payload: {},
  }) + '\n');
  await readUntil('"stage":"done"');
  assert.match(received, /"stage":"done"/);
  await reader.cancel();

  const record = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
  record.status = 'done';
  record.stage = 'done';
  record.finished_at = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(record, null, 2));
});

test('CLI-15 — saída CLI/--json idêntica com e sem telemetria', () => {
  const wsA = path.join(tmpRoot, 'ws-a');
  const wsB = path.join(tmpRoot, 'ws-b');
  for (const target of [wsA, wsB]) {
    fs.mkdirSync(path.join(target, 'packages'), { recursive: true });
    fs.writeFileSync(path.join(target, 'packages', 'editplan.json'), JSON.stringify(plan, null, 2));
  }
  const run = (target, extraEnv) => execFileSync(
    process.execPath,
    [CLI, 'studio', 'render', path.join(target, 'packages', 'editplan.json'), '--dest', target, '--json'],
    { encoding: 'utf8', cwd: target, env: { ...process.env, ...extraEnv } },
  );
  const normalize = (text) => text
    .replace(/ART-[0-9a-f]{8}/g, 'ART-XXXXXXXX')
    .replace(/"rendered_at": "[^"]+"/g, '"rendered_at": "<ts>"');

  const withTelemetry = run(wsA, { ESQUADRAO_STATE_DIR: path.join(tmpRoot, 'state-a') });
  const without = run(wsB, { ESQUADRAO_STATE_DIR: path.join(tmpRoot, 'state-b'), ESQUADRAO_NO_TELEMETRY: '1' });
  assert.equal(normalize(withTelemetry), normalize(without));
  assert.ok(listJobs(path.join(tmpRoot, 'state-a')).length >= 1, 'telemetria padrão deve gravar job');
  assert.equal(listJobs(path.join(tmpRoot, 'state-b')).length, 0, 'ESQUADRAO_NO_TELEMETRY=1 deve desativar');
});

test('CLI-15 — previews de 5 s com HTTP Range e 404 para template inválido', async () => {
  const full = await api('/api/previews/mrbeast-yellow.mp4');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');

  const ranged = await api('/api/previews/mrbeast-yellow.mp4', { headers: { Range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206);
  assert.match(ranged.headers.get('content-range'), /^bytes 0-99\/\d+$/);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);

  const missing = await api('/api/previews/nao-existe.mp4');
  assert.equal(missing.status, 404);

  const cached = path.join(server.stateDir, 'previews');
  const file = fs.readdirSync(cached).find((name) => name.startsWith('mrbeast-yellow-'));
  assert.ok(file, 'preview deve ser cacheado em <stateDir>/previews');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path.join(cached, file)], { encoding: 'utf8' }));
  assert.ok(Math.abs(Number(probe.format.duration) - 5) < 0.3, 'preview deve ter 5 s');
  assert.equal(probe.streams.filter((s) => s.codec_type === 'audio').length, 0, 'preview não deve ter áudio');
});

test('CLI-15 — artefato com Range/206', async () => {
  const res = await api(`/api/artifacts/${artifactId}`, { headers: { Range: 'bytes=0-31' } });
  assert.equal(res.status, 206);
  assert.match(res.headers.get('content-range'), /^bytes 0-31\/\d+$/);
  assert.equal((await res.arrayBuffer()).byteLength, 32);
});

test('CLI-15 — fila de 1 job, SSE e cancelamento por SIGINT', async () => {
  const id = await startJob('render', ['packages/long.json', '--json']);
  const conflict = await api('/api/jobs', { method: 'POST', body: { command: 'render', workspace: ws, args: ['packages/editplan.json'] } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error, 'job_in_progress');

  const sse = await api(`/api/jobs/${id}/events`);
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type'), /text\/event-stream/);
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes('"stage":"planning"') && received.length < 20000) {
    const { value, done } = await reader.read();
    if (done) break;
    received += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  assert.match(received, /"type":"stage","stage":"queued"/);

  const pidFile = path.join(server.stateDir, 'jobs', id, 'pid');
  assert.ok(await waitFor(() => fs.existsSync(pidFile)), 'pid deve aparecer antes do cancelamento');
  const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
  const cancel = await api(`/api/jobs/${id}/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 202);

  const job = await waitForJob(id, (j) => ['canceled', 'failed', 'done'].includes(j.status), 30000);
  assert.equal(job.status, 'canceled');
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'processo cancelado não pode ficar órfão');
});

test('CLI-15 — segurança: token, allowlist, --openai e ambiente sem chaves', async () => {
  const noToken = await fetch(`${base}/api/jobs`);
  assert.equal(noToken.status, 401);

  const bearer = await fetch(`${base}/api/jobs`, { headers: { Authorization: `Bearer ${server.token}` } });
  assert.equal(bearer.status, 200);

  const badWorkspace = await api('/api/jobs', { method: 'POST', body: { command: 'render', workspace: tmpRoot, args: [] } });
  assert.equal(badWorkspace.status, 403);

  const traversal = await api('/api/artifacts/..%2F..%2Fetc%2Fpasswd');
  assert.ok([400, 404].includes(traversal.status));

  const openai = await api('/api/jobs', { method: 'POST', body: { command: 'auto-clip', workspace: ws, args: ['x.mp4', '--openai'] } });
  assert.equal(openai.status, 400);

  const destOverride = await api('/api/jobs', { method: 'POST', body: { command: 'render', workspace: ws, args: ['plan.json', '--dest', '/tmp'] } });
  assert.equal(destOverride.status, 400);

  const env = buildChildEnv({ OPENAI_API_KEY: 'sk-test', SUPABASE_KEY: 'x', PATH: '/bin', ESQUADRAO_FOO: '1' });
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.SUPABASE_KEY, undefined);
  assert.equal(env.ESQUADRAO_FOO, '1');
});

test('CLI-15 — dependências obrigatórias continuam vazias', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.dependencies ?? {}, {});
});
