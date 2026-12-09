import type { Project } from '../core/contracts';
import { layerLabel, layerTree, panelOrder } from '../core/index';
import { imageUrl } from './image-url';
import './layers-panel.css';

/**
 * 1.3.0 左侧「图层」面板（借 PS 的样子，但只做老师用得上的）：
 * 每行：拖动手柄 · 缩略图 · 名字（双击改名）· 眼睛（隐藏 = 不打印）· 锁（画布上点不中）。
 * 组只有一层：组标题可折叠，组员缩进。拖动排顺序；拖到组员之间 = 进组，拖出来 = 出组。
 */
export interface LayersPanelOptions {
  project: Project;
  selection: string[];
  isolatedGroup: string | null;
  handcopy?: boolean;
  icon: (name: string) => string;
  esc: (text: string) => string;
  /** 普通点击：替换选择；toggle = Ctrl 点；range = Shift 点（ids 已算好）。 */
  selectItem: (id: string, mode: 'replace' | 'toggle') => void;
  selectRange: (ids: string[]) => void;
  selectGroup: (groupId: string, mode: 'replace' | 'toggle') => void;
  setHidden: (ids: string[], hidden: boolean) => void;
  setLocked: (ids: string[], locked: boolean) => void;
  rename: (id: string, label: string) => void;
  renameGroup: (groupId: string, name: string) => void;
  reorder: (order: Array<{ id: string; groupId?: string }>) => void;
  context: (x: number, y: number, ids: string[]) => void;
  action: (name: 'group' | 'ungroup') => void;
}

const collapsed = new Set<string>();

/** Selection-only change: update highlights in place, so a double-click on a name still lands on the same element. */
export function updateLayersSelection(panel: HTMLElement, project: Project, selection: string[], isolatedGroup: string | null): boolean {
  const list = panel.querySelector('.lp-list');
  if (!list) return false;
  const sel = new Set(selection);
  const { canGroup, canUngroup } = groupActions(project, sel);
  panel.querySelector<HTMLButtonElement>('[data-lp-action="group"]')?.toggleAttribute('disabled', !canGroup);
  panel.querySelector<HTMLButtonElement>('[data-lp-action="ungroup"]')?.toggleAttribute('disabled', !canUngroup);
  list.querySelectorAll<HTMLElement>('.lp-item').forEach(el => el.classList.toggle('selected', sel.has(el.dataset.id!)));
  list.querySelectorAll<HTMLElement>('.lp-group').forEach(el => {
    const g = el.dataset.group!, members = [...list.querySelectorAll<HTMLElement>(`.lp-item[data-group="${g}"]`)].map(m => m.dataset.id!);
    el.classList.toggle('selected', members.length > 0 && members.every(id => sel.has(id)));
    el.classList.toggle('isolated', isolatedGroup === g);
  });
  return true;
}
let anchorId: string | null = null;

function groupActions(p: Project, sel: Set<string>) {
  const chosen = p.placements.filter(v => sel.has(v.id));
  return {
    canGroup: chosen.length >= 2 && !(chosen[0].groupId && chosen.every(v => v.groupId === chosen[0].groupId)) && !chosen.some(v => v.locked),
    canUngroup: chosen.some(v => v.groupId) && !chosen.some(v => v.locked),
  };
}

type Row = { kind: 'group'; groupId: string; el: HTMLElement } | { kind: 'item'; id: string; groupId?: string; el: HTMLElement };

export function renderLayersPanel(panel: HTMLElement, o: LayersPanelOptions): void {
  const p = o.project, sel = new Set(o.selection), tree = layerTree(p);
  const assets = new Map(p.assets.map(a => [a.id, a]));
  const { canGroup, canUngroup } = groupActions(p, sel);
  const hiddenN = p.placements.filter(v => v.hidden && (!o.handcopy || v.role !== 'replacement')).length;

  const eye = (hidden: boolean, label: string) => `<button class="lp-toggle ${hidden ? 'off' : ''}" data-eye aria-label="${hidden ? '显示' : '隐藏'}${label}" title="${hidden ? '已隐藏（不打印），点一下显示' : '点一下隐藏（隐藏的不打印）'}">${o.icon(hidden ? 'eye-off' : 'eye')}</button>`;
  const lock = (locked: boolean, label: string) => `<button class="lp-toggle ${locked ? 'on' : 'idle'}" data-lock aria-label="${locked ? '解锁' : '锁定'}${label}" title="${locked ? '已锁定（画布上点不中），点一下解锁' : '点一下锁定，防止误拖'}">${o.icon(locked ? 'lock' : 'unlock')}</button>`;
  const itemRow = (id: string, inGroup?: string) => {
    const v = p.placements.find(x => x.id === id)!, a = assets.get(v.assetId), name = layerLabel(p, v);
    return `<div class="lp-row lp-item ${inGroup ? 'in-group' : ''} ${sel.has(id) ? 'selected' : ''} ${v.hidden ? 'is-hidden' : ''} ${v.locked ? 'is-locked' : ''}" data-row="item" data-id="${id}" ${inGroup ? `data-group="${inGroup}"` : ''} data-testid="layer-${id}">
      <span class="lp-grip" aria-hidden="true">${o.icon('grip')}</span>
      <img class="lp-thumb" src="${imageUrl(a?.dataUrl)}" alt="">
      <span class="lp-name" title="${o.esc(name)}（双击改名）">${o.esc(name)}</span>${v.isBackground ? '<span class="lp-tag">背景</span>' : ''}
      ${eye(!!v.hidden, name)}${lock(v.locked, name)}</div>`;
  };
  const rows = o.handcopy ? ([
    ['bottom', '底纸'],
    ['middle', '背景件（中间层）'],
    ['card', '卡片'],
    ['span', '伸出去的大件'],
  ] as const).map(([role, label]) => {
    const items = p.placements.filter(item => (item.role === 'replacement' ? 'card' : item.role) === role).sort((a, b) => b.zIndex - a.zIndex);
    return `<section class="lp-role-group" data-role-group="${role}"><h3>${label}</h3>${items.length ? items.map(item => itemRow(item.id, item.groupId)).join('') : '<p class="lp-role-empty">这里还没有素材</p>'}</section>`;
  }).join('') : tree.map(node => {
    if (node.type === 'item') return itemRow(node.placement.id);
    const ids = node.members.map(m => m.id), allSel = ids.every(id => sel.has(id)), open = !collapsed.has(node.groupId);
    const allHidden = node.members.every(m => m.hidden), anyLocked = node.members.some(m => m.locked);
    return `<div class="lp-row lp-group ${allSel ? 'selected' : ''} ${o.isolatedGroup === node.groupId ? 'isolated' : ''} ${allHidden ? 'is-hidden' : ''}" data-row="group" data-group="${node.groupId}" data-testid="layer-group-${node.groupId}">
      <button class="lp-fold ${open ? 'open' : ''}" data-fold aria-label="${open ? '收起' : '展开'}${o.esc(node.name)}">${o.icon('chevron-down')}</button>
      <span class="lp-group-icon">${o.icon('group')}</span>
      <span class="lp-name" title="${o.esc(node.name)}（双击改名）">${o.esc(node.name)}</span><span class="lp-count">${ids.length} 件</span>
      ${eye(allHidden, node.name)}${lock(anyLocked, node.name)}</div>${open ? node.members.map(m => itemRow(m.id, node.groupId)).join('') : ''}`;
  }).join('');

  panel.innerHTML = `<div class="panel-head"><div class="panel-title">图层 <span class="count">${p.placements.length} 个</span></div>
    <p class="panel-sub lp-legend"><span>${o.icon('eye')}隐藏 = 不打印</span><span>${o.icon('lock')}锁定 = 画布上点不中</span><span>${o.icon('grip')}拖动排上下</span></p></div>
    <div class="lp-tools"><button class="btn outline small" data-lp-action="group" ${canGroup ? '' : 'disabled'} title="选中几件后组合（Ctrl+G）">${o.icon('group')}<span>组合</span></button><button class="btn outline small" data-lp-action="ungroup" ${canUngroup ? '' : 'disabled'} title="取消组合（Ctrl+Shift+G）">${o.icon('ungroup')}<span>取消组合</span></button></div>
    ${hiddenN ? `<p class="lp-hidden-note" data-testid="layers-hidden-note">${o.icon('eye-off')}有 ${hiddenN} 件隐藏了，打印时不会打出来</p>` : ''}
    <div class="lp-list" data-testid="layer-list">${rows || '<p class="panel-empty">画布还是空的。<br>先从“素材”中添加图片。</p>'}<div class="lp-drop-line" hidden></div></div>
    <p class="helper lp-help">点一行选中；按住 Shift 连选，按住 Ctrl 加选。双击名字改名。点组里的一件，就只调整那一件。</p>`;

  const list = panel.querySelector<HTMLElement>('.lp-list')!;
  panel.querySelectorAll<HTMLButtonElement>('[data-lp-action]').forEach(b => b.onclick = () => o.action(b.dataset.lpAction as 'group' | 'ungroup'));

  const visibleRows = (): Row[] => [...list.querySelectorAll<HTMLElement>('.lp-row')].map(el => el.dataset.row === 'group'
    ? { kind: 'group' as const, groupId: el.dataset.group!, el }
    : { kind: 'item' as const, id: el.dataset.id!, groupId: el.dataset.group, el });
  const membersOf = (groupId: string) => p.placements.filter(v => v.groupId === groupId).map(v => v.id);

  for (const row of visibleRows()) {
    const el = row.el, ids = row.kind === 'group' ? membersOf(row.groupId) : [row.id];
    const name = el.querySelector<HTMLElement>('.lp-name')!;
    el.querySelector<HTMLButtonElement>('[data-eye]')!.onclick = e => { e.stopPropagation(); const all = p.placements.filter(v => ids.includes(v.id)); o.setHidden(ids, !all.every(v => v.hidden)); };
    el.querySelector<HTMLButtonElement>('[data-lock]')!.onclick = e => { e.stopPropagation(); const all = p.placements.filter(v => ids.includes(v.id)); o.setLocked(ids, !all.some(v => v.locked)); };
    el.querySelector<HTMLButtonElement>('[data-fold]')?.addEventListener('click', e => { e.stopPropagation(); if (row.kind !== 'group') return; collapsed.has(row.groupId) ? collapsed.delete(row.groupId) : collapsed.add(row.groupId); renderLayersPanel(panel, o); });
    el.addEventListener('click', e => {
      if ((e.target as HTMLElement).closest('button,input') || dragJustEnded) return;
      if (row.kind === 'group') { o.selectGroup(row.groupId, e.ctrlKey || e.metaKey || e.shiftKey ? 'toggle' : 'replace'); anchorId = null; return; }
      if (e.shiftKey && anchorId) {
        const flat = panelOrder(p).map(v => v.id), a = flat.indexOf(anchorId), b = flat.indexOf(row.id);
        if (a >= 0 && b >= 0) { o.selectRange(flat.slice(Math.min(a, b), Math.max(a, b) + 1)); return; }
      }
      anchorId = row.id;
      o.selectItem(row.id, e.ctrlKey || e.metaKey ? 'toggle' : 'replace');
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); o.context(e.clientX, e.clientY, ids); });
    name.addEventListener('dblclick', e => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.className = 'lp-rename'; input.maxLength = row.kind === 'group' ? 40 : 60; input.value = name.textContent || '';
      input.setAttribute('aria-label', '新名字');
      name.replaceWith(input); input.focus(); input.select();
      let done = false;
      const finish = (save: boolean) => { if (done) return; done = true; if (save) row.kind === 'group' ? o.renameGroup(row.groupId, input.value) : o.rename(row.id, input.value); else renderLayersPanel(panel, o); };
      input.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
      input.addEventListener('blur', () => finish(true));
    });
    el.addEventListener('pointerdown', e => startDrag(e, row));
  }

  // ---- drag to reorder -----------------------------------------------------------------------
  let dragJustEnded = false;
  function startDrag(e: PointerEvent, row: Row) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,input')) return;
    const startY = e.clientY, startX = e.clientX, pointer = e.pointerId;
    const draggedIds = row.kind === 'group' ? membersOf(row.groupId) : [row.id];
    let active = false, target: { beforeId: string | null; joinGroup?: string; lineY: number } | null = null;
    const line = list.querySelector<HTMLElement>('.lp-drop-line')!;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (!active) { if (Math.abs(ev.clientY - startY) < 5 && Math.abs(ev.clientX - startX) < 5) return; active = true; row.el.classList.add('dragging'); list.classList.add('drag-active'); }
      ev.preventDefault();
      const r = list.getBoundingClientRect();
      if (ev.clientY < r.top + 28) list.scrollTop -= 10; else if (ev.clientY > r.bottom - 28) list.scrollTop += 10;
      target = computeTarget(ev, row);
      list.querySelectorAll('.drop-into').forEach(el => el.classList.remove('drop-into'));
      if (!target) { line.hidden = true; return; }
      if (target.joinGroup) list.querySelectorAll<HTMLElement>(`.lp-row[data-group="${target.joinGroup}"]`).forEach(el => el.classList.add('drop-into'));
      line.dataset.label = target.joinGroup ? `放进「${list.querySelector<HTMLElement>(`.lp-group[data-group="${target.joinGroup}"] .lp-name`)?.textContent || '组合'}」` : '';
      line.hidden = false;
      line.style.top = `${target.lineY - r.top + list.scrollTop}px`;
      line.classList.toggle('indent', !!target.joinGroup);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (!active) return;
      dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 0);
      row.el.classList.remove('dragging'); list.classList.remove('drag-active'); line.hidden = true;
      list.querySelectorAll('.drop-into').forEach(el => el.classList.remove('drop-into'));
      if (!target) return;
      const order = panelOrder(p).filter(v => !draggedIds.includes(v.id));
      const moving = panelOrder(p).filter(v => draggedIds.includes(v.id)).map(v => row.kind === 'group' ? v : { id: v.id, ...(target!.joinGroup ? { groupId: target!.joinGroup } : {}) });
      const at = target.beforeId === null ? order.length : order.findIndex(v => v.id === target!.beforeId);
      order.splice(at < 0 ? order.length : at, 0, ...moving);
      o.reorder(order);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }

  /** Where would the dragged row land? Returns the id it goes before (null = bottom) and the group it joins. */
  function computeTarget(ev: PointerEvent, dragged: Row): ({ beforeId: string | null; joinGroup?: string; lineY: number }) | null {
    const draggedGroup = dragged.kind === 'group' ? dragged.groupId : null;
    const rows = visibleRows().filter(r => !(dragged.kind === 'item' && r.kind === 'item' && r.id === dragged.id) && !(draggedGroup && (r.kind === 'group' ? r.groupId === draggedGroup : r.groupId === draggedGroup)));
    if (!rows.length) return null;
    let k = rows.length;
    for (let i = 0; i < rows.length; i++) { const b = rows[i].el.getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { k = i; break; } }
    const prev = rows[k - 1], next = rows[k];
    const lineY = next ? next.el.getBoundingClientRect().top : rows[rows.length - 1].el.getBoundingClientRect().bottom;
    const firstIdOf = (r: Row): string => r.kind === 'item' ? r.id : (panelOrder(p).find(v => v.groupId === r.groupId)?.id ?? '');
    let joinGroup: string | undefined;
    if (prev && prev.kind === 'group' && !collapsed.has(prev.groupId)) joinGroup = prev.groupId;
    else if (prev && prev.kind === 'item' && prev.groupId && next && next.kind === 'item' && next.groupId === prev.groupId) joinGroup = prev.groupId;
    else if (prev && prev.kind === 'item' && prev.groupId && ev.clientX - list.getBoundingClientRect().left > 44) joinGroup = prev.groupId;
    if (draggedGroup && joinGroup) {
      // A group cannot go inside another group: put it just above that group instead.
      const header = rows.find(r => r.kind === 'group' && r.groupId === joinGroup)!;
      return { beforeId: firstIdOf(header), lineY: header.el.getBoundingClientRect().top };
    }
    if (joinGroup && prev && prev.kind === 'group') {
      // Right under an open group header → first inside the group.
      const first = rows[k];
      return { beforeId: first ? firstIdOf(first) : null, joinGroup, lineY };
    }
    if (joinGroup && (!next || next.kind !== 'item' || next.groupId !== joinGroup)) {
      // End of a group (indented drop): goes right after the group's last member.
      return { beforeId: next ? firstIdOf(next) : null, joinGroup, lineY };
    }
    return { beforeId: next ? firstIdOf(next) : null, ...(joinGroup ? { joinGroup } : {}), lineY };
  }
}
