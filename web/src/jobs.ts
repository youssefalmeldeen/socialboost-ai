import { useEffect, useState } from "react";
import { analyze } from "./analysis";
import { Cancelled, processJob } from "./engine";
import { native } from "./native";
import { makePlan } from "./planner";
import { spec } from "./profiles";
import { load, save, settings } from "./storage";
import type { Job, Media, Options } from "./types";

/** One queue, one job at a time: phones slow down badly when two encodes share the CPU. */
let jobs: Job[] = load<Job[]>("jobs", []).map((j) => (j.status === "running" || j.status === "queued" ? { ...j, status: "failed", error: "The app was closed while this was running. Run it again." } : j));
const subs = new Set<() => void>();
let active: string | null = null, cancelId: string | null = null, lastSave = 0;
let lock: Promise<unknown> = Promise.resolve();

/** FFmpeg calls from different parts of the app take turns. */
export function exclusive<T>(f: () => Promise<T>): Promise<T> { const r = lock.then(f, f); lock = r.catch(() => {}); return r; }

function changed(force = true) {
  jobs = [...jobs];
  subs.forEach((f) => f());
  if (force || Date.now() - lastSave > 5000) { lastSave = Date.now(); save("jobs", jobs.slice(0, 200)); }
}
const patch = (id: string, p: Partial<Job>, force = true) => { jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j)); changed(force); };
export function useJobs(): Job[] { const [, r] = useState(0); useEffect(() => { const f = () => r((n: number) => n + 1); subs.add(f); return () => void subs.delete(f); }, []); return jobs; }
export const getJobs = () => jobs;

export function addJobs(media: Media[], platform: string, format: string, target: string, options: Options, hasModel: boolean): string[] {
  const f = spec(platform, format), ids: string[] = [];
  const made = media.map((m, n): Job => {
    const id = `j${Date.now().toString(36)}${n}`;
    ids.push(id);
    return { id, media: m, platform, format, target, options, plan: makePlan(m.kind, m.info, m.type, f, options, hasModel), status: "queued", stage: "Waiting", progress: 0, started: 0, finished: 0, created: Date.now(), error: "", result: null, saved: false, purged: false };
  });
  jobs = [...made, ...jobs];
  changed();
  void pump();
  return ids;
}
export function cancelJob(id: string) {
  if (active === id) { cancelId = id; patch(id, { stage: "Cancelling" }); void native.cancel(); }
  else if (jobs.find((j) => j.id === id)?.status === "queued") patch(id, { status: "cancelled", finished: Date.now() });
}
export async function removeJob(id: string) {
  const j = jobs.find((x) => x.id === id);
  if (!j || j.status === "running") return;
  jobs = jobs.filter((x) => x.id !== id);
  changed();
  const mine = (await native.list()).map((x) => x.file).filter((x) => x.startsWith(id));
  await native.remove(jobs.some((x) => x.media.id === j.media.id) ? mine : [...mine, j.media.file, j.media.thumb]);
}
export async function saveJob(id: string): Promise<string> {
  const j = jobs.find((x) => x.id === id)!;
  const where = await native.save(j.result!.file, outName(j), j.result!.mime);
  patch(id, { saved: true });
  return where;
}
export const outName = (j: Job) => `${j.media.name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} _-]+/gu, "_").slice(0, 60) || "media"}_${j.platform}_${j.format}.${j.plan.container}`;

let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const j = [...jobs].reverse().find((x) => x.status === "queued");
      if (!j) break;
      active = j.id;
      patch(j.id, { status: "running", started: Date.now(), stage: "Starting" });
      const left = jobs.filter((x) => x.status === "queued").length;
      const note = (pct: number) => native.busy(true, `${j.media.name}${left ? `, ${left} more waiting` : ""}`, Math.round(pct * 100)).catch(() => {});
      await note(0);
      let last = 0;
      try {
        const plan = structuredClone(j.plan);
        const result = await exclusive(() => processJob(j.id, j.media, plan, spec(j.platform, j.format), {
          cancelled: () => cancelId === j.id,
          stage: (stage, progress) => { if (cancelId === j.id) return; patch(j.id, { stage, progress }, false); if (Date.now() - last > 1500) { last = Date.now(); void note(progress); } },
        }));
        patch(j.id, { status: "done", result, progress: 1, stage: "Done", finished: Date.now() });
        if (settings().autosave) await saveJob(j.id).catch(() => {});
      } catch (e: any) {
        patch(j.id, e instanceof Cancelled ? { status: "cancelled", finished: Date.now() } : { status: "failed", error: e.message || "Processing failed.", finished: Date.now() });
        if (!(e instanceof Cancelled)) console.error(e.log || e);
      }
      active = null;
    }
  } finally { pumping = false; await native.busy(false).catch(() => {}); }
}

/** Delete working copies past the retention time. The user's own files are never touched, only the app's copies. */
export async function sweep(everything = false, keep: string[] = []): Promise<number> {
  const h = settings().retention;
  if (!everything && !h) return 0;
  const limit = Date.now() - h * 3600e3;
  const busy = new Set([...keep, ...jobs.filter((j) => j.status === "running" || j.status === "queued").flatMap((j) => [j.id, j.media.id])]);
  const files = (await native.list()).filter((f) => (everything || f.modified < limit) && ![...busy].some((b) => f.file.startsWith(b)));
  await native.remove(files.map((f) => f.file));
  const gone = new Set(files.map((f) => f.file));
  jobs = jobs.map((j) => (j.result && gone.has(j.result.file) ? { ...j, purged: true } : j));
  if (files.length) changed();
  return files.reduce((a, f) => a + f.size, 0);
}
export const analyzeOne = (p: any) => exclusive(() => analyze(p));
