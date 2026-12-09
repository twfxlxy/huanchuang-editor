import { renderProjectPng } from './ui/canvas.ts';
import type { HandcopyVariant, Project } from './core/contracts.ts';

declare global {
  interface Window {
    tianxingHeadlessReady?: boolean;
    tianxingRenderProject?: (project: Project, options?: { transparent?: boolean; scale?: number; variant?: HandcopyVariant }) => Promise<string>;
  }
}

window.tianxingRenderProject = (project, options) => renderProjectPng(project, options);
window.tianxingHeadlessReady = true;
