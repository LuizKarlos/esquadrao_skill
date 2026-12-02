#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { ensureBundledPath } from '../src/binaries.js';

// FFmpeg/ffprobe embutidos: injeta no PATH antes de qualquer comando.
ensureBundledPath();

if (typeof process.loadEnvFile === 'function' && existsSync('.env')) {
  try { process.loadEnvFile(); } catch {}
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));


const { values: flags, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: {
    json: { type: 'boolean' },
    dest: { type: 'string' },
    mode: { type: 'string' },
    file: { type: 'string', multiple: true },
    plan: { type: 'string' },
    verbose: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
    format: { type: 'string' },
    'silence-thresh': { type: 'string' },
    'silence-duration': { type: 'string' },
    'caption-style': { type: 'string' },
    openai: { type: 'boolean' },
    local: { type: 'boolean' },
    captions: { type: 'string' },
    'caption-template': { type: 'string' },
    'no-captions': { type: 'boolean' },
    broll: { type: 'string', multiple: true },
    music: { type: 'string' },
    layout: { type: 'string' },
    'overlay-duration': { type: 'string' },
    background: { type: 'string' },
    engine: { type: 'string' },
    fps: { type: 'string' },
    python: { type: 'string' },
    'min-dur': { type: 'string' },
    'max-dur': { type: 'string' },
    'stop-on-error': { type: 'boolean' },
    port: { type: 'string' },
    'no-open': { type: 'boolean' },
  },
  allowPositionals: true,
  strict: false,
});

const command = positionals[0];

if (flags.version || command === 'version' || flags.v) {
  console.log(pkg.version);
  process.exit(0);
}

const SUBCOMMANDS = new Set(['setup', 'role', 'studio', 'onboard']);

if (!command || command === 'help' || (flags.help && !SUBCOMMANDS.has(command))) {
  console.log(`Esquadrão CLI v${pkg.version}

Usage:
  esquadrao <command> [options]

Commands:
  setup       Instala os skills nos ambientes de agentes (.agents, .claude, .codex, .cursor)
  role        Lista, inspeciona e executa papéis canônicos da esteira
  studio      Estúdio local de vídeo: init, import, render, qa, batch, auto-clip, cutout, serve, caption-templates
  onboard     Guia interativo: da mídia bruta ao primeiro corte renderizado
  version     Exibe a versão do CLI
  help        Exibe mensagens de ajuda

Options:
  -h, --help                Show help
  -v, --version             Show version
  --json                    Output results in JSON format
  --port <n>                Porta do companion visual (padrão: 4310)
  --no-open                 Não abrir o navegador ao iniciar o studio serve
  --dest <path>             Custom destination directory for skills or workspace
  --mode <mode>             Video mode for onboarding (edit_only, dark, podcast_clip)
  --file <path>             Source media file for onboarding (can be repeated)
  --format <9:16|16:9>      Aspect ratio (padrão: 9:16)
  --silence-thresh <dB>     Sensibilidade de silêncio (padrão: -30dB)
  --silence-duration <sec>  Pausa mínima para corte (padrão: 0.8s)
  --caption-style <style>   Estilo de legendas: impact (padrão), word, full
  --openai                  Usar API OpenAI Whisper para transcrição
  --local                   Usar Whisper local (offline)
  --captions <file.srt>     Arquivo de legendas externo
  --caption-template <id>   Template de legenda (ver studio caption-templates)
  --no-captions             Gerar corte sem legendas (pula transcrição)
  --broll <file>            Arquivo de B-roll/cena de apoio (pode ser repetido)
  --music <file.mp3>        Arquivo de música de fundo para ducking
  --layout <layout>         Layout do B-roll: fullscreen, pip, split_bottom ou split_top
  --overlay-duration <mode> inserts (2-4s) ou full (todo o clipe)
  --background <file>       Pack de fundo para studio cutout
  --engine <rembg>          Motor de recorte de pessoa (padrão: rembg)
  --fps <n>                 FPS do recorte (padrão: 15)
  --python <path>           Interpretador Python para o motor de recorte
  --min-dur <sec>           Duração mínima para detecção de gancho (padrão: 30)
  --max-dur <sec>           Duração máxima para detecção de gancho (padrão: 60)`);
  process.exit(0);
}

if (!SUBCOMMANDS.has(command)) {
  console.error(`Unknown command: '${command}'. Run 'esquadrao --help' for available commands.`);
  process.exit(1);
}

// ponytail: direct file resolution for command modules; upgrade when complex routing needed.
const candidates = [
  new URL(`../src/commands/${command}.js`, import.meta.url),
  new URL(`../src/${command}.js`, import.meta.url),
];
const target = candidates.find((url) => existsSync(url));

if (!target) {
  console.error(`Command '${command}' is not yet implemented.`);
  process.exit(1);
}

try {
  const mod = await import(target.href);
  const handler = mod.run || mod.default || mod[command];
  if (typeof handler !== 'function') {
    throw new Error(`Command module '${command}' does not export a runnable function.`);
  }
  await handler({ positionals: positionals.slice(1), flags });
} catch (err) {
  console.error(`Error executing '${command}':`, err.message);
  process.exit(1);
}
