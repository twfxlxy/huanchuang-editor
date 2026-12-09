import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, rectangle, clip, endPath } from 'pdf-lib';
import type { PDFFont, PDFImage, PDFPage } from 'pdf-lib';
import type { PrintPageItem, PrintPlan, PrintTile, Project } from '../core/contracts';
import { validatePrintPlan } from '../core/manual-print.ts';
import { APP_CONFIG } from '../config/app-variant.ts';

const pt = (millimetres: number) => millimetres * 72 / 25.4;

/** Chinese marks are rendered by the system font into a PNG; the PDF standard font only covers Latin text. */
export type LabelRenderer = (text: string, options: { heightMm: number; vertical?: boolean; bold?: boolean }) => Promise<{ png: Uint8Array; widthMm: number; heightMm: number } | null>;
export function createCanvasLabelRenderer(createCanvas: () => HTMLCanvasElement): LabelRenderer {
  return async (text, { heightMm, vertical, bold }) => {
    const pxPerMm = 12, fontPx = Math.round(heightMm * pxPerMm * .78);
    const canvas = createCanvas(), ctx = canvas.getContext('2d'); if (!ctx) return null;
    const font = `${bold ? '700 ' : ''}${fontPx}px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Source Han Sans SC",sans-serif`;
    ctx.font = font; const length = Math.ceil(ctx.measureText(text).width) + 4, thick = Math.round(heightMm * pxPerMm);
    canvas.width = vertical ? thick : length; canvas.height = vertical ? length : thick;
    const g = canvas.getContext('2d'); if (!g) return null; g.font = font; g.fillStyle = '#3d463f'; g.textBaseline = 'middle';
    if (vertical) { g.translate(thick / 2, 2); g.rotate(Math.PI / 2); g.fillText(text, 0, 0); } else g.fillText(text, 2, thick / 2);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')); if (!blob) return null;
    return { png: new Uint8Array(await blob.arrayBuffer()), widthMm: canvas.width / pxPerMm, heightMm: canvas.height / pxPerMm };
  };
}
export const canvasLabelRenderer: LabelRenderer = (text, options) =>
  typeof document === 'undefined' ? Promise.resolve(null) : createCanvasLabelRenderer(() => document.createElement('canvas'))(text, options);

export const tileName = (tile: PrintTile, part = tile.part) => `${tile.label}-${part}`;
const partAt = (tile: PrintTile, col: number, row: number) => row * tile.cols + col + 1;
/** Footer text for one block: which neighbours join where. */
export function tileJoinText(tile: PrintTile): string {
  const sides: string[] = [];
  if (tile.col > 0) sides.push(`左接 ${tileName(tile, partAt(tile, tile.col - 1, tile.row))}`);
  if (tile.col < tile.cols - 1) sides.push(`右接 ${tileName(tile, partAt(tile, tile.col + 1, tile.row))}`);
  if (tile.row > 0) sides.push(`上接 ${tileName(tile, partAt(tile, tile.col, tile.row - 1))}`);
  if (tile.row < tile.rows - 1) sides.push(`下接 ${tileName(tile, partAt(tile, tile.col, tile.row + 1))}`);
  return `${tileName(tile)}（共 ${tile.count} 块，${sides.join('、')}）`;
}

async function placeLabel(document: PDFDocument, page: PDFPage, render: LabelRenderer, font: PDFFont, fallback: string, text: string, xMm: number, yMm: number, options: { heightMm: number; vertical?: boolean; bold?: boolean; maxLengthMm?: number; center?: boolean; blackText?: boolean }) {
  const label = await render(text, options).catch(() => null);
  if (!label) { page.drawText(fallback, { x: pt(xMm), y: pt(yMm), size: Math.max(4, pt(options.heightMm) * .8), font, color: options.blackText ? rgb(0,0,0) : rgb(.24, .27, .25) }); return; }
  const image = await document.embedPng(label.png);
  let w = label.widthMm, h = label.heightMm;
  const limit = options.maxLengthMm; if (limit && (options.vertical ? h : w) > limit) { const k = limit / (options.vertical ? h : w); w *= k; h *= k; }
  // center: the given coordinate along the text direction is the label's midpoint.
  if (options.center) { if (options.vertical) yMm -= h / 2; else xMm -= w / 2; }
  page.drawImage(image, { x: pt(xMm), y: pt(yMm), width: pt(w), height: pt(h) });
}

/** Glue strip, alignment line and block names inside the strip that the neighbour will cover, drawn in the block's own (possibly rotated) frame. */
async function drawTileMarks(document: PDFDocument, page: PDFPage, render: LabelRenderer, font: PDFFont, item: PrintPageItem, tile: PrintTile) {
  const W = item.widthMm, H = item.heightMm, O = tile.overlapMm, grey = rgb(.35, .38, .36);
  const line = (x1: number, y1: number, x2: number, y2: number, dash?: number[]) => page.drawLine({ start: { x: pt(x1), y: pt(y1) }, end: { x: pt(x2), y: pt(y2) }, thickness: .6, color: grey, dashArray: dash });
  // Local frame is y-up with the block's bottom-left at (0,0).
  if (tile.col < tile.cols - 1) {
    page.drawRectangle({ x: pt(W - O), y: 0, width: pt(O), height: pt(H), color: rgb(.55, .6, .57), opacity: .22 });
    line(W - O, 0, W - O, H, [3, 2]);
    await placeLabel(document, page, render, font, `${tileName(tile)} | ${tileName(tile, partAt(tile, tile.col + 1, tile.row))} >`, `${tileName(tile)} ｜ ${tileName(tile, partAt(tile, tile.col + 1, tile.row))} 盖到虚线`, W - O + 2.5, H / 2, { heightMm: 5, vertical: true, bold: true, center: true, maxLengthMm: Math.max(10, H - 4) });
  }
  if (tile.row < tile.rows - 1) {
    page.drawRectangle({ x: 0, y: 0, width: pt(tile.col < tile.cols - 1 ? W - O : W), height: pt(O), color: rgb(.55, .6, .57), opacity: .22 });
    line(0, O, W, O, [3, 2]);
    await placeLabel(document, page, render, font, `${tileName(tile)} | ${tileName(tile, partAt(tile, tile.col, tile.row + 1))} v`, `${tileName(tile)} ｜ ${tileName(tile, partAt(tile, tile.col, tile.row + 1))} 盖到虚线`, (tile.col < tile.cols - 1 ? W - O : W) / 2, 2.5, { heightMm: 5, bold: true, center: true, maxLengthMm: Math.max(10, (tile.col < tile.cols - 1 ? W - O : W) - 4) });
  }
}
/** Short crop marks just outside the straight cut edges; outer artwork edges follow the image outline. */
function drawSeamCropMarks(page: PDFPage, item: PrintPageItem, tile: PrintTile) {
  const W = item.widthMm, H = item.heightMm, grey = rgb(.3, .3, .3), gap = .6, len = 2.4;
  const mark = (x1: number, y1: number, x2: number, y2: number) => page.drawLine({ start: { x: pt(x1), y: pt(y1) }, end: { x: pt(x2), y: pt(y2) }, thickness: .4, color: grey });
  const vertical = (x: number) => { mark(x, H + gap, x, H + gap + len); mark(x, -gap, x, -gap - len); };
  const horizontal = (y: number) => { mark(-gap, y, -gap - len, y); mark(W + gap, y, W + gap + len, y); };
  if (tile.col > 0) vertical(0); if (tile.col < tile.cols - 1) vertical(W);
  if (tile.row > 0) horizontal(H); if (tile.row < tile.rows - 1) horizontal(0);
}

/** Original PNG/JPG images remain embedded at native resolution. Crop is a PDF clip. */
export async function buildPrintPdf(project: Project, plan: PrintPlan, render: LabelRenderer = canvasLabelRenderer,
  style: { markOffsetMm?: number; footerMarginMm?: number; blackText?: boolean } = {}): Promise<Uint8Array> {
  // Snapshot the chosen paper layout before image embedding yields to later UI input.
  plan = structuredClone(plan);
  const validation = validatePrintPlan(plan, project);
  if (!validation.valid) throw new Error(validation.errors.join('；')); 
  const document = await PDFDocument.create();
  document.setTitle(`${project.name} - Print`);
  document.setCreator(`${APP_CONFIG.name} ${APP_CONFIG.version}`);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const footerTextColor = style.blackText ? rgb(0, 0, 0) : rgb(.3, .35, .3);
  const originals = new Map(project.assets.map(asset => [asset.id, asset]));
  const embedded = new Map<string, PDFImage>();
  for (const sheet of plan.pages) {
    const page = document.addPage([pt(sheet.widthMm), pt(sheet.heightMm)]);
    page.drawRectangle({ x: 0, y: 0, width: pt(sheet.widthMm), height: pt(sheet.heightMm), color: rgb(1, 1, 1) });
    for (const item of sheet.items) {
      const asset = originals.get(item.assetId);
      if (!asset) throw new Error(`缺少素材：${item.name}`);
      let image = embedded.get(asset.id);
      if (!image) {
        image = asset.mime === 'image/png' ? await document.embedPng(asset.dataUrl) : await document.embedJpg(asset.dataUrl);
        embedded.set(asset.id, image);
      }
      const width = pt(item.widthMm), height = pt(item.heightMm);
      const crop = item.crop || { x: 0, y: 0, width: 1, height: 1 };
      const originX = pt(item.xMm);
      const originY = pt(sheet.heightMm - item.yMm - (item.rotation === 90 ? 0 : item.heightMm));
      const frame = () => item.rotation === 90
        ? concatTransformationMatrix(0, -1, 1, 0, originX, originY)
        : concatTransformationMatrix(1, 0, 0, 1, originX, originY);
      // A block shows its window of the complete item; unsplit items have a zero offset and full size.
      const tile = item.tile, fullW = pt(tile ? tile.fullWidthMm : item.widthMm), fullH = pt(tile ? tile.fullHeightMm : item.heightMm);
      const baseX = -pt(tile ? tile.offsetXMm : 0), baseY = height + pt(tile ? tile.offsetYMm : 0) - fullH;
      page.pushOperators(pushGraphicsState(), frame(), rectangle(0, 0, width, height), clip(), endPath());
      if (item.reversePrint) page.pushOperators(concatTransformationMatrix(-1, 0, 0, -1, width, height));
      page.drawImage(image, { x: baseX - crop.x * fullW / crop.width, y: baseY - (1 - crop.y - crop.height) * fullH / crop.height, width: fullW / crop.width, height: fullH / crop.height });
      if (tile) await drawTileMarks(document, page, render, font, item, tile);
      page.pushOperators(popGraphicsState());
      if (item.marks?.length) {
        const labels = item.marks.map(mark => mark === 'fold' ? '沿虚线折' : '背面垫高');
        const text = labels.join(' · '), fallback = item.marks.map(mark => mark === 'fold' ? 'FOLD' : 'RAISE FROM BACK').join(' / ');
        const boundsHeight = item.rotation === 90 ? item.widthMm : item.heightMm;
        const itemBottom = sheet.heightMm - item.yMm - boundsHeight;
        const labelHeight = 1.6;
        const offset = style.markOffsetMm ?? .25;
        const labelY = itemBottom - labelHeight - offset >= plan.settings.marginMm
          ? itemBottom - labelHeight - offset : itemBottom + offset;
        await placeLabel(document, page, render, font, fallback, text, Math.max(plan.settings.marginMm, item.xMm), labelY,
          { heightMm: labelHeight, bold: true, blackText: style.blackText, maxLengthMm: Math.max(8, sheet.widthMm - Math.max(plan.settings.marginMm, item.xMm) - plan.settings.marginMm) });
      }
      if (tile) { page.pushOperators(pushGraphicsState(), frame()); drawSeamCropMarks(page, item, tile); page.pushOperators(popGraphicsState()); }
    }
    if(sheet.fullPage){
      // A4底纸仍从 x=0,y=0 按原尺寸铺满。校准线放在页脚保护带，
      // 但不画普通剪贴页的页码/页脚说明，也不引入纸张边距。
      const margin=5,lineY=pt(margin+2),grey=rgb(.3,.35,.3);
      page.drawLine({start:{x:pt(margin),y:lineY},end:{x:pt(margin+50),y:lineY},thickness:.5,color:grey});
      for(const x of [margin,margin+50])page.drawLine({start:{x:pt(x),y:lineY-2},end:{x:pt(x),y:lineY+2},thickness:.5,color:grey});
      page.drawText('50 mm',{x:pt(margin+20),y:lineY+1.5,size:5,font, color: style.blackText ? footerTextColor : undefined });
      continue;
    }
    const margin = style.footerMarginMm ?? plan.settings.marginMm;
    const availableWidth = sheet.widthMm - margin * 2;
    const lineY = pt(margin + 2);
    const adjusted = sheet.items.some(item => item.scale < .999999);
    const blocks = sheet.items.filter(item => item.tile);
    const pageLabel = `${sheet.widthMm} x ${sheet.heightMm} mm | ${sheet.index + 1}/${plan.pages.length} | Print 100%${adjusted ? ' | Scaled items' : ''}${blocks.length ? ` | Tiles ${blocks.map(item => tileName(item.tile!)).join(' ')}` : ''}`;
    if (blocks.length) {
      const note = `拼接：${blocks.map(item => tileJoinText(item.tile!)).join('；')}。重叠 ${blocks[0].tile!.overlapMm} mm，右/下块盖到虚线处粘贴。`;
      const left = margin + (availableWidth >= 50 ? 55 : 0);
      await placeLabel(document, page, render, font, '', note, left, margin + .4, { heightMm: 3.4, maxLengthMm: sheet.widthMm - margin - left });
    }
    const size = Math.min(7, Math.max(3, pt(availableWidth) / (pageLabel.length * .52)));
    page.drawText(pageLabel, { x: pt(margin), y: pt(margin + 6), size, font, color: footerTextColor });
    if (availableWidth >= 50) {
      page.drawLine({ start: { x: pt(margin), y: lineY }, end: { x: pt(margin + 50), y: lineY }, thickness: .5 });
      for (const x of [margin, margin + 50]) page.drawLine({ start: { x: pt(x), y: lineY - 2 }, end: { x: pt(x), y: lineY + 2 }, thickness: .5 });
      page.drawText('50 mm', { x: pt(margin + 20), y: lineY + 1.5, size: 5, font });
    }
  }
  return document.save();
}

export async function savePrintPdf(project: Project, plan: PrintPlan): Promise<boolean> {
  const bytes = await buildPrintPdf(project, plan);
  const name = `${project.name}_打印_${plan.settings.paperLabel}`;
  if (window.desktop) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return !!await window.desktop.exportPdf({ name, base64: btoa(binary) });
  }
  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${name}.pdf`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  return true;
}
