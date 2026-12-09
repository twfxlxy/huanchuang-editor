import { icon } from './icons';
import { APP_VARIANT } from '../config/app-variant.ts';

/** Editor tour. Bumped to v2 so users who finished the old text-only tour see the spotlight tour once. */
export const ONBOARDING_STORAGE_KEY = 'decor-workbench-onboarding-v2';
/** 1.3.1: home tour (新建作品 / 我的作品 / 产品). */
export const HOME_TOUR_STORAGE_KEY = 'decor-home-tour-v1';
export const HANDCOPY_ONBOARDING_STORAGE_KEY = 'handcopy-workbench-onboarding-v1';
export const HANDCOPY_HOME_TOUR_STORAGE_KEY = 'handcopy-home-tour-v1';

type OnboardingState = {
  completed?: boolean;
  dontShowAgain?: boolean;
};

export type OnboardingHost = {
  getMode: () => 'setup' | 'editor' | 'works' | 'products';
  goSetup: () => void | Promise<void>;
  goWorks: () => void | Promise<void>;
  /** Open editor; may create a disposable empty demo work. */
  ensureEditor: () => void | Promise<void>;
  /** Trash empty tour demo work if we created one. */
  cleanupTourArtifacts: () => void | Promise<void>;
  /** 1.3.0: open the editor on one of the left tabs before a step highlights it. */
  showTool?: (tool: 'assets' | 'reference' | 'layers' | 'surface') => void | Promise<void>;
  /** 1.3.1: the open work already has things on the board (e.g. a product's original). */
  hasArrangedWork?: () => boolean;
};

/** 1.3.1：引导分两层。home = 新建作品 / 我的作品 / 产品 这几页；editor = 编辑页。各记各的「看过了」。 */
export type TourKind = 'home' | 'editor';

type Step = {
  id: string;
  title: string;
  body: string;
  tip?: string;
  /** CSS selector for the real control to spotlight; omit for centered welcome. */
  selector?: string;
  /** Extra padding around the highlight hole (px). */
  padding?: number;
  prepare?: (host: OnboardingHost) => void | Promise<void>;
  /** Only include the step when this returns true (checked when the tour opens). */
  when?: () => boolean;
};

/** 首页一层：3 步，只照亮左边的入口，不跳页面。 */
const HOME_STEPS: Step[] = [
  {
    id: 'home-products',
    title: '产品：拿来就能用',
    body: '收到的产品都在这里。点「打开原版」，就是摆好的样子，可以直接打印，也可以接着改。拿到新的产品文件夹，直接拖进窗口就行。',
    tip: '只有 3 句话，随时可以点「跳过」。',
    selector: '[data-tour="nav-products"]',
    padding: 6,
    when: () => !!document.querySelector('[data-tour="nav-products"]'),
  },
  {
    id: 'home-works',
    title: '我的作品：改过的都在这',
    body: '你改过的东西会自动保存在这里，关掉程序也不会丢。下次点开，接着改。删掉的作品先进回收站，还能找回来。',
    selector: '[data-tour="nav-works"]',
    padding: 6,
  },
  {
    id: 'home-new',
    title: '新建：用自己的图片做一面墙',
    body: '选好位置，填上墙的宽和高，再把自己的图片拖进来摆。',
    tip: '想再看一遍，点左下角「新手引导」。打开作品以后再点它，讲的是怎么摆、怎么打印。',
    selector: '[data-tour="nav-new"]',
    padding: 6,
  },
];

/** 编辑页一层：5 步。第一步看情况：打开的是摆好的产品，就先说「这是摆好的样子」；空白作品，就先教拖图片。 */
const EDITOR_INTRO_ARRANGED: Step = {
  id: 'overview',
  title: '这是摆好的样子',
  body: '中间是作品，已经按真实厘米摆好；旁边是效果图，方便对照。不想改的话，直接点右上角「打印」就行。',
  tip: '放心改：改坏了按 Ctrl+Z 撤销，或者点上面的「恢复产品原版」。',
  selector: '[data-tour="canvas"]',
  padding: 8,
  prepare: async host => { await host.ensureEditor(); await host.showTool?.('assets'); },
};

const EDITOR_INTRO_BLANK: Step = {
  id: 'import',
  title: '先把图片拖进来',
  body: '把图片文件夹，或者 PNG / JPG 图片，拖到这个框里；也可以点「导入文件夹」。你的原图不会被改。',
  tip: '只有 5 步，随时可以点「跳过」。',
  selector: '[data-tour="asset-drop"]',
  padding: 10,
  prepare: async host => { await host.ensureEditor(); await host.showTool?.('assets'); },
};

/** 基础版：都在编辑页内；任何一步都能「跳过」或按 Esc，左下角「新手引导」随时再开。 */
const EDITOR_STEPS: Step[] = [
  {
    id: 'canvas-props',
    title: '摆一摆：点一下就能改',
    body: '点一件素材：拖动换位置，拖四个角放大缩小，拖上面的小圆点旋转；右边能直接填厘米。在空白处拉一个框，可以一次选好几件；点右键还有更多操作。',
    selector: '[data-tour="properties"]',
    padding: 8,
    prepare: host => host.ensureEditor(),
  },
  {
    id: 'layers',
    title: '图层：一件素材一行',
    body: '点眼睛：隐藏这件，隐藏的不打印。点锁：锁上以后在画布上点不中、拖不动，不怕碰歪。按住一行上下拖，调整谁压着谁。',
    tip: '选好几件按 Ctrl+G，组合成一组，以后一起动。名字可以双击改。',
    selector: '[data-tour="layers"]',
    padding: 6,
    prepare: async host => { await host.ensureEditor(); await host.showTool?.('layers'); },
  },
  {
    id: 'resize',
    title: '墙的尺寸不一样？改这里',
    body: '在「尺寸」里填上你的墙有多宽、多高，再选原来的排版怎么跟着变，不用重新摆。下面有小预览，不满意按 Ctrl+Z。',
    selector: '[data-tour="resize"]',
    padding: 6,
    prepare: async host => { await host.ensureEditor(); await host.showTool?.('surface'); },
  },
  {
    id: 'print',
    title: '打印：按真实大小',
    body: '点「打印」，选 A4 或 A3。纸放不下的大件会自动切成几块，印上编号，拼起来就行；隐藏的素材不会打印。打印机里一定要选「实际大小 / 100%」。',
    tip: '改过的作品会自动保存在左边「我的作品」。想再看一遍：点左下角「新手引导」。',
    selector: '[data-tour="print"]',
    prepare: host => host.ensureEditor(),
  },
];

const HANDCOPY_HOME_STEPS: Step[] = [
  { id: 'home-products', title: '产品：打开就能用', body: '收到的手抄报产品会放在这里。打开后能直接打印，也可以接着调整。', selector: '[data-tour="nav-products"]', padding: 6, when: () => !!document.querySelector('[data-tour="nav-products"]') },
  { id: 'home-works', title: '我的作品：下次接着改', body: '调整过的作品会保存在这里，关掉程序后也能继续。', selector: '[data-tour="nav-works"]', padding: 6 },
  { id: 'home-new', title: '新建一张手抄报', body: '选好底纸，确认尺寸，再放入自己的图片和剪贴件。', selector: '[data-tour="nav-new"]', padding: 6 },
];

const HANDCOPY_EDITOR_INTRO_ARRANGED: Step = {
  id: 'overview', title: '摆好的手抄报', body: '这是摆好的手抄报，直接打印也行，想挪就拖。',
  tip: '改错了可以撤销；想恢复整张原摆放，可以点“全部放回原位”。',
  selector: '[data-tour="canvas"]', padding: 8,
  prepare: async host => { await host.ensureEditor(); await host.showTool?.('assets'); },
};

const HANDCOPY_EDITOR_INTRO_BLANK: Step = {
  id: 'import', title: '先放进自己的图片', body: '点“添加图片”或把 PNG、JPG 文件拖进左边。',
  tip: '原图不会被改；摆好后可以直接打印。', selector: '[data-tour="asset-drop"]', padding: 10,
  prepare: async host => { await host.ensureEditor(); await host.showTool?.('assets'); },
};

const HANDCOPY_EDITOR_STEPS: Step[] = [
  { id: 'handcopy-assets', title: '素材会跟着版本切换', body: '上方可以切换语文或英文，也可以换女孩或男孩。替换卡点一下盖到原位置，再点或按右键撤掉。', selector: '[data-testid="variant-switches"]', padding: 6, prepare: async host => { await host.ensureEditor(); await host.showTool?.('assets'); } },
  { id: 'handcopy-layers', title: '看看剪贴件的前后层次', body: '底纸在最下面；背景件、卡片和伸出去的大件分组显示。可以点眼睛隐藏，点锁固定位置。', selector: '[data-tour="layers"]', padding: 6, prepare: async host => { await host.ensureEditor(); await host.showTool?.('layers'); } },
  { id: 'handcopy-reference', title: '对照效果图', body: '可以把效果图半透明地叠在底纸上对齐。它只帮助摆放，不会打印，也不会进入导出的作品图片。', selector: '[data-tour="canvas"]', padding: 8, prepare: async host => { await host.ensureEditor(); await host.showTool?.('reference'); } },
  { id: 'handcopy-print', title: '打印时选实际大小', body: '点“打印”查看纸张预览；大件会按真实尺寸切成几张。打印机选“实际大小 / 100%”。语文版还可以勾选是否同时打印替换卡。', selector: '[data-tour="print"]', padding: 6, prepare: host => host.ensureEditor() },
];

function stepsFor(kind: TourKind, host: OnboardingHost | null): Step[] {
  if (APP_VARIANT === 'handcopy') {
    if (kind === 'home') return HANDCOPY_HOME_STEPS.filter(step => !step.when || step.when());
    const arranged = host?.hasArrangedWork?.() === true;
    return [arranged ? HANDCOPY_EDITOR_INTRO_ARRANGED : HANDCOPY_EDITOR_INTRO_BLANK, ...HANDCOPY_EDITOR_STEPS];
  }
  if (kind === 'home') return HOME_STEPS.filter(step => !step.when || step.when());
  const arranged = host?.hasArrangedWork?.() === true;
  return [arranged ? EDITOR_INTRO_ARRANGED : EDITOR_INTRO_BLANK, ...EDITOR_STEPS];
}

let hostRef: OnboardingHost | null = null;
let resizeObserver: ResizeObserver | null = null;
let repositionHandler: (() => void) | null = null;
let escapeHandler: ((e: KeyboardEvent) => void) | null = null;

export function setOnboardingHost(host: OnboardingHost): void {
  hostRef = host;
}

const keyFor = (kind: TourKind) => APP_VARIANT === 'handcopy'
  ? (kind === 'home' ? HANDCOPY_HOME_TOUR_STORAGE_KEY : HANDCOPY_ONBOARDING_STORAGE_KEY)
  : (kind === 'home' ? HOME_TOUR_STORAGE_KEY : ONBOARDING_STORAGE_KEY);

function readState(kind: TourKind): OnboardingState {
  try {
    const raw = localStorage.getItem(keyFor(kind));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as OnboardingState;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeState(kind: TourKind, next: OnboardingState): void {
  try { localStorage.setItem(keyFor(kind), JSON.stringify(next)); } catch { /* storage may be unavailable */ }
}

export function shouldAutoShowOnboarding(kind: TourKind = 'editor'): boolean {
  const state = readState(kind);
  return !(state.completed || state.dontShowAgain);
}

export function markOnboardingDone(dontShowAgain: boolean, kind: TourKind = 'editor'): void {
  writeState(kind, { completed: true, dontShowAgain: dontShowAgain || readState(kind).dontShowAgain === true });
}

export function resetOnboardingPreference(): void {
  writeState('editor', {});writeState('home', {});
  try { localStorage.removeItem(HANDCOPY_ONBOARDING_STORAGE_KEY);localStorage.removeItem(HANDCOPY_HOME_TOUR_STORAGE_KEY); } catch { /* storage may be unavailable */ }
}

export function isOnboardingOpen(): boolean {
  return !!document.querySelector('.tour-root');
}

function teardownListeners(): void {
  if (repositionHandler) {
    window.removeEventListener('resize', repositionHandler);
    window.removeEventListener('scroll', repositionHandler, true);
    repositionHandler = null;
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (escapeHandler) {
    window.removeEventListener('keydown', escapeHandler, true);
    escapeHandler = null;
  }
}

export function closeOnboarding(): void {
  teardownListeners();
  document.querySelectorAll('.tour-root').forEach(el => el.remove());
}

function placeCard(card: HTMLElement, hole: DOMRect | null): void {
  const gap = 14;
  const margin = 12;
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  if (!hole) {
    card.style.left = `${Math.max(margin, (vw - cw) / 2)}px`;
    card.style.top = `${Math.max(margin, (vh - ch) / 2)}px`;
    card.dataset.placement = 'center';
    return;
  }

  const below = hole.bottom + gap;
  const above = hole.top - gap - ch;
  const preferBelow = below + ch + margin <= vh || above < margin;
  let top = preferBelow ? below : above;
  top = Math.max(margin, Math.min(top, vh - ch - margin));

  let left = hole.left + hole.width / 2 - cw / 2;
  left = Math.max(margin, Math.min(left, vw - cw - margin));

  // If card overlaps the hole heavily, try to the right/left of the hole.
  const cardRect = { left, top, right: left + cw, bottom: top + ch };
  const overlaps =
    cardRect.left < hole.right + 4 &&
    cardRect.right > hole.left - 4 &&
    cardRect.top < hole.bottom + 4 &&
    cardRect.bottom > hole.top - 4;
  if (overlaps) {
    const right = hole.right + gap;
    const leftSide = hole.left - gap - cw;
    if (right + cw + margin <= vw) {
      left = right;
      top = Math.max(margin, Math.min(hole.top, vh - ch - margin));
    } else if (leftSide >= margin) {
      left = leftSide;
      top = Math.max(margin, Math.min(hole.top, vh - ch - margin));
    }
  }

  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  card.dataset.placement = preferBelow ? 'below' : 'above';
}

function updateSpotlight(root: HTMLElement, selector: string | undefined, padding: number): DOMRect | null {
  const hole = root.querySelector<HTMLElement>('.tour-hole');
  const card = root.querySelector<HTMLElement>('.tour-card');
  if (!hole || !card) return null;

  if (!selector) {
    hole.hidden = true;
    hole.style.cssText = '';
    placeCard(card, null);
    return null;
  }

  const target = document.querySelector<HTMLElement>(selector);
  if (!target) {
    hole.hidden = true;
    placeCard(card, null);
    return null;
  }

  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  const rect = target.getBoundingClientRect();
  const pad = padding;
  const top = Math.max(8, rect.top - pad);
  const left = Math.max(8, rect.left - pad);
  const width = Math.min(window.innerWidth - left - 8, rect.width + pad * 2);
  const height = Math.min(window.innerHeight - top - 8, rect.height + pad * 2);

  hole.hidden = false;
  hole.style.top = `${top}px`;
  hole.style.left = `${left}px`;
  hole.style.width = `${width}px`;
  hole.style.height = `${height}px`;

  const holeRect = new DOMRect(left, top, width, height);
  placeCard(card, holeRect);
  return holeRect;
}

export function openOnboarding(options: { force?: boolean; kind?: TourKind } = {}): void {
  closeOnboarding();
  const host = hostRef;
  const kind: TourKind = options.kind ?? (host && host.getMode() !== 'editor' ? 'home' : 'editor');
  const steps = stepsFor(kind, host);
  if (!steps.length) return;
  let step = 0;
  let busy = false;

  const root = document.createElement('div');
  root.className = 'tour-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '新手引导');
  root.dataset.tourKind = kind;

  const finish = async (persist: boolean, isLast: boolean): Promise<void> => {
    if (busy) return;
    busy = true;
    const dont = (root.querySelector('#tour-dont-show') as HTMLInputElement | null)?.checked === true;
    if (persist) markOnboardingDone(dont || isLast, kind);
    else if (dont) markOnboardingDone(true, kind);
    closeOnboarding();
    try {
      await host?.cleanupTourArtifacts();
    } catch {
      /* ignore */
    }
  };

  const render = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    const total = steps.length;
    const current = steps[step]!;
    const isLast = step === total - 1;

    try {
      if (current.prepare && host) await current.prepare(host);
    } catch (error) {
      console.warn('[onboarding] prepare failed', error);
    }

    // Wait a frame (or two) so DOM from prepare is painted.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    const dots = steps.map((_, i) =>
      `<span class="tour-dot ${i === step ? 'active' : i < step ? 'done' : ''}" aria-hidden="true"></span>`,
    ).join('');

    root.innerHTML = `
      <div class="tour-shade" data-tour-ui="shade"></div>
      <div class="tour-hole" hidden aria-hidden="true"></div>
      <div class="tour-card" role="document">
        <div class="tour-card-top">
          <div class="tour-kicker">${icon('leaf')}<span>新手引导</span><span class="tour-step-count">${step + 1} / ${total}</span></div>
          <button type="button" class="icon-button tour-close" data-tour-ui="close" title="关闭" aria-label="关闭">${icon('close')}</button>
        </div>
        <h2 id="tour-title">${current.title}</h2>
        <p class="tour-body">${current.body}</p>
        ${current.tip ? `<p class="tour-tip">${icon('shield')}<span>${current.tip}</span></p>` : ''}
        <div class="tour-dots" aria-hidden="true">${dots}</div>
        <label class="tour-skip-label"><input type="checkbox" id="tour-dont-show"> 下次打开不再自动显示</label>
        <div class="tour-actions">
          <button type="button" class="btn outline" data-tour-ui="skip">跳过</button>
          <div class="tour-nav">
            ${step > 0 ? `<button type="button" class="btn outline" data-tour-ui="prev">上一步</button>` : ''}
            <button type="button" class="btn primary" data-tour-ui="next">${isLast ? (kind === 'home' ? '知道了' : '开始使用') : '下一步'}</button>
          </div>
        </div>
      </div>`;

    root.classList.toggle('is-centered', !current.selector);
    const applyPosition = (): void => {
      updateSpotlight(root, current.selector, current.padding ?? 8);
    };
    applyPosition();
    // Re-measure after scrollIntoView / fonts.
    window.setTimeout(applyPosition, 120);
    window.setTimeout(applyPosition, 320);

    teardownListeners();
    repositionHandler = () => applyPosition();
    window.addEventListener('resize', repositionHandler);
    window.addEventListener('scroll', repositionHandler, true);
    const target = current.selector ? document.querySelector(current.selector) : null;
    if (target && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => applyPosition());
      resizeObserver.observe(target);
    }
    escapeHandler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void finish(true, isLast);
      }
    };
    window.addEventListener('keydown', escapeHandler, true);

    root.querySelectorAll<HTMLButtonElement>('[data-tour-ui]').forEach(button => {
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const action = button.dataset.tourUi;
        if (action === 'close' || action === 'skip') void finish(true, isLast);
        else if (action === 'prev' && step > 0) {
          step -= 1;
          busy = false;
          void render();
        } else if (action === 'next') {
          if (isLast) void finish(true, true);
          else {
            step += 1;
            busy = false;
            void render();
          }
        }
      };
    });

    (root.querySelector('[data-tour-ui="next"]') as HTMLButtonElement | null)?.focus();
    busy = false;
  };

  document.body.append(root);
  void render();
}

/** Open the tour for the page the user is on, once per layer. */
export function maybeAutoOpenOnboarding(kind?: TourKind): void {
  const resolved: TourKind = kind ?? (hostRef && hostRef.getMode() !== 'editor' ? 'home' : 'editor');
  if (!shouldAutoShowOnboarding(resolved) || isOnboardingOpen()) return;
  window.requestAnimationFrame(() => { if (!isOnboardingOpen()) openOnboarding({ force: true, kind: resolved }); });
}
