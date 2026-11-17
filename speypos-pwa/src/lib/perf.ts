// Opt-in benchmark marks. Enable with localStorage.setItem('speypos_perf', '1').
export interface PerfRecord {
  name: string;
  at: number;
  sinceMs?: number;
  from?: string;
}

declare global {
  interface Window {
    __speyposPerf?: PerfRecord[];
  }
}

function isEnabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('speypos_perf') === '1';
  } catch {
    return false;
  }
}

export function perfMark(name: string, from?: string): void {
  if (!isEnabled()) return;

  performance.mark(name);
  const at = performance.now();
  const record: PerfRecord = { name, at: Number(at.toFixed(1)) };

  if (from) {
    const start = performance.getEntriesByName(from, 'mark').at(-1);
    if (start) {
      record.from = from;
      record.sinceMs = Number((at - start.startTime).toFixed(1));
    }
  }

  (window.__speyposPerf ??= []).push(record);
  console.debug('[perf]', record);
}
