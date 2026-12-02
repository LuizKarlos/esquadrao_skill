// Resumo humano determinístico de um EditPlan v1 (pt-BR), sem LLM.

const LAYOUT_ORDER = ['fullscreen', 'pip', 'split_bottom', 'split_top'];

function decimal(value) {
  const rounded = Math.round((Number(value) || 0) * 10) / 10;
  return rounded.toFixed(1).replace('.', ',');
}

function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function planDurationSec(plan = {}) {
  const clips = Array.isArray(plan.clips) ? plan.clips : [];
  if (plan.mode === 'dark') {
    const end = clips.reduce((max, c) => Math.max(max, ((c.timeline_start_ms || 0) + (c.duration_ms || 0)) / 1000), 0);
    return Math.max(end, 1);
  }
  return clips.reduce((sum, c) => sum + Math.max(0, ((c.out_ms || 0) - (c.in_ms || 0)) / 1000), 0);
}

export function planStats(plan = {}) {
  const clips = Array.isArray(plan.clips) ? plan.clips : [];
  const captions = Array.isArray(plan.captions) ? plan.captions : [];
  const overlays = Array.isArray(plan.overlays) ? plan.overlays : [];
  const music = Array.isArray(plan.music_tracks) ? plan.music_tracks : [];
  const template = plan.caption_template || captions.find((c) => c.template)?.template || null;
  const layouts = {};
  for (const overlay of overlays) {
    const layout = overlay.layout || 'fullscreen';
    layouts[layout] = (layouts[layout] || 0) + 1;
  }
  return {
    mode: plan.mode || 'unknown',
    clips: clips.length,
    duration_s: Number(planDurationSec(plan).toFixed(1)),
    width: plan.output?.width || null,
    height: plan.output?.height || null,
    captions: captions.length,
    caption_template: template,
    overlays: overlays.length,
    layouts,
    music_tracks: music.length,
    ducking: music.some((m) => m.ducking === true),
  };
}

export function summarizePlan(plan = {}) {
  const stats = planStats(plan);
  const parts = [];

  if (stats.mode === 'dark') parts.push(plural(stats.clips, 'texto', 'textos'));
  else parts.push(plural(stats.clips, 'clipe', 'clipes'));

  parts.push(`${decimal(stats.duration_s)} s`);
  if (stats.width && stats.height) parts.push(`${stats.width}x${stats.height}`);

  if (stats.captions > 0) {
    const label = plural(stats.captions, 'legenda', 'legendas');
    parts.push(stats.caption_template ? `${label} (${stats.caption_template})` : label);
  }

  for (const layout of LAYOUT_ORDER) {
    const count = stats.layouts[layout];
    if (count) parts.push(`${plural(count, 'B-roll', 'B-rolls')} ${layout}`);
  }

  if (stats.music_tracks > 0) {
    parts.push(`${plural(stats.music_tracks, 'trilha', 'trilhas')}${stats.ducking ? ' com ducking' : ''}`);
  }

  return parts.join(' · ');
}

export default summarizePlan;
