// Ponte de telemetria local: <stateDir>/jobs/<job_id>/ (job.json, events.ndjson, pid).
// Escrita atômica, append-only e silenciosa por contrato: nunca altera stdout/stderr.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { resolveStateDir, ensureStateLayout, writeFileAtomic } from './stateDir.js';

export const STAGES = [
  'queued',
  'importing',
  'detecting_silence',
  'transcribing',
  'planning',
  'rendering',
  'qa',
  'done',
  'failed',
  'canceled',
];

export const TERMINAL_STAGES = new Set(['done', 'failed', 'canceled']);

export function telemetryEnabled(env = process.env) {
  return env.ESQUADRAO_NO_TELEMETRY !== '1';
}

export function createJobId(date = new Date()) {
  const iso = date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `job-${iso}-${crypto.randomBytes(2).toString('hex')}`;
}

export function sanitizeLog(input, { workspace = null } = {}) {
  let text = String(input ?? '');
  text = text.replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '');
  text = text.replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-***');
  text = text.replace(/atlas_[A-Za-z0-9]+/g, 'atlas_***');
  text = text.replace(/mb_[A-Za-z0-9]+/g, 'mb_***');
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1***');
  text = text.replace(/(OPENAI_API_KEY\s*=\s*)\S+/g, '$1***');
  if (workspace) {
    const variants = new Set([workspace, workspace.replace(/\\/g, '/')]);
    for (const variant of variants) {
      if (variant) text = text.split(variant).join('<workspace>');
    }
  }
  return text.length > 2000 ? `${text.slice(0, 1997)}...` : text;
}

function readEvents(dir) {
  const file = path.join(dir, 'events.ndjson');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

export function readJob(dir) {
  const file = path.join(dir, 'job.json');
  if (!fs.existsSync(file)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const events = readEvents(dir);
    const artifact = [...events].reverse().find((e) => e.type === 'artifact');
    return { ...data, artifact: artifact?.payload || data.artifact || null, events };
  } catch {
    return null;
  }
}

export function listJobs(stateDir, { limit = 100 } = {}) {
  const jobsDir = path.join(stateDir, 'jobs');
  if (!fs.existsSync(jobsDir)) return [];
  return fs.readdirSync(jobsDir)
    .map((name) => path.join(jobsDir, name))
    .filter((dir) => {
      try { return fs.statSync(dir).isDirectory(); } catch { return false; }
    })
    .map((dir) => readJob(dir))
    .filter((job) => job && job.id)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, limit);
}

let ACTIVE = null;

class JobTelemetry {
  constructor({ command, argv = [], workspace = null, stateDir, jobDir = null, env = process.env, pid = process.pid }) {
    this.command = command;
    this.argv = Array.isArray(argv) ? argv.map((a) => sanitizeLog(a)) : [];
    this.workspace = workspace;
    this.env = env;
    this.pid = pid;
    this.stateDir = stateDir || resolveStateDir(env);
    ensureStateLayout(this.stateDir);
    const inherited = jobDir || env.ESQUADRAO_JOB_DIR || null;
    this.dir = inherited ? path.resolve(inherited) : path.join(this.stateDir, 'jobs', createJobId());
    fs.mkdirSync(this.dir, { recursive: true });

    const existing = readJob(this.dir);
    this.id = existing?.id || path.basename(this.dir);
    this.createdAt = existing?.created_at || new Date().toISOString();
    this.seq = existing?.events?.length || 0;
    this.terminal = Boolean(existing && TERMINAL_STAGES.has(existing.status));
    this.status = existing?.status || 'queued';
    this.stageName = existing?.stage || 'queued';

    this.writeJob({ owner: existing?.owner || 'cli' });
    writeFileAtomic(path.join(this.dir, 'pid'), `${pid}\n`);
    if (!existing?.events?.length) this.append({ type: 'stage', stage: 'queued', payload: {} });
    process.once('exit', (code) => this.finalize(code));
  }

  writeJob(extra = {}) {
    const record = {
      id: this.id,
      command: this.command,
      argv: this.argv,
      workspace: this.workspace,
      status: this.status,
      stage: this.stageName,
      created_at: this.createdAt,
      started_at: this.startedAt || this.createdAt,
      finished_at: this.finishedAt || null,
      exit_code: this.exitCode ?? null,
      error: this.error || null,
      updated_at: new Date().toISOString(),
      ...extra,
    };
    try {
      writeFileAtomic(path.join(this.dir, 'job.json'), JSON.stringify(record, null, 2) + '\n');
    } catch {}
    return record;
  }

  append(event) {
    this.seq += 1;
    const line = JSON.stringify({ seq: this.seq, ts: new Date().toISOString(), ...event }) + '\n';
    try {
      fs.appendFileSync(path.join(this.dir, 'events.ndjson'), line, 'utf8');
    } catch {}
  }

  stage(name, payload = {}) {
    if (!STAGES.includes(name)) throw new Error(`Estágio inválido: ${name}`);
    if (this.terminal) return this;
    this.stageName = name;
    this.status = TERMINAL_STAGES.has(name) ? name : 'running';
    if (name !== 'queued' && !this.startedAt) this.startedAt = new Date().toISOString();
    if (TERMINAL_STAGES.has(name)) this.finishedAt = new Date().toISOString();
    this.append({ type: 'stage', stage: name, payload });
    if (TERMINAL_STAGES.has(name)) this.terminal = true;
    this.writeJob();
    return this;
  }

  log(text) {
    if (this.terminal) return this;
    this.append({ type: 'log', stage: this.stageName, payload: { line: sanitizeLog(text, { workspace: this.workspace }) } });
    return this;
  }

  summary(text) {
    if (this.terminal) return this;
    const clean = sanitizeLog(text, { workspace: this.workspace });
    if (clean === this.lastSummary) return this;
    this.lastSummary = clean;
    this.append({ type: 'plan_summary', stage: this.stageName, payload: { text: clean } });
    return this;
  }

  artifact(filePath, meta = {}) {
    if (this.terminal) return this;
    const name = path.basename(String(filePath || ''));
    const id = name.replace(/\.mp4$/i, '');
    const payload = { id, name, path: String(filePath || ''), ...meta };
    this.append({ type: 'artifact', stage: this.stageName, payload });
    this.writeJob({ artifact: payload });
    return this;
  }

  setWorkspace(workspace) {
    if (!workspace || this.workspace) return this;
    this.workspace = workspace;
    this.writeJob();
    return this;
  }

  finish(status, { exitCode = null, error = null } = {}) {
    if (this.terminal) return this;
    if (!TERMINAL_STAGES.has(status)) throw new Error(`Status terminal inválido: ${status}`);
    this.error = error;
    this.exitCode = exitCode;
    this.stage(status, error ? { error: sanitizeLog(error) } : {});
    return this;
  }

  finalize(code) {
    if (this.terminal) return;
    const status = code === 0
      ? 'done'
      : (code === 130 || code === null || code === undefined ? 'canceled' : 'failed');
    this.finish(status, { exitCode: typeof code === 'number' ? code : null });
  }

  /** Adaptador para comandos aninhados no mesmo processo (ex.: onboard -> auto-clip). */
  child() {
    const parent = this;
    return {
      nested: true,
      dir: parent.dir,
      get id() { return parent.id; },
      stage: (name, payload) => (parent.stageName === name ? parent : parent.stage(name, payload)),
      log: (text) => parent.log(text),
      summary: (text) => parent.summary(text),
      artifact: (file, meta) => parent.artifact(file, meta),
      setWorkspace: (ws) => parent.setWorkspace(ws),
      finish: () => parent,
      finalize: () => parent,
    };
  }
}

export function startJobTelemetry(options = {}) {
  const env = options.env || process.env;
  if (!telemetryEnabled(env)) return null;
  if (ACTIVE) return ACTIVE.child();
  try {
    ACTIVE = new JobTelemetry(options);
    return ACTIVE;
  } catch {
    return null;
  }
}

export function resetTelemetryForTests() {
  ACTIVE = null;
}
