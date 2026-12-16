// The process table: what the Processes palette lists and the Stats
// popovers rank. macOS: one `ps`; `comm` goes last on the line because
// it is the executable's full path and may hold spaces. Linux: read
// from /proc, since Linux ps's %cpu is the average over a process's
// whole life (a ps a few ms old printed itself at 900%); `cpu` here is
// the recent share (since an earlier call, else a fresh baseline), like macOS's,
// over at least a quarter second.
import { readdir, readFile, stat } from "node:fs/promises";
import { exec } from "./exec.ts";

/** One process: `cpu` is its recent %cpu (100 = one core), `rss` resident KiB, `comm` the command (a path on macOS), `name` its basename. */
export type Proc = { pid: number; ppid: number; uid: number; cpu: number; rss: number; comm: string; name: string };

/** `ps` with headers off: pid, parent, uid, %cpu, %mem, rss, comm. */
export const PS_ARGV = process.platform === "linux" ? ["ps", "-eo", "pid=,ppid=,uid=,%cpu=,%mem=,rss=,comm="] : ["ps", "-axo", "pid=,ppid=,uid=,%cpu=,%mem=,rss=,comm="];
export const PS_MS = 5000;

/** The lines `PS_ARGV` prints as processes; a line that is not seven fields is skipped. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const comm = m[7].trim();
    if (!comm) continue;
    procs.push({ pid: +m[1], ppid: +m[2], uid: +m[3], cpu: +m[4], rss: +m[6], comm, name: comm.slice(comm.lastIndexOf("/") + 1) });
  }
  return procs;
}

/** `/proc/<pid>/stat`, the fields after `(comm)` counted from state: ppid, utime + stime and starttime in clock ticks, rss in pages. */
export type ProcStat = { ppid: number; ticks: number; start: number; rssPages: number; comm: string };

export function parseProcStat(text: string): ProcStat | undefined {
  const open = text.indexOf("("), close = text.lastIndexOf(")");
  if (open < 0 || close < open) return undefined;
  const f = text.slice(close + 2).split(" ");
  if (f.length < 22) return undefined;
  return { ppid: +f[1], ticks: +f[11] + +f[12], start: +f[19], rssPages: +f[21], comm: text.slice(open + 1, close) };
}

/** /proc counts CPU time in USER_HZ ticks, 100 a second on every Linux the kernel ABI promises. */
const TICKS_PER_S = 100;
/** The shortest window a share is taken over: one tick is 4% of it. A listing with no earlier snapshot waits exactly this long after its baseline, which is kept for the next. */
export const WINDOW_MS = 250;
/** Older than this, a snapshot says nothing about now. */
const STALE_MS = 60_000;

export type Snapshot = { at: number; procs: Map<number, ProcStat & { uid: number }> };
let recent: Snapshot[] = [];
let pageKiB: Promise<number> | undefined;

async function snapshot(): Promise<Snapshot> {
  const at = performance.now();
  const pids = (await readdir("/proc").catch(() => [] as string[])).filter((n) => /^\d+$/.test(n));
  const procs = new Map<number, ProcStat & { uid: number }>();
  await Promise.all(pids.map(async (pid) => {
    const [text, st] = await Promise.all([readFile(`/proc/${pid}/stat`, "utf8").catch(() => ""), stat(`/proc/${pid}`).catch(() => undefined)]);
    const s = text && st ? parseProcStat(text) : undefined;
    if (s) procs.set(+pid, { ...s, uid: st!.uid });
  }));
  return { at, procs };
}

/** %cpu of each process in `now` over the time since `before`; a process born in between counts all its ticks over the whole window. */
export function cpuShares(before: Snapshot, now: Snapshot, pageKiB: number): Proc[] {
  const seconds = Math.max(0.001, (now.at - before.at) / 1000);
  return [...now.procs].map(([pid, s]) => {
    const was = before.procs.get(pid);
    const ticks = was && was.start === s.start ? Math.max(0, s.ticks - was.ticks) : s.ticks;
    const cpu = Math.round((ticks / TICKS_PER_S / seconds) * 1000) / 10;
    return { pid, ppid: s.ppid, uid: s.uid, cpu, rss: s.rssPages * pageKiB, comm: s.comm, name: s.comm };
  });
}

async function linuxProcesses(): Promise<Proc[]> {
  pageKiB ??= exec(["getconf", "PAGESIZE"]).then((r) => (+r.out.trim() || 4096) / 1024, () => 4);
  const t = performance.now();
  recent = recent.filter((s) => t - s.at < STALE_MS);
  let before = recent.findLast((s) => t - s.at >= WINDOW_MS);
  if (!before) {
    const fresh = !recent.length;
    before = recent[0] ?? (await snapshot());
    if (fresh) recent = [before];
    await Bun.sleep(fresh ? WINDOW_MS : Math.max(0, WINDOW_MS - (performance.now() - before.at)));
  }
  const now = await snapshot();
  recent = [before, ...[...recent.filter((s) => s.at > before.at), now].sort((a, b) => a.at - b.at).slice(-7)];
  return cpuShares(before, now, await pageKiB);
}

/** Every process right now. */
export const listProcesses = async (): Promise<Proc[]> =>
  process.platform === "linux" ? linuxProcesses() : parsePs((await exec(PS_ARGV, { ms: PS_MS })).out);
