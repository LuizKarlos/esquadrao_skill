# Guia Operacional para LLMs e Agentes de IA — Esquadrão de Conteúdo Studio

Este guia estabelece o padrão de comportamento, diálogo e orquestração para assistentes inteligentes (Claude Code, Cursor, Codex CLI, Grok Build e Hermes) ao interagir com usuários na produção de vídeos automatizados.

---

## 1. Regra de Ouro: Soberania da Decisão do Usuário

O assistente de IA **nunca** deve impor uma configuração padrão arbitrária:
- **Não force formato widescreen (16:9):** Mais de 80% do consumo atual de cortes ocorre em formato vertical (9:16). Sempre pergunte a intenção do usuário.
- **Não force fundo preto (`dark`):** O modo `dark` é voltado para testes ou canais puramente tipográficos. A maioria dos usuários deseja cortar vídeos longos com legendas (`podcast_clip`) ou unir cenas de apoio e filmagens (`edit_only`).

---

## 2. Roteiro de Interação com o Usuário

Ao ser acionado pelo usuário com comandos como *"quero criar um corte"*, *"edite este vídeo"* ou *"configure o estúdio de vídeo"*, siga este fluxo:

### Fase 1: Sondagem e Descoberta
Envie uma mensagem amigável e direta coletando as decisões essenciais:
> *"Vou preparar a esteira de edição para você. Para deixar o vídeo no ponto certo, me diga:*
> *1. **Formato:** Você quer em formato **vertical 9:16** (Reels, TikTok, Shorts) ou **widescreen 16:9** (YouTube tradicional)?*
> *2. **Estilo:** Você quer **fatiar uma gravação com legendas** sincronizadas, **unir trechos de vídeo** ou prefere **texto sobre fundo escuro**?*
> *3. Qual é o arquivo de vídeo que vamos usar de fonte?"*

### Fase 2: Checagem de Ambiente
Antes de criar arquivos, confirme apenas o Node.js:
```bash
node -v
esquadrao setup --json
```
O FFmpeg e o ffprobe vêm embutidos no pacote (`ffmpeg-static` 5.2.0 e `ffprobe-static`) e são resolvidos automaticamente. **Nunca instrua o usuário a instalar FFmpeg**, usar `sudo`, `brew`, `winget` ou `apt`: o `setup` reporta a origem resolvida (`bundled`, `cache` ou `system`).

### Fase 3: Preparação do Workspace
Execute no terminal:
```bash
# 1. Instalar o CLI globalmente se ainda não estiver presente
npm install -g @esquadrao/cli

# 2. Configurar o workspace atual
esquadrao setup

# 3. Inicializar o estúdio
esquadrao studio init --dest ./workspace
```

A inicialização cria a seguinte árvore real no workspace:
```text
workspace/
├── assets/       # Cópias locais das mídias importadas
├── packages/     # EditPlans (editplan.json), transcrições e ganchos
├── artifacts/    # Vídeos finais em MP4 gerados pelo renderizador
└── studio.json   # Manifesto do estúdio e inventário de assets
```
*(Nota: O estúdio cria estritamente `assets/`, `packages/`, `artifacts/` e `studio.json`. Pastas como `editplans/`, `renders/` e `qa/` não são geradas.)*

> **Onboarding:** No modo `podcast_clip`, o `esquadrao onboard` executa o pipeline real de `auto-clip` e aceita `--captions`, `--openai`, `--local` ou `--no-captions`. Sem motor de legenda, ele aplica `--no-captions`, gera o corte real sem legendas e avisa; nunca prometa legendas sem informar o pré-requisito.

### Fase 4: Importação da Mídia e Leitura dos Metadados
Importe o arquivo do usuário e anote o ID do asset:
```bash
esquadrao studio import /caminho/do/video.mp4 --dest ./workspace --json
```
A resposta retorna:
```json
{
  "id": "AST-A1B2C3D4",
  "metadata": {
    "duration_s": 45.2,
    "width": 1920,
    "height": 1080,
    "has_audio": true
  }
}
```

### Fase 5: Montagem do EditPlan
Com base nas escolhas do usuário, crie `./workspace/packages/editplan.json`.
- Para formato vertical: `width: 1080`, `height: 1920`.
- Para formato widescreen: `width: 1920`, `height: 1080`.
- Ajuste os pontos de corte (`in_ms`, `out_ms`) garantindo que `out_ms <= duration_s * 1000`.

**Apresente um resumo claro para o usuário antes de renderizar:**
> *"Preparei o plano de corte:*
> *- Formato: Vertical 9:16 (1080x1920)*
> *- Trecho: 00:05 a 00:35 (30 segundos)*
> *- Legendas: 3 frases sincronizadas com áudio nivelado*
> *Posso iniciar a renderização no seu computador?"*

### Fase 6: Renderização e QA
Após a confirmação:
```bash
esquadrao studio render ./workspace/packages/editplan.json --dest ./workspace --json
esquadrao studio qa ./workspace/artifacts/video.mp4 --plan ./workspace/packages/editplan.json
```
Entregue o caminho do vídeo final gerado e confirme que a checagem técnica passou com sucesso.

### Fase Alternativa Rápida: Pipeline Integrado de Auto-Corte (`auto-clip`)
Quando o usuário deseja fatiar pausas mortas a partir de um vídeo longo sem montar o `editplan.json` manualmente:
```bash
# Executa corte de silêncios (>0.8s), montagem de cortes contíguos e renderização com QA:
esquadrao studio auto-clip /caminho/do/video.mp4 --dest ./workspace --json
```
O comando emite o resumo com total de silêncio expurgado, quantidade de cortes contíguos e o artefato renderizado aprovado.

> **REGRA MANDATÓRIA PARA A LLM — NÃO PROMETER LEGENDA AUTOMÁTICA SEM PRÉ-REQUISITO:**
> O assistente de IA NÃO deve prometer ao usuário legendas automáticas sem explicitar os três caminhos suportados:
> 1. `--captions <arquivo.srt>`: Caminho canônico, offline e determinístico (recomendado).
> 2. `--openai`: Requer a variável de ambiente `OPENAI_API_KEY` para transcrição via API remota OpenAI Whisper.
> 3. `--local`: Utiliza `@xenova/transformers` + `Xenova/whisper-tiny` (declarada em `optionalDependencies`). Se o pacote opcional não estiver instalado, o comando falha com instrução acionável; use `--no-captions` para cortar sem legendas.
> O agente deve sempre solicitar um arquivo SRT, instruir a configuração de `OPENAI_API_KEY` ou instalar o modelo local antes de prometer legendas no corte.
>
> **Templates de legenda:** existem nove presets documentados em [`caption-templates.md`](caption-templates.md), disponíveis via `--caption-template <id>` ou `captions[].template`. `--caption-style impact|word|full` permanece como legado.

### Fase de Acompanhamento Visual (`studio serve` — CLI-15)

> **Checagem antes de oferecer:** rode `esquadrao studio serve --help`. Se o comando não existir, a instalação é anterior ao CLI-15; use a alternativa de terminal abaixo e não descreva uma UI ausente.

Conduza o usuário em uma frase objetiva:

```bash
# Abre o companion local no navegador, observando o workspace atual
esquadrao studio serve --dest ./workspace
```

- **Templates:** a página mostra os **nove presets** com preview de 5 s; o usuário escolhe o ID e você aplica em `--caption-template <id>` ou `captions[].template`.
- **Packs:** navegue pelo `.esquadrao/broll-catalog.json` (campos `pack`, `filename`, `duration_ms`, `description`, `tags`) e proponha 2 a 4 cenas coerentes com a fala; não invente nomes de arquivo.
- **Ao vivo:** você segue rodando `auto-clip`, `render` ou `batch` no terminal; a tela acompanha os estágios `queued` → `importing` → `detecting_silence` → `transcribing` → `planning` → `rendering` → `qa` → `done`/`failed`/`canceled`, com resumo do plano e o MP4 final.
- **Limites que você deve declarar:** bind exclusivo em `127.0.0.1`, token efêmero, allowlist de workspaces, **1 job por vez** pela UI, sem Next.js, banco ou nuvem, e sem leitura de `OPENAI_API_KEY`, Supabase ou Stripe. Nunca sugira túnel, `0.0.0.0` ou colar chaves para "liberar" a tela.

**Em instalações anteriores ao CLI-15, entregue o mesmo acompanhamento por texto:**

```bash
esquadrao studio caption-templates --json          # lista os nove templates
# leia ./workspace/.esquadrao/broll-catalog.json para escolher packs
esquadrao studio render ./workspace/packages/editplan.json --dest ./workspace --json
```

Depois informe: estágio concluído, caminho do artefato e resultado do QA. Não descreva uma UI que não existe.

---

## 3. Matriz de Tratamento de Erros Comuns

| Erro Observado | Causa Raiz | Ação Corretiva Determinística |
| :--- | :--- | :--- |
| `ffmpeg is not installed` | Binário embutido não resolvido (pacote corrompido ou instalação parcial) | Reinstalar o pacote (`npm install -g @esquadrao/cli`) e rodar `esquadrao setup`; nunca instalar FFmpeg no sistema. |
| `out_ms exceeds asset duration` | Ponto de saída além do arquivo | Obter duração real com `studio import` e recalcular `out_ms`. |
| `Missing audio stream in artifact` | Fonte sem áudio ou falha de mix | Garantir `anullsrc` para vídeo mudo ou verificar se o arquivo original tem áudio. |
| `Caption special characters error` | Caracteres `%` ou `'` na legenda | O motor trata com `\%` e `\'`. Não usar tags HTML em legendas. |
| `QA duration mismatch > 250ms` | Cortes inconsistentes com a timeline | Alinhar `timeline_start_ms` com o somatório dos cortes anteriores. |


---

## 4. Playbook Avançado: Corte de Vídeo Longo, Copy Viral, B-Rolls e Música

Quando o usuário fornecer uma gravação longa (podcast, aula, live ou entrevista de 30min a 2h), siga este roteiro de 5 passos para entregar um corte viral de alto nível:

### Passo 1: Transcrição Estruturada
Extraia o mapa textual completo com marcações de tempo:
```bash
esquadrao studio transcribe /caminho/do/video_longo.mp4 --dest ./workspace --json
```
O arquivo `./workspace/packages/transcript.json` conterá todos os blocos com `start_s`, `end_s` e `text`.

> **Aviso de Execução:** O comando `transcribe` utiliza o mesmo mecanismo do auto-clip. Requer chave `OPENAI_API_KEY` configurada ou instalação prévia do módulo `@xenova/transformers`.

### Passo 2: Análise de Copy e Seleção dos Melhores Trechos
A LLM pode rodar o detector automatizado de ganchos ou analisar manualmente o `transcript.json`:
```bash
esquadrao studio find-hooks ./workspace/packages/transcript.json --min-dur 30 --max-dur 60 --json
```
O comando retorna os Top 3 candidatos ranqueados com pontuação de gancho, timestamps exatos (`start_ms`, `end_ms`) e punchlines.

A LLM deve aplicar a **Fórmula Tripartite de Retenção Viral**:
1. **O Gancho (0 a 3 segundos):** Identifique o momento em que o orador faz uma pergunta contraintuitiva, revela um segredo ou expõe um erro comum. O corte DEVE começar exatamente na primeira palavra do gancho (ex: *"O maior erro de quem tenta vender..."*).
2. **Janela de Retenção (30s a 60s flexível):** A ideia central precisa ser explicada com clareza sem prolixidade. Se o raciocínio exigir 45s ou 55s, respeite a conclusão natural da ideia. Permita ajuste se o usuário solicitar cortes mais curtos ou mais longos.
3. **Punchline de Fechamento:** O corte encerra no clímax da resposta ou conclusão, cortando antes de transições vazias ("é isso", "então pessoal", "deixa o like").

### Passo 3: Escolha Dinâmica dos B-Rolls e Layouts
Para evitar que o corte fique monótono ("cabeça falante"), a LLM insere B-rolls (`overlays`) e escolhe o layout ideal:
- **`layout: "fullscreen"` (Padrão):** Insira a cada 5 a 8 segundos cenas de apoio temáticas (ex: dinheiro, mansões, carros, trabalho) cobrindo 100% da tela durante 2 a 3 segundos, mantendo a voz do orador contínua.
- **`layout: "split_bottom"` (Dupla Retenção):** Para canais de alta velocidade (TikTok/Shorts), divida a tela com o orador em cima e o vídeo de apoio/pack embaixo. Use `--overlay-duration full` para manter o pack na base durante todo o clipe; sem essa flag, o layout é uma janela de B-roll de 2–4 s.
- **`layout: "pip"` (Picture-in-Picture):** Quando o orador estiver apontando para um objeto ou reagindo a algo.
- **`layout: "split_top"` (Entregue em 1.7.0):** Orador embaixo e B-roll em cima, com loop. Use `--overlay-duration full` para manter o pack durante todo o clipe.
- **Recorte de pessoa / cutout (experimental / CLI-14):** `studio cutout --background <pack> --python <interpretador>` remove o fundo e compõe o pack atrás do orador. Exige Python com `rembg`/OpenCV e custa ~18–20 min de CPU por 60 s em 15 fps; não prometa tempo real. Consulte [`composicoes-especiais.md`](./composicoes-especiais.md).
- **Cutout não é um layout de overlay:** `overlays[].layout` só aceita `fullscreen`, `pip`, `split_bottom` e `split_top`. Nunca emita `layout: "cutout"`; recorte de pessoa é sempre o subcomando separado `studio cutout`.

### Passo 4: Trilha Sonora com Ducking
Importe a música de fundo e configure a atenuação de volume:
- **Ducking Dinâmico:** A propriedade `ducking: true` em `music_tracks` usa `sidechaincompress` com a fala como chave. Com `ducking: false`, aplica redução fixa de `-22 dB` via `amix` (CLI-05 resolvido em 1.7.0).

### Passo 5: Geração do EditPlan Completo e Renderização
Exemplo canônico de EditPlan com cortes, B-rolls, música e legendas estilo impacto:
```json
{
  "schema_version": 1,
  "mode": "podcast_clip",
  "output": {
    "width": 1080,
    "height": 1920,
    "fps_num": 30,
    "fps_den": 1,
    "video_codec": "h264",
    "audio_codec": "aac"
  },
  "clips": [
    {
      "kind": "video",
      "clip_id": "fala-principal",
      "asset_id": "AST-PODCAST01",
      "in_ms": 124000,
      "out_ms": 168000,
      "timeline_start_ms": 0,
      "speed": 1
    }
  ],
  "audio_tracks": [
    { "kind": "source", "clip_id": "fala-principal", "gain_db": 0 }
  ],
  "overlays": [
    {
      "kind": "video",
      "asset_id": "AST-BROLL-DINHEIRO",
      "layout": "fullscreen",
      "in_ms": 0,
      "out_ms": 3000,
      "timeline_start_ms": 6000,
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
      "text": "O MAIOR ERRO",
      "timeline_start_ms": 0,
      "duration_ms": 1200,
      "style": "impact"
    }
  ]
}
```
Renderize e verifique com:
```bash
esquadrao studio render ./workspace/packages/editplan.json --dest ./workspace
esquadrao studio qa ./workspace/artifacts/video.mp4 --plan ./workspace/packages/editplan.json
```
