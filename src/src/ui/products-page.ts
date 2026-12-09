import type { ProductEntry } from '../core/contracts';
import './works-panel.css';

/** 1.1.0「产品」页：列出程序旁「产品」文件夹里的产品，以及打开过的其他产品文件夹。 */
export interface ProductsPageOptions {
  entries: ProductEntry[];
  activeId: string | null;
  onOpen: (id: string) => void | Promise<void>;
  onPick: () => void | Promise<void>;
  onRelocate: (id: string) => void | Promise<void>;
  onForget: (id: string) => void | Promise<void>;
  notify: (message: string) => void;
}
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; };
const shortPath = (dir: string) => { const parts = dir.split(/[\\/]/).filter(Boolean); return parts.length > 3 ? `…\\${parts.slice(-3).join('\\')}` : dir; };

export function renderProductsPage(host: HTMLElement, options: ProductsPageOptions): void {
  let busy = false;
  host.replaceChildren(); host.classList.add('works-host');
  const run = (button: HTMLButtonElement, task: () => void | Promise<void>) => {
    if (busy) return; busy = true; host.setAttribute('aria-busy', 'true'); button.disabled = true;
    void Promise.resolve().then(task).catch(error => options.notify(error instanceof Error ? error.message : String(error))).finally(() => { busy = false; host.removeAttribute('aria-busy'); button.disabled = false; });
  };
  const header = element('div', 'works-heading'), title = element('div');
  title.append(element('p', 'works-eyebrow', '收到的产品'), element('h1', '', '产品'), element('p', 'works-intro', '点「打开原版」，就是摆好的样子。拿到新的产品文件夹：直接拖进这个窗口，或者放进程序旁边的「产品」文件夹。'));
  const pick = element('button', 'btn primary', '打开产品文件夹…'); pick.dataset.testid = 'products-pick'; pick.onclick = () => run(pick, options.onPick);
  header.append(title, pick); host.append(header);
  const grid = element('div', 'works-grid'); grid.dataset.testid = 'products-grid';
  if (!options.entries.length) {
    const empty = element('div', 'works-empty');
    empty.append(element('h2', '', '还没有产品'), element('p', '', '把收到的产品文件夹直接拖进这个窗口，或者放进程序旁边的「产品」文件夹。也可以点右上角「打开产品文件夹…」去选。'));
    grid.append(empty);
  }
  for (const entry of options.entries) {
    const card = element('article', 'work-card'); card.dataset.testid = `product-${entry.id}`;
    const preview = element('button', 'work-preview'); preview.type = 'button'; preview.setAttribute('aria-label', `打开 ${entry.name}`);
    if (entry.thumbnail) { const img = element('img'); img.src = entry.thumbnail; img.alt = ''; preview.append(img); }
    if (entry.status !== 'ok') preview.disabled = true; else preview.onclick = () => run(preview, () => options.onOpen(entry.id));
    const body = element('div', 'work-card-body');
    const name = element('h3', 'work-name', entry.name); if (entry.id === options.activeId) name.append(element('span', 'product-editing', '正在编辑')); body.append(name);
    const where = entry.location === 'program' ? '在程序旁的「产品」文件夹' : shortPath(entry.dir);
    const meta = element('p', 'work-meta', entry.status === 'ok' ? where : `找不到了：原来在 ${shortPath(entry.dir)}`); meta.title = entry.dir;
    if (entry.status !== 'ok') meta.style.color = '#a37d4c';
    body.append(meta);
    const actions = element('div', 'work-actions');
    const action = (label: string, testid: string, task: () => void | Promise<void>) => { const b = element('button', 'work-action', label); b.type = 'button'; b.dataset.testid = testid; b.onclick = () => run(b, task); actions.append(b); };
    if (entry.status === 'ok') action('打开原版', `product-open-${entry.id}`, () => options.onOpen(entry.id));
    else action('重新找', `product-relocate-${entry.id}`, () => options.onRelocate(entry.id));
    if (entry.location === 'external') action('从列表移除', `product-forget-${entry.id}`, () => options.onForget(entry.id));
    body.append(actions); card.append(preview, body); grid.append(card);
  }
  host.append(grid);
  host.append(element('p', 'works-storage-note', '打开产品会新建一份作品，产品文件夹本身不会被改；改过的都在「我的作品」里。产品文件夹挪了地方，点「重新找」，程序会先自己在桌面、文档、下载里找。'));
}
