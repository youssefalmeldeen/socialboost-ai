import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { LuCheck, LuCircleAlert, LuDownload, LuHouse, LuImagePlus, LuPlay, LuRefreshCw, LuSettings, LuShare2, LuSlidersHorizontal, LuTrash2, LuTriangleAlert, LuVideo, LuX } from "react-icons/lu";
import { analyzeOne, addJobs, cancelJob, exclusive, removeJob, saveJob, outName, sweep, useJobs, getJobs } from "./jobs";
import { estimate, frame } from "./engine";
import { fileUrl, native, on, type ModelInfo, type Picked } from "./native";
import { CODEC, defaultOptions, fmtSize, makePlan, planRows } from "./planner";
import * as profiles from "./profiles";
import { load, save, settings, type Settings } from "./storage";
import type { EnhKey, FormatSpec, Job, Media, Options, Plan, Step } from "./types";
import { Choice, Compare, Header, HeatStrip, Logo, Progress, Switch, Toasts, time, toast } from "./ui";

type Route = { name: "home" } | { name: "media" } | { name: "platform" } | { name: "plan" } | { name: "queue"; ids: string[] } | { name: "result"; id: string } | { name: "profiles" } | { name: "profile"; p: string; f: string } | { name: "settings" };
type Pending = { pick: Picked; media?: Media; error?: string };
const KIND = { encoding: ["Encoding", "bg-raise text-mute"], enhancement: ["Filter", "bg-deep text-text"], ai: ["AI", "bg-sun text-ink"] } as const;
const Tag = ({ k }: { k: Step["kind"] }) => <span className={"text-[12px] px-2 py-0.5 rounded font-medium " + KIND[k][1]}>{KIND[k][0]}</span>;

function App() {
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const [items, setItems] = useState<Pending[]>([]);
  const [target, setTarget] = useState<{ p: string; f: string } | null>(load("target", null));
  const [options, setOptions] = useState<Options>({ ...defaultOptions, ...load("options", {}) });
  const [info, setInfo] = useState<{ version: string; ffmpeg: string | null; model: ModelInfo } | null>(null);
  const jobs = useJobs(), route = stack[stack.length - 1], scroller = useRef<HTMLDivElement>(null);
  const go = (r: Route) => setStack((s) => [...s, r]);
  const reset = (...r: Route[]) => setStack([{ name: "home" }, ...r]);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const depth = useRef(1);
  depth.current = stack.length;

  const add = useCallback(async (picked: Picked[]) => {
    if (!picked.length) return;
    setItems((x) => [...x, ...picked.map((pick) => ({ pick }))]);
    setStack((s) => (s[s.length - 1].name === "media" ? s : [{ name: "home" }, { name: "media" }]));
    for (const pick of picked) {
      const r = await analyzeOne(pick).then((media) => ({ pick, media }), (e) => ({ pick, error: e.message as string }));
      setItems((x) => x.map((i) => (i.pick.file === pick.file ? r : i)));
    }
  }, []);
  const choose = () => native.pick().then(add).catch((e) => toast(e.message));

  useEffect(() => {
    native.info().then(setInfo).catch((e) => toast(e.message));
    const shared = () => native.shared().then(add).catch((e) => toast(e.message));
    const offs = [on("shared", shared), on("back", () => (depth.current > 1 ? back() : native.exit()))];
    shared();
    sweep().catch(() => {});
    const s = settings();
    if (s.feedAuto && s.feedUrl && Date.now() - s.feedLast > 864e5) {
      save("settings", { ...s, feedLast: Date.now() });
      profiles.updateFromFeed(s.feedUrl).then((m) => m.startsWith("Updated") && toast(m)).catch(() => {});
    }
    return () => offs.forEach((f) => f());
  }, []);
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [route]);
  useEffect(() => save("options", options), [options]);
  useEffect(() => save("target", target), [target]);

  const media = items.filter((i) => i.media).map((i) => i.media!);
  const start = () => {
    try {
      const sp = profiles.spec(target!.p, target!.f), name = `${profiles.all().platforms[target!.p].name} ${sp.label}`;
      const ids = addJobs(media, target!.p, target!.f, name, options, !!info?.model);
      setItems([]);
      reset({ name: "queue", ids });
    } catch (e: any) { toast(e.message); }
  };
  const again = (j: Job) => {
    const pick = { file: j.media.file, name: j.media.name, size: j.media.info.size, type: j.media.type };
    setTarget({ p: j.platform, f: j.format }); setOptions(j.options);
    if (j.media.kind === "video" && !j.media.info.shapeChecked) { setItems([]); void add([pick]); return; } // measured by an older version that could get portrait clips wrong
    setItems([{ pick, media: j.media }]); reset({ name: "media" }, { name: "plan" });
  };
  const running = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const tab = route.name === "settings" ? "settings" : route.name.startsWith("profile") ? "profiles" : "home";

  return (
    <div className="app">
      <div className="scroll" ref={scroller}><div className="page">
        {route.name === "home" && <Home jobs={jobs} choose={choose} open={(j) => go(j.status === "done" ? { name: "result", id: j.id } : { name: "queue", ids: [j.id] })} />}
        {route.name === "media" && <MediaScreen items={items} choose={choose} back={back} remove={(p) => { setItems((x) => x.filter((i) => i !== p)); if (!getJobs().some((j) => j.media.file === p.pick.file)) native.remove([p.pick.file]); }} next={() => go({ name: "platform" })} />}
        {route.name === "platform" && <PlatformScreen media={media} value={target} set={setTarget} back={back} next={() => go({ name: "plan" })} />}
        {route.name === "plan" && target && <PlanScreen media={media} target={target} options={options} set={setOptions} model={!!info?.model} back={back} start={start} />}
        {route.name === "queue" && <Queue jobs={jobs.filter((j) => route.ids.includes(j.id)).reverse()} back={back} open={(id) => go({ name: "result", id })} again={again} />}
        {route.name === "result" && <ResultScreen job={jobs.find((j) => j.id === route.id)} back={back} again={again} />}
        {route.name === "profiles" && <Profiles open={(p, f) => go({ name: "profile", p, f })} />}
        {route.name === "profile" && <ProfileEditor p={route.p} f={route.f} back={back} />}
        {route.name === "settings" && <SettingsScreen info={info} setModel={(model) => setInfo((i) => i && { ...i, model })} keep={items.map((i) => i.pick.file.replace(/\..*$/, ""))} />}
      </div></div>
      {running.length > 0 && route.name !== "queue" && (
        <button className="mx-4 mb-2 bg-panel rounded-lg px-4 py-3 text-left" onClick={() => reset({ name: "queue", ids: running.map((j) => j.id) })}>
          <div className="flex justify-between text-[13px] mb-2"><span className="truncate pr-3">{running[running.length - 1].stage}</span><span>{Math.round((running.find((j) => j.status === "running")?.progress ?? 0) * 100)}%</span></div>
          <Progress value={running.find((j) => j.status === "running")?.progress ?? 0} />
        </button>
      )}
      <nav className="flex border-t border-line bg-ink" aria-label="Main">
        {([["home", "Home", LuHouse], ["profiles", "Platforms", LuSlidersHorizontal], ["settings", "Settings", LuSettings]] as const).map(([id, label, I]) => (
          <button key={id} aria-current={tab === id ? "page" : undefined} className={"flex-1 min-h-16 flex flex-col items-center justify-center gap-1 text-[12px] " + (tab === id ? "text-sun" : "text-mute")} onClick={() => (id === "home" ? reset() : reset({ name: id }))}><I size={21} />{label}</button>
        ))}
      </nav>
      <Toasts />
    </div>
  );
}

function Thumb({ m, size = 64 }: { m: Media; size?: number }) {
  const [bad, setBad] = useState(false);
  return <div className="rounded-md bg-raise overflow-hidden flex-none grid place-items-center text-mute" style={{ width: size, height: size }}>{bad ? (m.kind === "video" ? <LuVideo /> : <LuImagePlus />) : <img src={fileUrl(m.thumb)} alt="" className="size-full object-cover" onError={() => setBad(true)} />}</div>;
}

function Home({ jobs, choose, open }: { jobs: Job[]; choose: () => void; open: (j: Job) => void }) {
  const done = jobs.filter((j) => j.status === "done" && j.result), saved = done.reduce((a, j) => a + Math.max(0, j.media.info.size - j.result!.size), 0);
  const by = Object.entries(done.reduce<Record<string, number>>((a, j) => ({ ...a, [j.platform]: (a[j.platform] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const names = profiles.all().platforms;
  return (
    <div className="lg:grid lg:grid-cols-[1.1fr_1fr] lg:gap-10">
      <section>
        <div className="heat h-1.5 rounded-full mb-5" />
        <h1 className="text-[34px] mb-2">SocialBoost AI</h1>
        <p className="text-mute mb-6 max-w-[34ch]">Get photos and videos ready for each platform before it compresses them. Everything stays on your phone.</p>
        <button className="btn btn-main w-full mb-8 min-h-14 text-[17px]" onClick={choose}><LuImagePlus size={22} />Choose photos or videos</button>
        {done.length > 0 && (
          <div className="mb-8">
            <div className="flex gap-8 mb-5">
              <div><div className="num text-[30px]">{done.length}</div><div className="text-mute text-[13px]">{done.length === 1 ? "file optimized" : "files optimized"}</div></div>
              <div><div className="num text-[30px]">{fmtSize(saved)}</div><div className="text-mute text-[13px]">storage saved</div></div>
            </div>
            <div className="space-y-2">{by.slice(0, 5).map(([p, n]) => <div key={p} className="flex items-center gap-3 text-[13px]"><Logo id={p} size={17} /><span className="w-24 truncate">{names[p]?.name || p}</span><div className="flex-1 h-1.5 bg-panel rounded-full"><div className="h-full bg-plum rounded-full" style={{ width: `${(n / by[0][1]) * 100}%` }} /></div><span className="w-6 text-right">{n}</span></div>)}</div>
          </div>
        )}
      </section>
      <section>
        <h2 className="text-[20px] mb-2">History</h2>
        {!jobs.length && <p className="text-mute">Files you optimize will be listed here.</p>}
        <ul className="divide-y divide-line">{jobs.slice(0, 60).map((j) => (
          <li key={j.id}><button className="w-full flex items-center gap-3 py-3 text-left" onClick={() => open(j)}><Thumb m={j.media} size={52} />
            <span className="flex-1 min-w-0"><span className="block truncate font-medium">{j.media.name}</span><span className="block text-[13px] text-mute truncate">{j.target}</span></span>
            <span className={"text-[13px] text-right " + (j.status === "failed" ? "text-bad" : j.status === "done" && j.result && j.result.size < j.media.info.size ? "text-good" : "text-mute")}>{j.status === "done" && j.result ? change(j) : { queued: "Waiting", running: "Working", failed: "Failed", cancelled: "Cancelled", done: "Done" }[j.status]}</span></button></li>
        ))}</ul>
      </section>
    </div>
  );
}
const change = (j: Job) => { const p = Math.round((1 - j.result!.size / j.media.info.size) * 100); return p > 0 ? `${p}% smaller` : p < 0 ? `${-p}% larger` : "Same size"; };

function MediaScreen({ items, choose, back, remove, next }: { items: Pending[]; choose: () => void; back: () => void; remove: (p: Pending) => void; next: () => void }) {
  const ready = items.filter((i) => i.media), wait = items.some((i) => !i.media && !i.error);
  return (
    <div>
      <Header title={items.length > 1 ? `${items.length} files` : "Your file"} back={back}><button className="btn btn-quiet" onClick={choose}>Add more</button></Header>
      {!items.length && <p className="text-mute">Nothing chosen yet.</p>}
      <div className="grid gap-4 md:grid-cols-2">{items.map((i) => (
        <article key={i.pick.file} className="bg-panel rounded-xl overflow-hidden">
          {i.media && <img src={fileUrl(i.media.thumb)} alt="" className="w-full max-h-64 object-contain bg-black" />}
          <div className="p-4">
            <div className="flex items-start gap-2"><h2 className="text-[18px] flex-1 min-w-0 break-words">{i.pick.name}</h2><button aria-label={`Remove ${i.pick.name}`} className="size-11 -m-2 grid place-items-center text-mute" onClick={() => remove(i)}><LuX size={20} /></button></div>
            {i.error ? <p className="text-bad mt-1">{i.error}</p> : !i.media ? <p className="text-mute mt-1">Reading the file…</p> : <Facts m={i.media} />}
          </div>
        </article>
      ))}</div>
      <button className="btn btn-main w-full mt-6" disabled={!ready.length || wait} onClick={next}>{wait ? "Analyzing…" : "Choose platform"}</button>
    </div>
  );
}
function Facts({ m }: { m: Media }) {
  const i = m.info, a = i.width / i.height, shape = [[16 / 9, "16:9"], [9 / 16, "9:16"], [1, "1:1"], [4 / 5, "4:5"], [4 / 3, "4:3"], [3 / 4, "3:4"], [3 / 2, "3:2"], [2 / 3, "2:3"]].find(([r]) => Math.abs(a / (r as number) - 1) < 0.015)?.[1] ?? `${a.toFixed(2)}:1`;
  const rows = [["Resolution", `${i.width} × ${i.height}`], ["Shape", shape], ["Size", fmtSize(i.size)], ...(m.kind === "video" ? [["Length", time(i.duration)], ["Frame rate", `${i.fps} FPS${i.vfr ? ", varying" : ""}`], ["Codec", CODEC[i.codec] || i.codec], ["Bitrate", `${(i.bitrate / 1e6).toFixed(1)} Mbps`], ["Colour", i.hdr || "SDR"]] : [["Type", m.type.toUpperCase()]])];
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 my-3">{rows.map(([k, v]) => <div key={k as string}><dt className="text-mute text-[13px]">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
      <div className="border-t border-line pt-3"><div className="font-medium">Quality: {m.assessment.grade} ({m.assessment.score}/100)</div><ul className="text-[13px] text-mute">{m.assessment.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>
    </>
  );
}

function PlatformScreen({ media, value, set, back, next }: { media: Media[]; value: { p: string; f: string } | null; set: (v: any) => void; back: () => void; next: () => void }) {
  const data = profiles.all().platforms, kinds = new Set(media.map((m) => m.kind));
  const fits = (f: FormatSpec) => [...kinds].every((k) => f[k]);
  const cur = value && data[value.p], sel = cur?.formats[value!.f];
  return (
    <div>
      <Header title="Where will you post it?" back={back} />
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">{Object.entries(data).map(([id, p]) => {
        const ok = Object.entries(p.formats).filter(([, f]) => fits(f)), on = value?.p === id;
        return <button key={id} disabled={!ok.length} aria-pressed={on} onClick={() => set({ p: id, f: ok[0][0] })} className={"rounded-xl min-h-24 flex flex-col items-center justify-center gap-2 text-[13px] font-medium px-1 " + (on ? "bg-sun text-ink" : "bg-panel")}><Logo id={id} size={28} />{p.name}</button>;
      })}</div>
      {cur && sel && <div className="mt-7">
        <h2 className="text-[20px] mb-3">{cur.name} format</h2>
        <div className="space-y-2" role="radiogroup">{Object.entries(cur.formats).map(([id, f]) => {
          const on = value!.f === id, s = f.video || f.image!;
          return <button key={id} role="radio" aria-checked={on} disabled={!fits(f)} onClick={() => set({ p: value!.p, f: id })} className={"w-full text-left rounded-lg px-4 py-3 border " + (on ? "border-sun bg-panel" : "border-line")}><span className="font-medium block">{f.label}</span><span className="text-[13px] text-mute">{fits(f) ? `${s.width} × ${s.height}, up to ${fmtSize(s.max_size_mb * 1048576)}${f.video?.max_duration_s ? `, ${time(f.video.max_duration_s)}` : ""}` : f.video ? "Videos only" : "Photos only"}</span></button>;
        })}</div>
      </div>}
      <button className="btn btn-main w-full mt-6" disabled={!sel || !fits(sel)} onClick={next}>See recommendation</button>
    </div>
  );
}

const ENH: { key: EnhKey; label: string; note: string; kind: Step["kind"]; video?: boolean }[] = [
  { key: "denoise", label: "Reduce noise", note: "Removes grain so the bitrate goes to real detail.", kind: "enhancement" },
  { key: "sharpen", label: "Sharpen", note: "Makes existing edges crisper.", kind: "enhancement" },
  { key: "color", label: "Correct colour", note: "Gentle contrast, brightness and white balance.", kind: "enhancement" },
  { key: "crop_bars", label: "Remove black bars", note: "Crops only bars that were detected.", kind: "enhancement" },
  { key: "stabilize", label: "Stabilize", note: "Smooths shake. Takes an extra pass.", kind: "enhancement", video: true },
  { key: "loudness", label: "Even out loudness", note: "Matches the platform's usual volume.", kind: "enhancement", video: true },
  { key: "audio_enhance", label: "Clean up audio", note: "Reduces hiss and rumble.", kind: "enhancement", video: true },
];

function PlanScreen({ media, target, options: o, set, model, back, start }: { media: Media[]; target: { p: string; f: string }; options: Options; set: (o: Options) => void; model: boolean; back: () => void; start: () => void }) {
  const [at, setAt] = useState(0), [est, setEst] = useState<number | null | "wait">(null);
  const m = media[Math.min(at, media.length - 1)], f = profiles.spec(target.p, target.f), name = `${profiles.all().platforms[target.p].name} ${f.label}`;
  const all = useMemo(() => media.map((x): { plan?: Plan; error?: string } => { try { return { plan: makePlan(x.kind, x.info, x.type, f, o, model) }; } catch (e: any) { return { error: e.message }; } }), [media.map((x) => x.id).join(), target.p, target.f, JSON.stringify(o), model]);
  const { plan, error } = all[Math.min(at, all.length - 1)] ?? {}, blocked = all.some((x) => x.error), video = media.some((x) => x.kind === "video"), image = media.some((x) => x.kind === "image");
  const up = (p: Partial<Options>) => set({ ...o, ...p });
  const key = plan ? JSON.stringify([m.id, plan.width, plan.height, plan.fps, plan.crf, plan.maxrate, plan.mode, plan.codec, plan.denoise, plan.sharpen, plan.color, plan.pad, plan.crop, plan.speed, plan.bars, plan.audio]) : "";
  useEffect(() => {
    if (!plan) return setEst(null);
    if (plan.mode === "copy") return setEst(m.info.size);
    if (plan.kind === "image" || plan.ai) return setEst(null);
    let live = true;
    setEst("wait");
    const t = setTimeout(() => exclusive(async () => { if (live) { const n = await estimate(m, plan).catch(() => null); live && setEst(n); } }), 700);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  if (!m) return <div><Header title="Recommendation" back={back} /><p>Choose a file first.</p></div>;
  const tips = m.suggestions.filter((s) => !o[s.key]);
  return (
    <div className="lg:grid lg:grid-cols-2 lg:gap-10">
      <section>
        <Header title={name} back={back} />
        {media.length > 1 && <div className="flex gap-2 overflow-x-auto pb-3">{media.map((x, i) => <button key={x.id} aria-label={x.name} aria-pressed={i === at} onClick={() => setAt(i)} className={"rounded-lg p-0.5 flex-none " + (i === at ? "bg-sun" : "")}><Thumb m={x} /></button>)}</div>}
        {error && <div className="bg-panel rounded-xl p-4 flex gap-3 text-bad"><LuCircleAlert className="flex-none mt-0.5" size={20} />{error}</div>}
        {plan && <div className="bg-panel rounded-xl p-4">
          <p className="text-mute mb-3">Your {m.kind === "video" ? "video" : "photo"} is {m.info.width} × {m.info.height}{m.kind === "video" ? `, ${m.info.fps} FPS, ${CODEC[m.info.codec] || m.info.codec}` : `, ${m.type.toUpperCase()}`}, {fmtSize(m.info.size)}.</p>
          <dl className="space-y-1.5">{planRows(plan).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-mute">{k}</dt><dd className="font-medium text-right">{v}</dd></div>)}
            {(est !== null) && <div className="flex justify-between gap-4 pt-2 border-t border-line"><dt className="text-mute">Estimated size</dt><dd className="font-medium">{est === "wait" ? "Measuring…" : plan.mode === "copy" ? fmtSize(est) : `About ${fmtSize(est)}`}</dd></div>}</dl>
          {plan.mode === "encode" && <p className="text-[13px] text-mute mt-3">Re-encoding because {plan.why.length > 1 ? plan.why.slice(0, -1).join(", ") + " and " + plan.why[plan.why.length - 1] : plan.why[0]}.</p>}
        </div>}
        {plan?.warnings.map((w) => <div key={w} className="flex gap-3 mt-3 text-[14px]"><LuTriangleAlert size={18} className="flex-none mt-0.5 text-ember" /><span>{w}</span></div>)}
        {plan && <><h2 className="text-[20px] mt-7 mb-2">What will happen</h2><ol className="divide-y divide-line">{plan.steps.map((s) => <li key={s.name} className="py-2.5"><div className="flex items-center justify-between gap-3"><span className="font-medium">{s.name}</span><Tag k={s.kind} /></div><div className="text-[13px] text-mute">{s.detail}</div></li>)}</ol></>}
      </section>
      <section>
        {tips.length > 0 && <div className="mt-7 border border-line rounded-xl p-4"><h2 className="text-[18px] mb-2">Worth turning on</h2>{tips.map((t) => <div key={t.key} className="flex items-center gap-3 py-1.5"><span className="flex-1 text-[14px]"><b className="font-medium">{ENH.find((e) => e.key === t.key)!.label}.</b> <span className="text-mute">{t.why}</span></span><button className="btn btn-quiet min-h-11" onClick={() => up({ [t.key]: true })}>Turn on</button></div>)}</div>}
        <h2 className="text-[20px] mt-7 mb-1">Enhancements</h2>
        <div className="divide-y divide-line">
          {ENH.filter((e) => video || !e.video).map((e) => <Switch key={e.key} on={o[e.key]} set={(v) => up({ [e.key]: v })} label={e.label} note={e.note} />)}
          <Switch on={o.ai_enhance} set={(v) => up({ ai_enhance: v })} disabled={!model && !o.ai_enhance} label="AI restoration" tag={<Tag k="ai" />} note={model ? "A model redraws the picture. Added detail is generated, not recovered." : "Needs a model file. Add one in Settings."} />
          <div className="py-3"><Choice label="Enlarge small files" value={o.upscale} set={(upscale) => up({ upscale })} options={[["off", "Don't enlarge"], ["standard", "Standard, no new detail"], ...(model || o.upscale === "ai" ? [["ai", "AI upscaling"] as [string, string]] : [])]} /></div>
        </div>
        <h2 className="text-[20px] mt-7 mb-1">Settings</h2>
        <Switch on={o.auto} set={(auto) => up({ auto })} label="Automatic" note="Picks size, frame rate, codec and bitrate for you." />
        {!o.auto && <div className="grid grid-cols-2 gap-3 mt-2">
          <Choice label="Resolution" value={o.resolution} set={(resolution) => up({ resolution })} options={[["auto", "Automatic"], ["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]} />
          <Choice label="Shape" value={o.fit} set={(fit) => up({ fit })} options={[["auto", "Automatic"], ["keep", "Keep original"], ["blur", "Fit, blurred edges"], ["black", "Fit, black edges"], ["crop", "Crop to fill"]]} />
          {video && <><Choice label="Frame rate" value={o.fps} set={(fps) => up({ fps })} options={[["auto", "Automatic"], ...["24", "25", "30", "50", "60"].map((x): [string, string] => [x, `${x} FPS`])]} />
            <Choice label="Video codec" value={o.codec} set={(codec) => up({ codec })} options={[["auto", "Automatic"], ["h264", "H.264"], ["hevc", "H.265"]]} />
            <Choice label="Encoding quality" value={String(o.crf ?? "auto")} set={(v) => up({ crf: v === "auto" ? null : +v })} options={[["auto", "Automatic"], ["14", "Maximum, CRF 14"], ["17", "Very high, CRF 17"], ["20", "High, CRF 20"], ["23", "Medium, CRF 23"], ["27", "Small file, CRF 27"]]} />
            <Choice label="Speed" value={o.speed} set={(speed) => up({ speed })} options={[["fast", "Fast"], ["balanced", "Balanced"], ["quality", "Best compression"]]} />
            <Choice label="HDR" value={o.hdr} set={(hdr) => up({ hdr })} options={[["auto", "Automatic"], ["keep", "Keep HDR"], ["sdr", "Convert to SDR"]]} /></>}
          {image && <><Choice label="Photo type" value={o.image_format} set={(image_format) => up({ image_format })} options={[["auto", "Automatic"], ["jpg", "JPG"], ["png", "PNG"], ["webp", "WEBP"]]} />
            <Choice label="Photo quality" value={String(o.image_quality ?? "auto")} set={(v) => up({ image_quality: v === "auto" ? null : +v })} options={[["auto", "Automatic"], ...["100", "95", "90", "80", "70"].map((x): [string, string] => [x, x])]} /></>}
        </div>}
        {!o.auto && <div className="divide-y divide-line mt-2">{video && <Switch on={o.hardware} set={(hardware) => up({ hardware })} label="Use the phone's hardware encoder" note="Much faster. Quality is a little lower at the same size." />}<Switch on={o.always_encode} set={(always_encode) => up({ always_encode })} label="Always re-encode" note="Even when the file already fits. Loses a little quality." /></div>}
        <button className="btn btn-main w-full mt-7" disabled={blocked} onClick={start}>{media.length > 1 ? `Optimize ${media.length} files` : "Optimize"}</button>
        {blocked && !error && <p className="text-bad text-[13px] mt-2">One of the other files has a problem. Tap its picture above.</p>}
      </section>
    </div>
  );
}

function Queue({ jobs, back, open, again }: { jobs: Job[]; back: () => void; open: (id: string) => void; again: (j: Job) => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n: number) => n + 1), 1000); return () => clearInterval(t); }, []);
  const left = (j: Job) => { const e = (Date.now() - j.started) / 1000; return j.progress > 0.03 && e > 3 ? `About ${time((e / j.progress) * (1 - j.progress))} left` : "Working out the time left"; };
  const done = jobs.filter((j) => j.status === "done"), busy = jobs.some((j) => j.status === "running" || j.status === "queued"), unsaved = done.filter((j) => !j.saved && !j.purged);
  return (
    <div>
      <Header title={busy ? "Optimizing" : jobs.every((j) => j.status === "done") ? "Finished" : "Results"} back={back} />
      <div className="space-y-3">{jobs.map((j) => (
        <article key={j.id} className="bg-panel rounded-xl p-4">
          <div className="flex gap-3 items-center"><Thumb m={j.media} /><div className="flex-1 min-w-0"><h2 className="text-[17px] truncate">{j.media.name}</h2><p className="text-[13px] text-mute">{j.target}</p></div>
            {(j.status === "running" || j.status === "queued") && <button className="btn btn-quiet" onClick={() => cancelJob(j.id)}>Cancel</button>}
            {j.status === "done" && <button className="btn btn-main" onClick={() => open(j.id)}>View</button>}
            {(j.status === "failed" || j.status === "cancelled") && <button className="btn btn-quiet" onClick={() => again(j)}>Try again</button>}</div>
          {j.status === "running" && <div className="mt-4"><Progress value={j.progress} /><div className="flex justify-between gap-3 mt-2 text-[13px]"><span>{j.stage}</span><span className="num text-[15px]">{Math.round(j.progress * 100)}%</span></div><p className="text-[13px] text-mute">{left(j)}</p></div>}
          {j.status === "queued" && <p className="text-[13px] text-mute mt-2">Waiting for its turn</p>}
          {j.status === "failed" && <p className="text-bad mt-3">{j.error}</p>}
          {j.status === "cancelled" && <p className="text-mute mt-3">Cancelled. The original wasn't changed.</p>}
          {j.status === "done" && j.result && <p className="mt-3 text-[14px]"><span className={"font-medium " + (j.result.size < j.media.info.size ? "text-good" : "")}>{change(j)}</span> <span className="text-mute">({fmtSize(j.media.info.size)} to {fmtSize(j.result.size)})</span></p>}
        </article>
      ))}</div>
      {!busy && unsaved.length > 1 && <button className="btn btn-main w-full mt-5" onClick={async () => { try { for (const j of unsaved) await saveJob(j.id); toast(`Saved ${unsaved.length} files to your gallery`); } catch (e: any) { toast(e.message); } }}><LuDownload size={20} />Save all to gallery</button>}
      {busy && <p className="text-mute text-[13px] mt-4">You can leave the app. Progress continues in the notification.</p>}
    </div>
  );
}

function ResultScreen({ job: j, back, again }: { job?: Job; back: () => void; again: (j: Job) => void }) {
  const [t, setT] = useState(0.35), [shots, setShots] = useState<[string, string] | null>(null), [busy, setBusy] = useState(false);
  const r = j?.result, video = j?.media.kind === "video";
  useEffect(() => {
    if (!j || !r || j.purged) return;
    if (!video) {
      const b = `${j.id}-pv.jpg`; let live = true;
      native.decode(j.media.file, b, true, 2048).then(() => live && setShots([fileUrl(b), fileUrl(r.file)])).catch(() => live && setShots([fileUrl(j.media.thumb), fileUrl(r.file)]));
      return () => { live = false; };
    }
    let live = true;
    const h = setTimeout(() => exclusive(async () => {
      if (!live) return;
      const n = Math.round(t * 1000), a = `${j.id}-pa${n}.jpg`, b = `${j.id}-pb${n}.jpg`, at = j.media.info.duration * t, out = { ...j.media.info, hdr: j.plan.keepHdr ? j.media.info.hdr : null, index: 0, duration: j.media.info.duration };
      await frame(j.media.file, j.media.type, j.media.info, at, a, 1080); await frame(r.file, j.plan.container, out, at, b, 1080);
      live && setShots([fileUrl(a), fileUrl(b)]);
    }).catch(() => live && toast("The preview couldn't be made.")), 250);
    return () => { live = false; clearTimeout(h); };
  }, [j?.id, t]);
  if (!j || !r) return <div><Header title="Result" back={back} /><p>This result no longer exists.</p></div>;
  const i = j.media.info, act = (f: () => Promise<any>, ok?: string) => async () => { setBusy(true); try { const x = await f(); ok && toast(ok.replace("%", x)); } catch (e: any) { toast(e.message); } setBusy(false); };
  const rows: [string, string, string][] = [["Size", fmtSize(i.size), fmtSize(r.size)], ["Resolution", `${i.width} × ${i.height}`, `${r.width} × ${r.height}`],
    ...(video ? [["Bitrate", `${(i.video_bitrate / 1e6).toFixed(1)} Mbps`, `${(r.bitrate / 1e6).toFixed(1)} Mbps`], ["Frame rate", `${i.fps}`, `${+r.fps.toFixed(2)}`], ["Codec", CODEC[i.codec] || i.codec, CODEC[r.codec] || r.codec]] as [string, string, string][] : [["Type", j.media.type.toUpperCase(), j.plan.container.toUpperCase()]] as [string, string, string][])];
  const peak = Math.max(1, ...r.heatIn, ...r.heatOut), bad = r.checks.filter((c) => !c.ok);
  return (
    <div className="lg:grid lg:grid-cols-2 lg:gap-10">
      <section>
        <Header title={change(j)} back={back} />
        <p className="text-mute -mt-3 mb-4">{j.target}</p>
        {j.purged ? <p className="bg-panel rounded-xl p-4">The working copy was cleaned up. {j.saved ? "Your saved copy is still in the gallery." : "Choose the original again to make a new one."}</p> : <>
          {shots ? <Compare before={shots[0]} after={shots[1]} ratio={r.width / r.height} /> : <div className="bg-panel rounded-xl h-64 grid place-items-center text-mute">Preparing preview…</div>}
          {video && <div className="flex items-center gap-3"><input type="range" min={0.01} max={0.97} step={0.01} value={t} aria-label="Moment to compare" onChange={(e: any) => setT(+e.target.value)} /><span className="text-[13px] text-mute w-12 text-right">{(t * i.duration).toFixed(1)} s</span></div>}
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <button className="btn btn-main col-span-2" disabled={busy} onClick={act(() => saveJob(j.id), "Saved to %")}>{j.saved ? <LuCheck size={20} /> : <LuDownload size={20} />}{j.saved ? "Save again" : "Save to gallery"}</button>
            <button className="btn btn-quiet" disabled={busy} onClick={act(() => native.share(r.file, outName(j), r.mime))}><LuShare2 size={19} />Share</button>
            <button className="btn btn-quiet" onClick={act(() => native.view(r.file, r.mime))}><LuPlay size={19} />{video ? "Play" : "Open"}</button>
            <button className="btn btn-quiet" onClick={() => again(j)}><LuRefreshCw size={18} />Reprocess</button>
            <button className="btn btn-quiet" onClick={() => { removeJob(j.id); back(); }}><LuTrash2 size={18} />Delete</button>
          </div></>}
      </section>
      <section>
        <table className="w-full mt-7"><thead><tr className="text-mute text-[13px] text-left"><th className="font-normal pb-1"><span className="sr-only">Property</span></th><th className="font-normal pb-1">Original</th><th className="font-normal pb-1">Optimized</th></tr></thead><tbody>{rows.map(([k, a, b]) => <tr key={k} className="border-t border-line"><td className="py-2 text-mute pr-2">{k}</td><td className="py-2 pr-2">{a}</td><td className="py-2 font-medium">{b}</td></tr>)}<tr className="border-t border-line"><td className="py-2 text-mute">Quality</td><td className="py-2" colSpan={2}>{r.quality}</td></tr></tbody></table>
        {r.heatIn.length > 0 && r.heatOut.length > 0 && <div className="mt-7"><h2 className="text-[20px] mb-1">Where the bitrate goes</h2><p className="text-[13px] text-mute mb-3">Brighter moments use more data, up to {(peak / 1000).toFixed(1)} Mbps.</p><p className="text-[13px] mb-1">Original</p><HeatStrip data={r.heatIn} max={peak} /><p className="text-[13px] mt-3 mb-1">Optimized</p><HeatStrip data={r.heatOut} max={peak} /></div>}
        {r.similarity != null && <p className="mt-6"><b className="font-medium">{(r.similarity * 100).toFixed(1)}% similar</b> <span className="text-mute">to the resized original, measured with SSIM over the first 5 seconds. Above 95% is hard to tell apart.</span></p>}
        {r.notes.map((n) => <p key={n} className="mt-3 flex gap-2"><LuTriangleAlert size={18} className="flex-none mt-0.5 text-ember" />{n}</p>)}
        <h2 className="text-[20px] mt-7 mb-2">{bad.length ? `${bad.length} ${bad.length === 1 ? "limit isn't" : "limits aren't"} met` : "Meets every listed limit"}</h2>
        <ul className="divide-y divide-line">{r.checks.map((c) => <li key={c.label} className="py-2.5 flex gap-3">{c.ok ? <LuCheck className="text-good flex-none mt-0.5" size={18} /> : <LuCircleAlert className="text-bad flex-none mt-0.5" size={18} />}<span className="flex-1">{c.label}<span className="block text-[13px] text-mute">{c.limit}</span></span><span className="text-right">{c.value}</span></li>)}</ul>
        <p className="text-[13px] text-mute mt-4">{fmtSize(r.size)} in {time(r.seconds)}. The platform will still compress it after upload.</p>
      </section>
    </div>
  );
}

const BASIS = { official: "Official documentation", third_party: "Third-party source", practical: "Practical choice", custom: "Your own values" };
function Profiles({ open }: { open: (p: string, f: string) => void }) {
  const d = profiles.all(), stale = Object.values(d.platforms).flatMap((p) => Object.values(p.formats)).filter(profiles.isStale).length;
  return (
    <div>
      <Header title="Platform specifications" />
      <p className="text-mute mb-5">Platforms change their limits without notice. Edit any value here when that happens. Version {d.version}.</p>
      {stale > 0 && <p className="flex gap-2 mb-5"><LuTriangleAlert className="text-ember flex-none mt-0.5" size={18} />{stale} formats were last checked over 120 days ago.</p>}
      <div className="grid gap-7 md:grid-cols-2">{Object.entries(d.platforms).map(([pk, p]) => <section key={pk}><h2 className="text-[19px] flex items-center gap-2.5 mb-1"><Logo id={pk} size={20} />{p.name}</h2>
        <ul className="divide-y divide-line">{Object.entries(p.formats).map(([fk, f]) => <li key={fk}><button className="w-full text-left py-3 flex justify-between gap-3" onClick={() => open(pk, fk)}><span>{f.label}<span className="block text-[13px] text-mute">{BASIS[f.basis]}</span></span><span className="text-[13px] text-mute text-right">{profiles.isEdited(pk, fk) ? <span className="text-sun">Edited</span> : profiles.isStale(f) ? "Check again" : ""}</span></button></li>)}</ul></section>)}</div>
    </div>
  );
}
const FIELDS: { video: [string, string][]; image: [string, string][] } = {
  video: [["width", "Recommended width"], ["height", "Recommended height"], ["max_width", "Maximum width"], ["max_height", "Maximum height"], ["aspect_min", "Narrowest shape"], ["aspect_max", "Widest shape"], ["fps_min", "Minimum FPS"], ["fps_max", "Maximum FPS"], ["fps_recommended", "Recommended FPS"], ["max_bitrate_kbps", "Maximum bitrate, kbps"], ["audio_bitrate_kbps", "Audio bitrate, kbps"], ["max_size_mb", "Maximum size, MB"], ["min_duration_s", "Minimum length, s"], ["max_duration_s", "Maximum length, s (0 = none)"], ["keyframe_seconds", "Keyframe every, s"], ["crf", "Quality, CRF"], ["loudness_lufs", "Loudness, LUFS"]],
  image: [["width", "Recommended width"], ["height", "Recommended height"], ["max_width", "Maximum width"], ["max_height", "Maximum height"], ["aspect_min", "Narrowest shape"], ["aspect_max", "Widest shape"], ["quality", "Quality"], ["max_size_mb", "Maximum size, MB"]],
};
function ProfileEditor({ p, f, back }: { p: string; f: string; back: () => void }) {
  const [s, set] = useState<any>(() => structuredClone(profiles.spec(p, f))), name = profiles.all().platforms[p].name;
  const num = (kind: "video" | "image", k: string, v: any) => set({ ...s, [kind]: { ...s[kind], [k]: v } });
  const list = (kind: "video" | "image", k: string, all: string[]) => <div className="col-span-2"><span className="text-mute text-[13px] block mb-1.5">{k === "codecs" ? "Accepted codecs" : k === "containers" ? "Accepted containers" : "Accepted file types"}</span><div className="flex flex-wrap gap-2">{all.map((c) => { const on = s[kind][k].includes(c); return <button key={c} aria-pressed={on} className={"btn min-h-11 " + (on ? "btn-main" : "btn-quiet")} onClick={() => num(kind, k, on ? s[kind][k].filter((x: string) => x !== c) : [...s[kind][k], c])}>{CODEC[c] || c.toUpperCase()}</button>; })}</div></div>;
  const submit = () => {
    const fix = (o: any): any => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && v !== "" && !isNaN(+v) ? +v : v && typeof v === "object" && !Array.isArray(v) ? fix(v) : v]));
    try { profiles.saveEdit(p, f, { ...s, video: fix(s.video), image: fix(s.image), basis: "custom", verified_on: new Date().toISOString().slice(0, 10) }); toast("Changes saved"); back(); } catch (e: any) { toast(e.message); }
  };
  return (
    <div>
      <Header title={`${name} ${s.label}`} back={back} />
      <p className="mb-2">{s.notes}</p><p className="text-[13px] text-mute mb-3">{BASIS[s.basis as keyof typeof BASIS]}, checked {s.verified_on}.</p>
      {s.sources.map((u: string) => <button key={u} className="block text-sun text-[14px] underline break-all text-left min-h-11" onClick={() => native.openLink(u)}>{new URL(u).hostname}</button>)}
      {(["video", "image"] as const).map((kind) => s[kind] && <section key={kind} className="mt-6"><h2 className="text-[20px] mb-3">{kind === "video" ? "Video" : "Photo"}</h2><div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {FIELDS[kind].map(([k, l]) => <label key={k}><span className="text-mute text-[13px] block mb-1">{l}</span><input type="number" inputMode="decimal" step="any" value={s[kind][k]} onChange={(e: any) => num(kind, k, e.target.value)} /></label>)}
        {kind === "video" && Object.keys(s.video.bitrate_kbps).sort((a, b) => +a - +b).map((t) => <label key={t}><span className="text-mute text-[13px] block mb-1">{t}p bitrate, kbps</span><input type="number" inputMode="numeric" value={s.video.bitrate_kbps[t]} onChange={(e: any) => num("video", "bitrate_kbps", { ...s.video.bitrate_kbps, [t]: e.target.value })} /></label>)}
        {kind === "video" ? <>{list("video", "codecs", ["h264", "hevc", "vp9", "av1"])}{list("video", "containers", ["mp4", "mov", "webm"])}</> : list("image", "formats", ["jpg", "png", "webp"])}</div>
        {kind === "video" && <Switch on={s.video.hdr} set={(v) => num("video", "hdr", v)} label="Accepts HDR" />}</section>)}
      <button className="btn btn-main w-full mt-7" onClick={submit}>Save changes</button>
      {profiles.isEdited(p, f) && <button className="btn btn-quiet w-full mt-2.5" onClick={() => { profiles.resetEdit(p, f); toast("Original values restored"); back(); }}>Restore original values</button>}
    </div>
  );
}

function SettingsScreen({ info, setModel, keep }: { info: { version: string; ffmpeg: string | null; model: ModelInfo } | null; setModel: (m: ModelInfo) => void; keep: string[] }) {
  const [s, setS] = useState<Settings>(settings()), [busy, setBusy] = useState("");
  const up = (p: Partial<Settings>) => { const n = { ...settings(), ...s, ...p }; setS(n); save("settings", n); };
  const act = (label: string, f: () => Promise<any>) => async () => { setBusy(label); try { await f(); } catch (e: any) { toast(e.message); } setBusy(""); };
  return (
    <div className="max-w-xl">
      <Header title="Settings" />
      <section><h2 className="text-[20px] mb-2">AI model</h2>
        {info?.model ? <div className="flex items-center gap-3"><span className="flex-1 min-w-0 break-words">{info.model.name}<span className="block text-[13px] text-mute">{fmtSize(info.model.size)}, runs on this phone</span></span><button className="btn btn-quiet" onClick={act("remove", async () => { await native.removeModel(); setModel(null); toast("Model removed"); })}>Remove</button></div>
          : <><p className="text-mute mb-3">AI restoration and upscaling need a super-resolution model in ONNX format. Real-ESRGAN General x4v3 is 4.6 MB. Downloading contacts huggingface.co. Your media is never sent.</p>
            <div className="flex flex-wrap gap-2.5"><button className="btn btn-main" disabled={!!busy} onClick={act("download", async () => { setModel(await native.downloadModel()); toast("Model added"); })}>{busy === "download" ? "Downloading…" : "Download model"}</button><button className="btn btn-quiet" disabled={!!busy} onClick={act("import", async () => { const m = await native.importModel(); if (m) { setModel(m); toast("Model added"); } })}>Use a file</button></div></>}
      </section>
      <section className="mt-9"><h2 className="text-[20px] mb-1">Files</h2>
        <Switch on={s.autosave} set={(autosave) => up({ autosave })} label="Save to gallery automatically" note="Each finished file goes to the SocialBoost album." />
        <div className="py-3"><Choice label="Delete the app's working copies after" value={String(s.retention)} set={(v) => up({ retention: +v })} options={[["1", "1 hour"], ["24", "1 day"], ["72", "3 days"], ["168", "7 days"], ["0", "Never"]]} /><p className="text-[13px] text-mute mt-1.5">Your originals and saved files in the gallery are never deleted.</p></div>
        <button className="btn btn-quiet" disabled={!!busy} onClick={act("clean", async () => { const n = await sweep(true, keep); toast(n ? `Freed ${fmtSize(n)}` : "Nothing to delete"); })}>Delete working copies now</button>
      </section>
      <section className="mt-9"><h2 className="text-[20px] mb-1">Platform updates</h2><p className="text-mute mb-3">No platform publishes one feed of its limits. You can host your own profile file, for example on GitHub, and the app will check it before using it.</p>
        <label className="block"><span className="text-mute text-[13px] block mb-1">Profile file address</span><input type="url" placeholder="https://" value={s.feedUrl} onChange={(e: any) => up({ feedUrl: e.target.value.trim() })} /></label>
        <Switch on={s.feedAuto} set={(feedAuto) => up({ feedAuto })} label="Check once a day" disabled={!s.feedUrl} />
        <button className="btn btn-quiet" disabled={!s.feedUrl || !!busy} onClick={act("feed", async () => { toast(await profiles.updateFromFeed(s.feedUrl)); up({ feedLast: Date.now() }); })}>{busy === "feed" ? "Checking…" : "Update now"}</button>
      </section>
      <p className="text-[13px] text-mute mt-10">SocialBoost AI {info?.version}. {info?.ffmpeg ? `FFmpeg ${info.ffmpeg}.` : "FFmpeg isn't available on this phone."} Licensed under GPL-3.0.</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
