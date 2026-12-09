import type { HistoryState, Project } from './contracts.ts';

/** Immutable snapshots share asset arrays and dataUrl strings; never clone image bytes. */
export function createHistory(project: Project, limit = 60): HistoryState {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('历史数量必须是正整数');
  return { past: [], present: project, future: [], limit };
}

export function commitHistory(history: HistoryState, project: Project): HistoryState {
  if (project === history.present) return history;
  return { ...history, past: [...history.past, history.present].slice(-history.limit), present: project, future: [] };
}

export function undoHistory(history: HistoryState): HistoryState {
  if (!history.past.length) return history;
  return { ...history, past: history.past.slice(0, -1), present: history.past[history.past.length - 1],
    future: [history.present, ...history.future].slice(0, history.limit) };
}

export function redoHistory(history: HistoryState): HistoryState {
  if (!history.future.length) return history;
  return { ...history, past: [...history.past, history.present].slice(-history.limit), present: history.future[0],
    future: history.future.slice(1) };
}

export function canUndo(history: HistoryState): boolean { return history.past.length > 0; }
export function canRedo(history: HistoryState): boolean { return history.future.length > 0; }
