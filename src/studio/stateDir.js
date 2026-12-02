// Resolução multiplataforma do diretório de estado e allowlist de workspaces.
// Node.js stdlib apenas; nenhuma dependência externa.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const WORKSPACES_FILE = 'workspaces.json';

export function resolveStateDir(env = process.env, platform = process.platform, homedir = os.homedir()) {
  if (env.ESQUADRAO_STATE_DIR) return path.resolve(env.ESQUADRAO_STATE_DIR);
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
    return path.join(base, 'esquadrao');
  }
  if (platform === 'darwin') {
    return path.join(homedir, 'Library', 'Application Support', 'esquadrao');
  }
  const base = env.XDG_STATE_HOME || path.join(homedir, '.local', 'state');
  return path.join(base, 'esquadrao');
}

export function ensureStateLayout(stateDir) {
  fs.mkdirSync(path.join(stateDir, 'jobs'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'previews'), { recursive: true });
  return stateDir;
}

export function writeFileAtomic(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, data, 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

export function isPathInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizeForCompare(p, platform) {
  const resolved = path.resolve(p);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function loadWorkspaces(stateDir) {
  const file = path.join(stateDir, WORKSPACES_FILE);
  if (!fs.existsSync(file)) return { version: 1, workspaces: [] };
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data.workspaces)) data.workspaces = [];
    return { version: 1, ...data, workspaces: data.workspaces };
  } catch {
    return { version: 1, workspaces: [] };
  }
}

export function saveWorkspaces(stateDir, data) {
  const file = path.join(stateDir, WORKSPACES_FILE);
  const payload = { version: 1, workspaces: Array.isArray(data.workspaces) ? data.workspaces : [] };
  writeFileAtomic(file, JSON.stringify(payload, null, 2) + '\n');
  return payload;
}

export function realWorkspace(workspacePath) {
  const resolved = path.resolve(workspacePath);
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) throw new Error(`Workspace não é um diretório: ${workspacePath}`);
  return fs.realpathSync(resolved);
}

export function addWorkspace(stateDir, workspacePath, name = null, platform = process.platform) {
  const real = realWorkspace(workspacePath);
  const data = loadWorkspaces(stateDir);
  const existing = data.workspaces.find((w) => normalizeForCompare(w.path, platform) === normalizeForCompare(real, platform));
  if (existing) return existing;
  const record = {
    id: `ws-${crypto.createHash('sha256').update(real).digest('hex').slice(0, 8)}`,
    name: name || path.basename(real) || real,
    path: real,
    added_at: new Date().toISOString(),
  };
  data.workspaces.push(record);
  saveWorkspaces(stateDir, data);
  return record;
}

export function findWorkspace(stateDir, workspacePath, platform = process.platform) {
  if (!workspacePath) return null;
  let real;
  try {
    real = fs.realpathSync(path.resolve(workspacePath));
  } catch {
    return null;
  }
  const data = loadWorkspaces(stateDir);
  return data.workspaces.find((w) => normalizeForCompare(w.path, platform) === normalizeForCompare(real, platform)) || null;
}

export function listWorkspaces(stateDir) {
  return loadWorkspaces(stateDir).workspaces.map((w) => ({
    ...w,
    exists: fs.existsSync(w.path),
  }));
}

/** Resolve um caminho dentro de um workspace, rejeitando escape por .. ou symlink. */
export function resolveInside(root, candidate) {
  if (typeof candidate !== 'string' || !candidate || candidate.includes('\0')) return null;
  let base;
  try {
    base = fs.realpathSync(path.resolve(root));
  } catch {
    return null;
  }
  const target = path.resolve(base, candidate);
  if (!isPathInside(base, target)) return null;
  let real;
  try {
    real = fs.realpathSync(target);
  } catch {
    return null;
  }
  return isPathInside(base, real) ? real : null;
}
