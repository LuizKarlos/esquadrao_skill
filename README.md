# Esquadrão de Conteúdo CLI (`@esquadrao/cli`)

Framework autônomo local e CLI de orquestração de skills, execução de papéis técnicos e produção automatizada de vídeo vertical (9:16) e widescreen (16:9) via FFmpeg, com formato e estilo definidos pelo usuário.

> **Sem login, sem API key, sem créditos, sem telemetria e sem upload para nuvem.** O CLI não exige conta nem autenticação: tudo roda na sua máquina.

---

## Documentação Canônica e Sincronia de Desenvolvimento

Este repositório (`LuizKarlos/esquadrao_skill`) adota engenharia rigorosa centrada no código e opera sincronizado com o funil de vendas e área de membros (`LuizKarlos/esquadrao_funil`):

- **[`SPEC.md`](./SPEC.md)**: Especificação técnica canônica contendo arquitetura sem dependências obrigatórias (motor local opcional), contratos dos comandos `onboard` e `studio`, soberania de escolha de formato pelo usuário e matriz de papéis.
- **[`GLOSSARY.md`](./GLOSSARY.md)**: Fonte canônica de terminologia, equivalências técnicas, códigos de saída e matriz anti-delírio.
- **[`ROADMAP.md`](./ROADMAP.md)**: Esteira viva de engenharia estruturada em 5 fases vinculadas às issues do repositório.
- **[`Guia Operacional para LLMs`](./skill-media-producer/references/llm-agent-guide.md)**: Playbook completo para agentes inteligentes (Claude, Cursor, Codex, Grok, Hermes) conduzirem onboarding sem alucinações.
- **[`Catálogo de Templates de Legenda`](./skill-media-producer/references/caption-templates.md)**: Nove presets visuais com fonte, cores, contorno, sombra e medidas, disponíveis via `--caption-template`.
- **[`Prova de Corte em 3 Níveis`](./skill-media-producer/references/corte-podcast-3-niveis.md)**: Procedimento validado para demonstrar corte de pausas longas e respiros curtos, com métricas e critérios de aceite.

---

## Overview

`@esquadrao/cli` provides a portable, zero-required-dependency bridge to run skills, roles, and tools across any AI coding agent and CLI (local transcription is an optional add-on):

- **Grok Build** (`.agents/skills/`)
- **Claude Code** (`.claude/skills/`)
- **Codex CLI** (`.codex/skills/`, `AGENTS.md`)
- **Cursor** (`.cursor/rules/*.mdc`)
- **Hermes / VS Code** (detectados em `~/.hermes/` e `.vscode/`; sem cópia de skills)

## Requisitos (zero configuração)

- **Node.js** >= 18 para executar o pacote (o `npx` já baixa e roda sem instalação global).
- **FFmpeg & ffprobe**: vêm **embutidos** no pacote (`ffmpeg-static` 5.2.0 e `ffprobe-static`), resolvidos automaticamente na ordem ambiente → cache local → binário do pacote → `PATH`. Nada a instalar, nenhum comando de sistema, nenhum `sudo`, nenhuma edição de `PATH`; o CLI injeta os binários no processo.
- **Python 3 + rembg**: apenas para `studio cutout` (recorte de pessoa). Recurso opcional.

## Installation

### Run directly via npx
```bash
npx @esquadrao/cli setup
```

### Install globally via npm
```bash
npm install -g @esquadrao/cli
esquadrao setup
```

## Commands

```bash
# Comando principal canônico: esquadrao
esquadrao onboard [--mode <mode>] [--format <9:16|16:9>] [--dest <path>] [--file <file>] [--captions <file.srt>] [--openai] [--local] [--no-captions] [--verbose] [--json]

# Auto-corte integrado: detecta silêncio, expurga pausas e renderiza com QA
# Legendas: use --captions <file.srt>, --openai (com OPENAI_API_KEY) ou --local (Whisper local opcional)
esquadrao studio auto-clip <video.mp4> [--captions <file.srt>] [--openai] [--local] [--broll <file>] [--music <file.mp3>] [--layout fullscreen|pip|split_bottom|split_top] [--overlay-duration inserts|full] [--silence-thresh -30dB] [--silence-duration 0.8] [--format 9:16] [--caption-style impact]

# Detector rápido de silêncio e pausas mortas
esquadrao studio detect-silence <video.mp4> [--json]

# Transcrição estruturada para análise de copy (exporta transcript.json e transcript.srt via --captions, --openai ou --local)
esquadrao studio transcribe <video.mp4> [--captions <file.srt>] [--openai] [--local] [--json]

# Configurar skills nos harnesses locais do usuário (.agents, .claude, .codex, .cursor)
# Copia as 18 skills, os scripts auxiliares e o catálogo semântico (.esquadrao/broll-catalog.json)
esquadrao setup [--dest <path>] [--json]

# Inspecionar e executar papéis canônicos
esquadrao role [list | info <id> | prompt <id> | matrix] [--json]

# Inicializar workspace e importar mídia
esquadrao studio init [--dest <path>]
esquadrao studio import <file>

# Renderizar plano manual, lote de planos ou executar QA
esquadrao studio render <editplan.json>
esquadrao studio batch <dir> [--dest <path>] [--stop-on-error] [--json]
esquadrao studio qa <artifact.mp4> [--plan <editplan.json>]
esquadrao studio cutout <video.mp4> --background <pack.mp4> [--python <interpretador>] [--fps 15]

# Companion visual local (CLI-15): observa os jobs da LLM e permite disparar 1 job pela UI
esquadrao studio serve [--port 4310] [--dest <workspace>] [--no-open] [--json]
```

## Primeiro acesso

### Teste de 30 segundos (sem importar mídia)

Valide a instalação e veja um vídeo pronto antes de tocar em qualquer arquivo:

```bash
npx @esquadrao/cli onboard --mode dark --dest .
```

Ou, com instalação global: `esquadrao onboard --mode dark --dest .`. O comando confere o ambiente, renderiza um vídeo de teste 1080x1920 com áudio e roda o QA — em segundos, com código de saída `0` e `QA: PASSED`. Se esse passo funcionar, FFmpeg, fontes e escrita em disco estão prontos.

O comando `onboard` conduz o cliente do zero até o primeiro vídeo renderizado com validação automatizada de QA. No modo `podcast_clip`, ele executa o pipeline real de `studio auto-clip` (detecção de silêncio, cortes, legendas e QA) e aceita `--captions`, `--openai`, `--local` ou `--no-captions`. Sem qualquer fonte de legenda, aplica `--no-captions` automaticamente, gera o corte real sem legendas e avisa; já o `studio auto-clip` direto, sem `--no-captions`, falha com código `1`.

```bash
# Fluxo guiado interativo:
esquadrao onboard

# Execução não interativa com flags:
esquadrao onboard --mode dark --dest ./workspace
esquadrao onboard --mode edit_only --file ./raw.mp4 --dest ./workspace
esquadrao onboard --mode podcast_clip --file ./podcast.mp4 --captions ./podcast.srt --dest ./workspace
```

### Flags do Onboard:
- `--mode <podcast_clip | edit_only | dark>`: Modo de vídeo (cortes com legendas, decupagem ou tipografia).
- `--format <9:16 | 16:9>`: Proporção de tela definida pelo usuário (Vertical 9:16 para mobile ou Widescreen 16:9 para desktop).
- `--dest <path>`: Diretório do workspace (persiste no perfil do workspace em `<workspace>/.esquadrao/profile.json`, com espelho em `studio.json`). Sem `--dest`, o CLI descobre o workspace subindo a partir do diretório atual até encontrar `studio.json`.
- `--file <path>`: Arquivo de vídeo fonte (pode ser repetido para múltiplos arquivos).
- `--captions <file.srt>`: Legenda SRT para o modo `podcast_clip`.
- `--openai`: Usa OpenAI Whisper (requer `OPENAI_API_KEY`).
- `--local`: Usa o motor local `@xenova/transformers` (opcional).
- `--no-captions`: Gera o corte sem legendas, de forma explícita.
- `--verbose`: Exibe logs detalhados do FFmpeg em caso de erro.
- `--json`: Retorna resultado estruturado em formato JSON.

> **Importante — Soberania do Usuário:** Nem fundo preto (`dark`) nem widescreen (`16:9`) são impostos como padrão. O usuário escolhe a proporção e o estilo de edição.

### Configurar proporção, legendas e áudio

Siga o [guia completo de configuração inicial para Windows / PowerShell](skill-media-producer/references/configuracao-inicial.md): preparação do projeto, importação, plano de edição, formatos vertical/horizontal, legendas, áudio, renderização e QA. A referência acompanha a instalação da `skill-media-producer` e documenta as opções disponíveis e os limites atuais.

### Templates de legenda
O catálogo canônico tem nove presets sem fundo sólido — MrBeast Yellow, TikTok White, Gold Stroke, Green Stroke, Neon Glitch, Minimal Lower Third, Red Stroke, Heavy White e Mono Clean. Fonte, cores, contorno, sombra e medidas estão em [`caption-templates.md`](skill-media-producer/references/caption-templates.md).

**Disponível desde o CLI 1.5.0:** use `--caption-template <id>` em `studio auto-clip`/`studio render` ou `captions[].template` no EditPlan. `--caption-style impact|word|full` continua como legado.

## Estrutura do workspace

Ao inicializar o estúdio via `esquadrao studio init` (ou no primeiro uso via `onboard`), a seguinte árvore de diretórios é criada:

```
workspace/
├── assets/       # Mídias brutas e assets importados (vídeos, áudios, b-rolls)
├── packages/     # Planos de corte e edição gerados (editplan.json)
├── artifacts/    # Vídeos finais renderizados (.mp4); QA é emitido em JSON/stdout
└── studio.json   # Manifesto do estúdio e inventário de assets registrados
```

## Companion visual local (CLI-15)

O `studio serve` mantém a LLM no terminal e o usuário no navegador, no mesmo workspace:

1. A LLM roda `esquadrao studio import`, `auto-clip`, `render` ou `batch` normalmente.
2. O usuário abre `esquadrao studio serve` (ou apenas observa, se o job foi disparado pela LLM) e vê os nove templates de legenda, os packs do `.esquadrao/broll-catalog.json` e o progresso do job em tempo real.
3. A página mostra o estágio atual (`queued` → `importing` → `detecting_silence` → `transcribing` → `planning` → `rendering` → `qa` → `done`/`failed`/`canceled`), um resumo humano do `EditPlan` e o vídeo final assim que o QA aprova.
4. Opcionalmente, a UI dispara **um job por vez** no workspace autorizado — sempre em `127.0.0.1`, com token efêmero de sessão.

O servidor é Node stdlib (`dependencies: {}`), não usa Next.js, banco ou nuvem e não lê `OPENAI_API_KEY`, Supabase ou Stripe. Contrato completo e critérios de aceite: [`SPEC.md §2.2.16`](./SPEC.md#2216-companion-visual-local-e-observabilidade-ao-vivo-esquadrao-studio-serve).

## Exemplos de EditPlan por Modo

### 1. Modo `dark` (zero footage, textos/overlays):
```json
{
  "schema_version": 1,
  "mode": "dark",
  "clips": [
    {
      "kind": "text",
      "text": "Esquadrão Onboarding",
      "duration_ms": 1000,
      "timeline_start_ms": 0
    }
  ],
  "output": {
    "width": 1080,
    "height": 1920,
    "fps_num": 30,
    "fps_den": 1,
    "video_codec": "h264",
    "audio_codec": "aac"
  }
}
```

### 2. Modo `edit_only` (2 cortes contíguos de fontes de vídeo):
```json
{
  "schema_version": 1,
  "mode": "edit_only",
  "clips": [
    {
      "kind": "video",
      "asset_id": "AST-12345678",
      "clip_id": "c1",
      "in_ms": 0,
      "out_ms": 500,
      "timeline_start_ms": 0,
      "speed": 1
    },
    {
      "kind": "video",
      "asset_id": "AST-12345678",
      "clip_id": "c2",
      "in_ms": 500,
      "out_ms": 1000,
      "timeline_start_ms": 500,
      "speed": 1
    }
  ],
  "audio_tracks": [
    { "kind": "source", "clip_id": "c1", "gain_db": 0 },
    { "kind": "source", "clip_id": "c2", "gain_db": 0 }
  ],
  "output": {
    "width": 1080,
    "height": 1920,
    "fps_num": 30,
    "fps_den": 1,
    "video_codec": "h264",
    "audio_codec": "aac"
  }
}
```

### 3. Modo `podcast_clip` (>= 1 corte com legendas visuais):
```json
{
  "schema_version": 1,
  "mode": "podcast_clip",
  "clips": [
    {
      "kind": "video",
      "asset_id": "AST-12345678",
      "clip_id": "c1",
      "in_ms": 0,
      "out_ms": 1000,
      "timeline_start_ms": 0,
      "speed": 1
    }
  ],
  "audio_tracks": [
    { "kind": "source", "clip_id": "c1", "gain_db": 0 }
  ],
  "captions": [
    {
      "text": "Esquadrão Podcast Clip",
      "timeline_start_ms": 0,
      "duration_ms": 1000
    }
  ],
  "output": {
    "width": 1080,
    "height": 1920,
    "fps_num": 30,
    "fps_den": 1,
    "video_codec": "h264",
    "audio_codec": "aac"
  }
}
```

### 4. Modo `podcast_clip` dinâmico (com B-Rolls, Trilha Sonora e Ducking):
```json
{
  "schema_version": 1,
  "mode": "podcast_clip",
  "clips": [
    {
      "kind": "video",
      "clip_id": "orador-01",
      "asset_id": "AST-PODCAST01",
      "in_ms": 15000,
      "out_ms": 45000,
      "timeline_start_ms": 0,
      "speed": 1
    }
  ],
  "audio_tracks": [
    { "kind": "source", "clip_id": "orador-01", "gain_db": 0 }
  ],
  "overlays": [
    {
      "asset_id": "AST-BROLL01",
      "layout": "fullscreen",
      "in_ms": 0,
      "out_ms": 3000,
      "timeline_start_ms": 5000,
      "duration_ms": 3000
    }
  ],
  "music_tracks": [
    {
      "asset_id": "AST-TRILHA01",
      "gain_db": -22,
      "ducking": true
    }
  ],
  "captions": [
    {
      "text": "O MAIOR SEGREDO",
      "timeline_start_ms": 0,
      "duration_ms": 1500,
      "style": "impact"
    }
  ],
  "output": {
    "width": 1080,
    "height": 1920,
    "fps_num": 30,
    "fps_den": 1,
    "video_codec": "h264",
    "audio_codec": "aac"
  }
}
```

## Industry Roles Matrix

All roles follow standardized industry nomenclature, structural authority boundaries, and zero-dependency contract validation:

| Role ID | Title | Access | Description |
| :--- | :--- | :--- | :--- |
| `product-manager` | Product Manager | Read/Write | Requirements contracts, bounded scope, acceptance criteria |
| `system-analyst` | Systems Analyst | Read-Only | Repository mapping, dependency graphs, architectural recon |
| `software-architect` | Principal Software Architect | Read/Write | System decomposition, interface invariants, rollback criteria |
| `tech-lead` | Technical Lead | Read/Write | Architectural adjudication, technical trade-offs, standard enforcement |
| `security-engineer` | Security Engineer | Read-Only | Adversarial threat modeling, vulnerability auditing, boundary checks |
| `software-engineer` | Senior Software Engineer | Read/Write | Production code implementation, unit tests, minimal working diffs |
| `code-reviewer` | Code Reviewer | Read-Only | Independent peer review, anti-slop linting, anti-self-review guard |
| `sre-engineer` | Site Reliability Engineer | Read/Write | Failure diagnosis, root cause analysis (RCA), fix contracts |
| `qa-engineer` | QA Engineer | Read-Only | Release verification, operational criteria check, terminal gates |
| `technical-writer` | Technical Writer | Read/Write | Developer guides, API documentation, changelogs, ADR records |
| `engineering-manager` | Engineering Manager | Read/Write | Milestone roadmaps, sprint backlogs, follow-up task generation |
| `media-producer` | Media Producer | Read/Write | Video edit plans, timeline cuts (>=100ms), NFC text, media QA |

## Skills Matrix

As 6 skills de engenharia abaixo são advisory, exceto pelos scripts locais citados. As 12 skills de papel são prompts de autoridade. Apenas `skill-media-producer` executa o pipeline de vídeo.

| Skill | Description |
| :--- | :--- |
| `skill-orchestrate` | Mission orchestration guidance, local DAG validation, and git-based checkpoints (swarm locks and WorkRecords not implemented) |
| `skill-pipeline` | DAG decomposition and topological wave calculation; auto-healing is documented as a pattern, not executed |
| `skill-review` | Dual-blind review protocol, anti-slop heuristics, and voice calibration guidance (no automated engine) |
| `skill-audit` | SHA-256 Merkle chain verification; ed25519 receipts and time-travel replay are advisory only |
| `skill-context` | AST outline slicing; OpenAPI 3.1 synthesis and <3k context packets are advisory only |
| `skill-ui` | WCAG 2.1 contrast and 44x44px touch-target checks; semantic DOM and visual TDD are advisory only |
| `skill-product-manager` | Requirements synthesis, scope boundaries, and acceptance criteria |
| `skill-system-analyst` | Read-only codebase reconnaissance, dependency mapping, and touchpoints |
| `skill-software-architect` | Architectural contracts, system invariants, and rollback conditions |
| `skill-tech-lead` | Proposal arbitration, technical debt evaluation, and engineering guidelines |
| `skill-security-engineer` | Threat modeling, injection and privilege audit, fail-closed enforcement |
| `skill-software-engineer` | Implementation of atomic patches and focused unit tests |
| `skill-code-reviewer` | Independent diff review, anti-slop inspection, and anti-self-review |
| `skill-sre-engineer` | Root-cause analysis (RCA) and deterministic fix contracts |
| `skill-qa-engineer` | Final operational release gates and acceptance certification |
| `skill-technical-writer` | Developer guides, ADR documentation, and changelog authoring |
| `skill-engineering-manager` | Milestone derivations, sprint task backlogs, and agile planning |
| `skill-media-producer` | Video timeline cuts, audio gain leveling, NFC text overlays, media QA, permanent split and cutout |

## Standalone Scripts

All scripts run directly with Node.js stdlib (zero dependencies):

- `node scripts/dag_validator.js tasks.json` - Validates DAG acyclicity and computes topological waves.
- `node scripts/merkle_verify.js ledger.json` - Verifies cryptographic continuity of Merkle blocks.
- `node scripts/ast_slice.js src/app.js` - Extracts structural AST signatures reducing tokens by >60%.
- `node scripts/wcag_check.js --fg="#000" --bg="#fff"` - Checks WCAG contrast ratios and target sizes.

## Limitações atuais

- **Legendas automáticas:** a transcrição no `studio auto-clip` e `studio transcribe` depende de SRT (`--captions <file.srt>`), da API OpenAI (`--openai` com `OPENAI_API_KEY`) ou do motor local (`--local`, `@xenova/transformers` em `optionalDependencies`). Sem nenhum deles, o comando falha com código `1` e instrução acionável; use `--no-captions` para gerar o corte explicitamente sem legendas (CLI-02/CLI-03 resolvidos em 1.4.0). O motor local foi validado com áudio real em 1.7.0; teste opt-in em `tests/local_whisper.integration.test.js`.
- **Lote sequencial:** `esquadrao studio batch <dir>` renderiza todos os planos `*.json` do diretório e agrega o QA; a execução é sequencial, sem paralelismo interno (CLI-07).
- **Saída consolidada no auto-clip:** cada execução entrega um vídeo final com os trechos de fala concatenados; não gera dezenas de cortes separados por gravação. Para vários planos, use `studio batch`.
- **Enquadramento de fonte widescreen:** uma fonte 16:9 em saída 9:16 é ajustada com `scale=decrease` + `pad` (tarjas); não há recorte inteligente com tracking de rosto.
- **Legendas palavra por palavra:** timestamps reais por palavra vêm de `--openai` ou `--local`; com `--captions` SRT, o tempo é distribuído linearmente entre as palavras do bloco.
- **Recorte de pessoa com troca de fundo:** `studio cutout` é experimental e exige Python com `rembg`, `onnxruntime`, `opencv-python-headless` e `numpy`; sem isso, falha com instrução. Saída 9:16, 15 fps por padrão, ~18–20 min de CPU por 60 s. Sem cache de máscaras ou GPU nesta versão. Detalhes em [`skill-media-producer/references/composicoes-especiais.md`](./skill-media-producer/references/composicoes-especiais.md).
- **Companion visual:** `studio serve` (CLI-15) abre a UI apenas em `127.0.0.1`, com token efêmero e allowlist de workspaces; não há túnel, exposição de rede nem leitura de chaves. Previews são gerados sob demanda (5 s por template) e cacheados em `<stateDir>/previews/`.

## Testing

Run the native test suite:
```bash
npm test
```

## License

MIT

---

## 🛡️ Auditoria Atlas MCP & Jev: Sanitização Concluída

> **AVISO DE CONFORMIDADE:** A etapa de produção de tutoriais está **CONFORME E LIBERADA**.
> Sanitização de nomes de pacotes (`@esquadrao/cli`), binários (`esquadrao`) e manifestos (`esquadrao-studio`) executada com sucesso. Erradicação de 100% dos termos legados.
