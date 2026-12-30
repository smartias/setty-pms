// Step-by-step timing for the review packet (get_ca_review_packet).
//
// Why: on 2026-12-30 the platform killed the connector's worker in the middle
// of packet calls ("Memory limit exceeded", "CPU Time exceeded": 256 MB and
// 2 s of CPU per worker). A killed worker logs nothing of its own, so the log
// could not say which step was running. Each step now writes one line when it
// starts and one when it ends; after a kill, the last "start" with no "end"
// is the step that was running.
//
// A line holds the step's name, how long it took and the worker's memory,
// never an argument or a result: file names and project text stay out of logs.

export interface StepTimingOptions {
  log: (line: string) => void;
  label?: string;
  now?: () => number;
  // Worker memory in MB, or null when the runtime will not say.
  mem?: () => number | null;
}

const line = (label: string, mark: string, name: string, rest: string) => `[${label}] ${mark} ${name}${rest ? " " + rest : ""}`;

// The same object with every function wrapped. A step's result and its error
// pass through untouched; a failure in the logging itself is swallowed, so
// timing can never cost a packet.
export function timedDeps<T extends Record<string, any>>(deps: T, o: StepTimingOptions): T {
  const label = o.label || "ca-packet";
  const now = o.now || (() => Date.now());
  const say = (s: string) => { try { o.log(s); } catch { /* logging must not fail a step */ } };
  const memText = () => { try { const m = o.mem ? o.mem() : null; return m == null ? "" : `${m}MB`; } catch { return ""; } };
  const out: Record<string, any> = {};
  for (const [name, fn] of Object.entries(deps)) {
    if (typeof fn !== "function") { out[name] = fn; continue; }
    out[name] = (...args: unknown[]) => {
      const t0 = now();
      say(line(label, "start", name, memText()));
      const end = (failed: boolean) => say(line(label, failed ? "FAILED" : "end", name, [`${Math.round(now() - t0)}ms`, memText()].filter(Boolean).join(" ")));
      let r: unknown;
      try { r = fn(...args); } catch (e) { end(true); throw e; }
      if (r && typeof (r as any).then === "function") {
        return (r as Promise<unknown>).then((v) => { end(false); return v; }, (e) => { end(true); throw e; });
      }
      end(false);
      return r;
    };
  }
  return out as T;
}

// Deno's own figure for the worker, in MB; null where it is not available.
export function workerMemMb(): number | null {
  try {
    const u = (globalThis as any).Deno?.memoryUsage?.();
    const b = Number(u?.rss || u?.heapUsed || 0);
    return b > 0 ? Math.round(b / 1048576) : null;
  } catch { return null; }
}
