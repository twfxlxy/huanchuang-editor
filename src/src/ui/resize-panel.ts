import type { Project } from '../core/contracts';
import './resize-panel.css';
import { placementBounds, resizeSummary, resizeSurfaceKeepingLayout, type AnchorStep, type ResizeAnchor, type ResizeMode } from '../core/index';

/** 1.1.0 画布尺寸面板：改尺寸时让用户选“原来的排版怎么办”，一步应用，可撤销。 */
export interface ResizeBlockOptions {
  project: () => Project;
  sourceTag: string;
  apply: (next: Project, message: string) => void;
  icon: (name: string) => string;
}

const cm = (mm: number) => Math.round(mm) / 10;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const times = (v: number) => `×${(Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '')}`;
const MODE_TEXT: Record<ResizeMode, string> = { keep: '只改边框', scale: '整版缩放', spread: '按新比例拉开' };

export function mountResizeBlock(root: HTMLElement, options: ResizeBlockOptions): void {
  const start = options.project();
  let draftW = cm(start.surface.widthMm), draftH = cm(start.surface.heightMm);
  let mode: ResizeMode | null = null, anchor: ResizeAnchor = { x: 0.5, y: 0.5 };

  root.innerHTML = `<h3>完成后的尺寸 <span class="tag">${options.sourceTag}</span></h3>
    <div class="dimension-row">
      <label>宽度<div class="input-unit"><input id="surface-width" data-testid="surface-width" aria-label="宽度（cm）" type="number" step="0.1" min="1" max="2000" value="${draftW}"><span>cm</span></div></label>
      <label>高度<div class="input-unit"><input id="surface-height" data-testid="surface-height" aria-label="高度（cm）" type="number" step="0.1" min="1" max="2000" value="${draftH}"><span>cm</span></div></label>
    </div>
    <button class="btn outline small" type="button" data-resize="swap" data-testid="swap-surface">${options.icon('rotate')}<span>切换横竖</span></button>
    <div class="resize-options" data-testid="resize-options"></div>
    <p class="helper resize-idle">尺寸选错了也没关系：改好宽高后，可以选择原来的排版怎么跟着变。</p>`;
  const wInput = root.querySelector<HTMLInputElement>('#surface-width')!, hInput = root.querySelector<HTMLInputElement>('#surface-height')!;
  const box = root.querySelector<HTMLElement>('.resize-options')!, idle = root.querySelector<HTMLElement>('.resize-idle')!;

  const valid = () => draftW >= 1 && draftW <= 2000 && draftH >= 1 && draftH <= 2000;
  const changed = () => { const p = options.project(); return Math.abs(draftW * 10 - p.surface.widthMm) > 0.01 || Math.abs(draftH * 10 - p.surface.heightMm) > 0.01; };
  const defaultMode = (): ResizeMode => {
    const p = options.project();
    if (draftW * 10 >= p.surface.widthMm && draftH * 10 >= p.surface.heightMm) return 'keep';
    return resizeSummary(p, draftW * 10, draftH * 10, 'keep').overflowCount ? 'scale' : 'keep';
  };
  const apply = () => {
    if (!valid()) return;
    const p = options.project(), w = draftW * 10, h = draftH * 10;
    const next = p.placements.length ? resizeSurfaceKeepingLayout(p, w, h, mode || defaultMode(), anchor) : resizeSurfaceKeepingLayout(p, w, h, 'keep');
    options.apply(next, `尺寸已改为 ${draftW} × ${draftH} cm${p.placements.length ? `（${MODE_TEXT[mode || defaultMode()]}）` : ''}，可按 Ctrl+Z 撤销`);
  };
  const reset = () => { const p = options.project(); draftW = cm(p.surface.widthMm); draftH = cm(p.surface.heightMm); wInput.value = String(draftW); hInput.value = String(draftH); mode = null; render(); };

  function preview(next: Project, old: Project, m: ResizeMode): string {
    const W = next.surface.widthMm, H = next.surface.heightMm, OW = old.surface.widthMm, OH = old.surface.heightMm;
    const spanW = Math.max(W, OW), spanH = Math.max(H, OH), s = Math.min(232 / spanW, 92 / spanH);
    const ox = (240 - W * s) / 2, oy = (100 - H * s) / 2;
    const rects = next.placements.filter(p => !p.isBackground).map(p => { const b = placementBounds(p); return `<rect x="${(ox + b.xMm * s).toFixed(1)}" y="${(oy + b.yMm * s).toFixed(1)}" width="${Math.max(1, b.widthMm * s).toFixed(1)}" height="${Math.max(1, b.heightMm * s).toFixed(1)}" rx="1"/>`; }).join('');
    const oldFrame = m === 'keep' ? `<rect class="old" x="${(ox + anchor.x * (W - OW) * s).toFixed(1)}" y="${(oy + anchor.y * (H - OH) * s).toFixed(1)}" width="${(OW * s).toFixed(1)}" height="${(OH * s).toFixed(1)}"/>` : '';
    return `<svg class="resize-preview" viewBox="0 0 240 100" aria-label="改后预览"><rect class="board" x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${(W * s).toFixed(1)}" height="${(H * s).toFixed(1)}"/>${oldFrame}<g class="pieces">${rects}</g></svg>`;
  }

  function render() {
    const p = options.project();
    if (!valid() || !changed()) { box.innerHTML = valid() ? '' : '<p class="resize-warn">请填写 1～2000 cm 之间的宽度和高度</p>'; idle.style.display = p.placements.length ? '' : 'none'; return; }
    idle.style.display = 'none';
    if (!p.placements.length) { box.innerHTML = `<div class="resize-actions"><button class="btn primary small" type="button" data-resize="apply" data-testid="resize-apply">应用新尺寸</button><button class="btn outline small" type="button" data-resize="cancel">还原</button></div>`; bind(); return; }
    const m = mode || defaultMode(), w = draftW * 10, h = draftH * 10;
    const sum = { keep: resizeSummary(p, w, h, 'keep'), scale: resizeSummary(p, w, h, 'scale'), spread: resizeSummary(p, w, h, 'spread') };
    const hint: Record<ResizeMode, string> = {
      keep: sum.keep.overflowCount ? '素材大小不变；新画布装不下原排版，会有素材伸到外面' : '素材大小不变，打印出来也不变',
      scale: `全部素材一起${sum.scale.pieceScale >= 1 ? '放大' : '缩小'}到 ${pct(sum.scale.pieceScale)}`,
      spread: `素材 ${pct(sum.spread.pieceScale)}，左右间距 ${times(sum.spread.spacingX)}，上下间距 ${times(sum.spread.spacingY)}`,
    };
    const card = (k: ResizeMode) => `<button type="button" class="resize-mode ${m === k ? 'active' : ''} ${k === 'keep' && sum.keep.overflowCount ? 'warn' : ''}" data-mode="${k}" data-testid="resize-mode-${k}" aria-pressed="${m === k}"><strong>${MODE_TEXT[k]}${k === defaultMode() ? '<em>推荐</em>' : ''}</strong><span>${hint[k]}</span></button>`;
    const anchors: AnchorStep[] = [0, 0.5, 1];
    const anchorGrid = m === 'spread' ? '' : `<div class="resize-anchor"><span>排版放在</span><div class="anchor-grid">${anchors.map(y => anchors.map(x => `<button type="button" data-ax="${x}" data-ay="${y}" class="${anchor.x === x && anchor.y === y ? 'active' : ''}" aria-label="${['上', '中', '下'][anchors.indexOf(y)]}${['左', '中', '右'][anchors.indexOf(x)]}" title="${['上', '中', '下'][anchors.indexOf(y)]}${['左', '中', '右'][anchors.indexOf(x)]}"></button>`).join('')).join('')}</div></div>`;
    const next = resizeSurfaceKeepingLayout(p, w, h, m, anchor);
    box.innerHTML = `<p class="resize-lead">原来的排版怎么办？</p><div class="resize-modes">${card('keep')}${card('scale')}${card('spread')}</div>${anchorGrid}${preview(next, p, m)}<div class="resize-actions"><button class="btn primary small" type="button" data-resize="apply" data-testid="resize-apply">应用新尺寸</button><button class="btn outline small" type="button" data-resize="cancel">还原</button></div><p class="helper">应用后可按 Ctrl+Z 撤销。虚线框是原来的大小。</p>`;
    bind();
  }
  function bind() {
    box.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode as ResizeMode; render(); });
    box.querySelectorAll<HTMLButtonElement>('[data-ax]').forEach(b => b.onclick = () => { anchor = { x: Number(b.dataset.ax) as AnchorStep, y: Number(b.dataset.ay) as AnchorStep }; render(); });
    box.querySelector<HTMLButtonElement>('[data-resize="apply"]')?.addEventListener('click', apply);
    box.querySelector<HTMLButtonElement>('[data-resize="cancel"]')?.addEventListener('click', reset);
  }
  const onInput = () => { draftW = Number(wInput.value); draftH = Number(hInput.value); render(); };
  for (const input of [wInput, hInput]) { input.addEventListener('input', onInput); input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); onInput(); if (!options.project().placements.length || mode) apply(); else box.querySelector<HTMLButtonElement>('[data-resize="apply"]')?.focus(); } }); }
  root.querySelector<HTMLButtonElement>('[data-resize="swap"]')!.onclick = () => { [draftW, draftH] = [draftH, draftW]; wInput.value = String(draftW); hInput.value = String(draftH); render(); };
  render();
}
