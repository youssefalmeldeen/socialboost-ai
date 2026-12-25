/** Carries out a plan with FFmpeg. The commands here are the same ones the automated tests run. */
import { TONEMAP, frame, input, probe, run } from "./analysis";
import { native, on } from "./native";
import { CODEC, checks, fmtSize } from "./planner";
import type { FormatSpec, Info, Media, Plan, Result } from "./types";

export class Cancelled extends Error {}
export type Hooks = { stage: (name: string, progress: number) => void; cancelled: () => boolean };
const PRESET = { fast: "veryfast", balanced: "fast", quality: "medium" };
const rate = (f: number) => { const n = Math.round(f); return Math.abs(f - (n * 1000) / 1001) < 0.004 && Math.abs(f - n) > 0.004 ? `${n * 1000}/1001` : String(+f.toFixed(3)); };
const matrix = (i: Info) => i.space === "bt709" ? "bt709" : i.space.startsWith("bt2020") ? "bt2020" : ["smpte170m", "bt470bg"].includes(i.space) ? "smpte170m" : i.height >= 720 || i.width >= 1280 ? "bt709" : "smpte170m";

/** Filters that work at the original size: deinterlace, stabilize, crop bars, HDR conversion. */
function early(p: Plan, i: Info, stab: string | null): string[] {
  const f: string[] = [];
  if (i.interlaced) f.push("bwdif=mode=send_frame");
  if (stab) f.push(`vidstabtransform=input={w}/${stab}:smoothing=15:optzoom=1:interpol=bicubic`);
  if (p.bars) f.push(`crop=${p.bars.w}:${p.bars.h}:${p.bars.x}:${p.bars.y}`);
  if (p.tonemap) f.push(TONEMAP);
  return f;
}
function cropShape(p: Plan, i: Info): string[] {
  if (!p.crop) return [];
  const w = Math.min(p.crop.w, p.srcW), h = Math.min(p.crop.h, p.srcH), at = (span: number, size: number, c: number) => Math.max(0, Math.min(span - size, Math.round(span * c - size / 2)));
  return [`crop=${Math.round(w / i.sar)}:${h}:${Math.round(at(p.srcW, w, i.focus[0]) / i.sar)}:${at(p.srcH, h, i.focus[1])}`];
}
const levels = (i: Info) => { const [r, g, b] = i.levels; return `colorlevels=rimin=${r[0]}:gimin=${g[0]}:bimin=${b[0]}:rimax=${r[1]}:gimax=${g[1]}:bimax=${b[1]}`; };

/** Complete video filter graph from [in label] to [v]. fromRgb is set when the input is AI-made RGB frames. */
export function videoGraph(p: Plan, i: Info, src: string, stab: string | null, fromRgb = false): string {
  const f = fromRgb ? [] : [...early(p, i, stab), ...cropShape(p, i)];
  if (p.denoise) f.push("hqdn3d=2:1.5:4:3");
  const size = `${p.innerW}:${p.innerH}:flags=lanczos+accurate_rnd+full_chroma_int`;
  if (p.keepHdr) f.push(`scale=${size}`, "format=yuv420p10le");
  else {
    const from = fromRgb ? "" : `:in_color_matrix=${p.tonemap ? "bt709" : matrix(i)}:in_range=${!p.tonemap && i.range === "pc" ? "pc" : "tv"}`;
    f.push(`scale=${size}${from}:out_color_matrix=bt709:out_range=tv`, "format=yuv420p");
    if (p.color && i.levels.length) f.push("scale=in_color_matrix=bt709:in_range=tv", "format=gbrp", levels(i), "scale=out_color_matrix=bt709:out_range=tv", "format=yuv420p");
  }
  if (p.sharpen) f.push("cas=0.35");
  const end = [`fps=${rate(p.fps)}`, "setsar=1", ...(p.keepHdr ? [] : ["setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709"])].join(",");
  if (p.pad === "black") return `[${src}]${f.join(",")},pad=${p.width}:${p.height}:(ow-iw)/2:(oh-ih)/2,${end}[v]`;
  if (p.pad === "blur") {
    const w = Math.max(16, Math.round(p.width / 16) * 2), h = Math.max(16, Math.round(p.height / 16) * 2); // blur at 1/8 size: same look, far faster
    return `[${src}]${f.join(",")},split[a][b];[b]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=6:2,scale=${p.width}:${p.height}:flags=bicubic,setsar=1[bg];[a]setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,${end}[v]`;
  }
  return `[${src}]${f.join(",")},${end}[v]`;
}

export function videoCodec(p: Plan, i: Info, hardware: boolean, preset = PRESET[p.speed]): string[] {
  const gop = String(Math.max(1, Math.round(p.fps * p.gop))), cap = [`-maxrate`, `${p.maxrate}k`, `-bufsize`, `${p.maxrate * 2}k`];
  const tags = p.keepHdr ? ["-color_primaries", "bt2020", "-color_trc", i.transfer, "-colorspace", "bt2020nc", "-color_range", "tv"] : ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"];
  if (hardware) return ["-c:v", p.codec === "hevc" ? "hevc_mediacodec" : "h264_mediacodec", "-b:v", `${p.maxrate}k`, "-g", gop, "-pix_fmt", "yuv420p", ...(p.codec === "hevc" ? ["-tag:v", "hvc1"] : []), ...tags];
  if (p.codec === "hevc") {
    const x = [`keyint=${gop}`, "open-gop=0", "log-level=error", ...(p.keepHdr ? ["repeat-headers=1", "colorprim=bt2020", `transfer=${i.transfer}`, "colormatrix=bt2020nc", ...(i.transfer === "smpte2084" ? ["hdr10-opt=1"] : [])] : [])];
    return ["-c:v", "libx265", "-preset", preset, "-crf", String(p.crf), ...cap, "-x265-params", x.join(":"), "-pix_fmt", p.keepHdr ? "yuv420p10le" : "yuv420p", "-tag:v", "hvc1", ...tags];
  }
  return ["-c:v", "libx264", "-preset", preset, "-profile:v", "high", "-crf", String(p.crf), ...cap, "-g", gop, "-keyint_min", String(Math.max(1, Math.round(p.fps))), "-bf", "2", "-flags", "+cgop", "-pix_fmt", "yuv420p", ...tags];
}

const cleanup = "highpass=f=70,afftdn=nr=10:nf=-45,acompressor=threshold=0.1:ratio=2:attack=15:release=200";
const CLEAN = ["-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn", "-movflags", "+faststart", "-strict", "-2"];

async function loudnessFilter(m: Media, p: Plan, tag: string): Promise<string | null> {
  const out = `${m.id}-loud.txt`, a = m.info.audio!;
  await run(["-v", "error", ...input(m.file, m.type), "-map", `0:${a.index}`, "-af", `${p.audio!.enhance ? cleanup + "," : ""}ebur128=metadata=1:peak=true,ametadata=mode=print:key=lavfi.r128.I:file={w}/${out}`, "-f", "null", "-"], tag, m.info.duration);
  const all = [...(await native.read(out)).matchAll(/lavfi\.r128\.I=(-?[\d.]+)/g)];
  await native.remove([out]);
  const lufs = all.length ? +all[all.length - 1][1] : NaN;
  if (!isFinite(lufs) || lufs < -60) return null; // silence
  const gain = Math.max(-24, Math.min(20, p.audio!.loudness! - lufs));
  return `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:level=false:attack=3:release=60`; // 0.84 is about -1.5 dB, so nothing clips
}
async function audioArgs(m: Media, p: Plan, tag: string, notes: string[]): Promise<string[]> {
  const a = p.audio;
  if (!a) return ["-an"];
  if (a.copy) return ["-c:a", "copy"];
  const af: string[] = [];
  if (a.enhance) af.push(cleanup);
  if (a.loudness != null) { const l = await loudnessFilter(m, p, tag); l ? af.push(l) : notes.push("The sound is almost silent, so its loudness wasn't changed."); }
  af.push(`aresample=${a.rate}:async=1:first_pts=0`);
  return ["-af", af.join(","), "-c:a", "aac", "-b:a", `${a.kbps}k`, "-ar", String(a.rate), "-ac", String(a.channels)];
}

/** Similarity between the finished file and an equally resized original. Only meaningful when the picture wasn't altered on purpose. */
async function similarity(m: Media, p: Plan, out: string): Promise<number | null> {
  if (p.mode === "copy" || p.pad || p.crop || p.denoise || p.sharpen || p.color || p.stabilize || p.ai || p.tonemap || p.keepHdr) return null;
  const file = `${m.id}-ssim.txt`, i = m.info;
  const f = [...early(p, i, null), `scale=${p.innerW}:${p.innerH}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=${matrix(i)}:in_range=${i.range === "pc" ? "pc" : "tv"}:out_color_matrix=bt709:out_range=tv`, "format=yuv420p", `fps=${rate(p.fps)}`, "settb=1/1000", "setpts=N*40"].join(",");
  try {
    await run(["-v", "error", "-t", "5", "-protocol_whitelist", "file,pipe", "-i", `{w}/${out}`, "-t", "5", ...input(m.file, m.type), "-filter_complex", `[1:${i.index}]${f}[r];[0:v]format=yuv420p,settb=1/1000,setpts=N*40[o];[o][r]ssim=stats_file={w}/${file}:shortest=1`, "-an", "-f", "null", "-"]);
    const v = [...(await native.read(file)).matchAll(/All:([\d.]+)/g)].map((x) => +x[1]);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  } catch { return null; } finally { await native.remove([file]); }
}

/** Bitrate over time in 48 slices, from real packet sizes. */
export async function heat(file: string, type: string, i: Info): Promise<number[]> {
  if (i.duration > 900) return [];
  try {
    const t = await native.ffprobe(["-v", "error", ...input(file, type), "-select_streams", String(i.index), "-show_entries", "packet=pts_time,size", "-of", "csv=p=0"]);
    const n = 48, b = new Array(n).fill(0);
    for (const l of t.split("\n")) { const [a, s] = l.split(","); const x = Math.floor((+a / i.duration) * n); if (s && x >= 0) b[Math.min(n - 1, x)] += +s; }
    return b.map((x) => Math.round((x * 8) / (i.duration / n) / 1000));
  } catch { return []; }
}

/** Predict the output size by encoding two short samples with the real settings. */
export async function estimate(m: Media, p: Plan): Promise<number | null> {
  if (p.mode === "copy") return m.info.size;
  if (p.ai || p.kind === "image") return null;
  const d = m.info.duration, len = Math.min(1.5, d / 2), out = `${m.id}-est.mp4`;
  const q: Plan = { ...p, stabilize: false };
  let bytes = 0;
  for (const at of d > 4 ? [0.25, 0.7] : [0.2]) {
    await run(["-v", "error", "-ss", (d * at).toFixed(2), "-t", len.toFixed(2), ...input(m.file, m.type), "-filter_complex", videoGraph(q, m.info, `0:${m.info.index}`, null), "-map", "[v]", "-an", ...videoCodec(q, m.info, false), `{w}/${out}`]);
    bytes += await native.size(out);
  }
  await native.remove([out]);
  const video = Math.min((bytes / (len * (d > 4 ? 2 : 1))) * 8, p.maxrate * 1000);
  return ((video + (p.audio?.kbps ?? 0) * 1000) * d) / 8;
}

export async function processJob(jobId: string, m: Media, p: Plan, f: FormatSpec, h: Hooks): Promise<Result> {
  const t0 = Date.now(), notes: string[] = [], junk: string[] = [], tag = jobId;
  const guard = () => { if (h.cancelled()) throw new Cancelled(); };
  let lo = 0, hi = 1, name = "";
  const stage = (n: string, a: number, b: number) => { guard(); name = n; lo = a; hi = b; h.stage(n, a); };
  const off = on("progress", (e) => { if (e.tag === tag) h.stage(name, lo + (hi - lo) * Math.min(1, e.value)); });
  const out = `${jobId}-out.${p.container}`;
  try {
    p.kind === "video" ? await video() : await image();
    guard();
    stage("Checking the result", 0.96, 1);
    const size = await native.size(out);
    const info = p.kind === "video" ? await probe(out, p.container, size) : { ...m.info, ...(await native.imageInfo(out)), size, bars: null };
    if (p.kind === "video" && p.mode === "copy") { info.width = m.info.width; info.height = m.info.height; } // a copy keeps the original's rotation note
    const same = p.kind === "video" ? await similarity(m, p, out) : null;
    const [heatIn, heatOut] = p.kind === "video" ? [await heat(m.file, m.type, m.info), await heat(out, p.container, info)] : [[], []];
    guard();
    return { file: out, size, width: info.width, height: info.height, checks: checks(f, p.kind, info, p.container), similarity: same, notes, seconds: (Date.now() - t0) / 1000, bitrate: info.video_bitrate, fps: info.fps, codec: info.codec,
      quality: p.mode === "copy" ? "Unchanged" : p.kind === "video" ? (p.hardware ? "Hardware encoder" : `${CODEC[p.codec]}, CRF ${p.crf}`) : p.container === "png" ? "Lossless" : `${p.container.toUpperCase()} quality ${finalQ}`,
      mime: p.kind === "video" ? (p.container === "mov" ? "video/quicktime" : "video/mp4") : p.container === "jpg" ? "image/jpeg" : `image/${p.container}`, heatIn, heatOut };
  } catch (e) {
    await native.remove([out]).catch(() => {});
    if (h.cancelled()) throw new Cancelled();
    throw e;
  } finally {
    off();
    if (junk.length) await native.remove(junk).catch(() => {});
  }

  async function video() {
    const i = m.info, src = input(m.file, m.type), d = i.duration;
    let start = 0;
    let af: string[] = [];
    if (p.audio?.loudness != null) { stage("Measuring loudness", 0, 0.08); start = 0.08; }
    af = await audioArgs(m, p, tag, notes);
    const maps = (v: string) => ["-map", v, ...(p.audio ? ["-map", `${v === "[v]" && p.ai ? 1 : 0}:${i.audio!.index}`] : [])];
    if (p.mode === "copy") {
      stage("Copying without quality loss", start, 0.96);
      await run(["-v", "error", ...src, ...maps(`0:${i.index}`), "-c:v", "copy", ...(i.codec === "hevc" ? ["-tag:v", "hvc1"] : []), ...af, ...CLEAN, `{w}/${out}`], tag, d);
      return;
    }
    let stab: string | null = null;
    if (p.stabilize) {
      stage("Measuring camera shake", start, start + 0.25);
      stab = `${jobId}-stab.trf`; junk.push(stab);
      await run(["-v", "error", ...src, "-map", `0:${i.index}`, "-vf", `${i.interlaced ? "bwdif=mode=send_frame," : ""}vidstabdetect=shakiness=6:accuracy=12:result={w}/${stab}`, "-f", "null", "-"], tag, d);
      start += 0.25;
    }
    let inputs = src, from = `0:${i.index}`, tail: string[] = [];
    if (p.ai) {
      stage("Reading frames", start, start + 0.03);
      const pre = [...early(p, i, stab), ...cropShape(p, i), `fps=${rate(p.fps)}`, ...(p.tonemap ? [] : [`scale=in_color_matrix=${matrix(i)}:in_range=${i.range === "pc" ? "pc" : "tv"}`]), "format=rgb24"].join(",");
      await run(["-v", "error", ...src, "-map", `0:${i.index}`, "-vf", pre, `{w}/${jobId}-a%05d.png`]);
      const list = (await native.list()).map((x) => x.file).filter((x) => x.startsWith(`${jobId}-a`)).sort();
      junk.push(...list, ...list.map((x) => x.replace("-a", "-b")));
      for (const [n, x] of list.entries()) {
        stage(`AI is redrawing frame ${n + 1} of ${list.length}`, start + 0.03 + (0.77 - start) * (n / list.length), start + 0.03 + (0.77 - start) * ((n + 1) / list.length));
        await native.ai(x, x.replace("-a", "-b"), p.innerW, p.innerH, tag);
        await native.remove([x]);
      }
      inputs = ["-framerate", rate(p.fps), "-i", `{w}/${jobId}-b%05d.png`, ...src]; from = "0:v"; tail = ["-shortest"]; start = 0.8;
    }
    const encode = (hw: boolean, q: Plan) => run(["-v", "error", ...inputs, "-filter_complex", videoGraph(q, i, from, stab, p.ai), ...maps("[v]"), ...videoCodec(q, i, hw), ...af, ...tail, ...CLEAN, `{w}/${out}`], tag, d);
    stage("Encoding video", start, 0.96);
    if (p.hardware) {
      try { await encode(true, p); } catch (e) { guard(); p.hardware = false; notes.push("The hardware encoder didn't work on this file, so the standard encoder was used."); stage("Encoding video", start, 0.96); await encode(false, p); }
    } else await encode(false, p);
    for (let n = 0, q = p; n < 3 && (await native.size(out)) > p.maxBytes; n++) { // hard guarantee on the platform's size limit
      q = { ...q, maxrate: Math.floor(q.maxrate * Math.min(0.9, (p.maxBytes / (await native.size(out))) * 0.95)), hardware: false };
      stage(`Encoding again to fit ${fmtSize(p.maxBytes)}`, start, 0.96);
      await encode(false, q);
    }
  }

  async function image() {
    if (p.mode === "copy") { stage("Removing private metadata", 0, 0.9); await native.strip(m.file, out, m.type); return; }
    const i = m.info, alpha = i.alpha && p.container !== "jpg" && !p.pad && !p.denoise && !p.sharpen && !p.color && !p.ai;
    let cur = `${jobId}-s0.png`; junk.push(cur);
    stage("Reading the photo", 0, 0.15);
    await native.decode(m.file, cur, !alpha);
    if (p.ai) {
      const cuts = [...(p.bars ? [`crop=${p.bars.w}:${p.bars.h}:${p.bars.x}:${p.bars.y}`] : []), ...cropShape(p, i)];
      if (cuts.length) { const n = `${jobId}-s1.png`; junk.push(n); await run(["-v", "error", "-i", `{w}/${cur}`, "-vf", cuts.join(","), "-update", "1", `{w}/${n}`]); cur = n; }
      const n = `${jobId}-s2.png`; junk.push(n);
      stage("AI is redrawing the photo", 0.15, 0.75);
      await native.ai(cur, n, p.innerW, p.innerH, tag);
      cur = n;
    }
    stage("Applying changes", p.ai ? 0.75 : 0.15, 0.8);
    const fl = [...(p.ai ? [] : [...(p.bars ? [`crop=${p.bars.w}:${p.bars.h}:${p.bars.x}:${p.bars.y}`] : []), ...cropShape(p, i)])];
    if (!p.ai && (p.innerW !== (p.crop?.w ?? p.srcW) || p.innerH !== (p.crop?.h ?? p.srcH))) fl.push(`scale=${p.innerW}:${p.innerH}:flags=lanczos+accurate_rnd`);
    if (p.denoise || p.color || p.sharpen) fl.push("format=gbrp");
    if (p.denoise) fl.push("nlmeans=s=3:p=5:r=11");
    if (p.color) fl.push(levels(i));
    if (p.sharpen) fl.push("cas=0.4");
    if (p.pad === "black") fl.push(`pad=${p.width}:${p.height}:(ow-iw)/2:(oh-ih)/2`);
    if (fl.length || p.pad) {
      const n = `${jobId}-s3.png`; junk.push(n);
      const base = (fl.length ? fl.join(",") : "null") + (alpha ? "" : ",format=rgb24");
      const graph = p.pad !== "blur" ? `[0:v]${base}[v]` : `[0:v]${base},split[a][b];[b]scale=${Math.max(16, p.width >> 3)}:${Math.max(16, p.height >> 3)}:force_original_aspect_ratio=increase,crop=${Math.max(16, p.width >> 3)}:${Math.max(16, p.height >> 3)},format=gbrp,boxblur=6:2,scale=${p.width}:${p.height}:flags=bicubic,format=rgb24[bg];[bg][a]overlay=(W-w)/2:(H-h)/2:format=rgb,format=rgb24[v]`;
      await run(["-v", "error", "-i", `{w}/${cur}`, "-filter_complex", graph, "-map", "[v]", "-frames:v", "1", "-update", "1", `{w}/${n}`]);
      cur = n;
    }
    stage("Saving", 0.8, 0.96);
    const r = await native.encode(cur, out, p.container, p.quality, p.maxBytes);
    finalQ = r.quality;
    if (p.container !== "png" && r.quality < p.quality) notes.push(`Quality was lowered from ${p.quality} to ${r.quality} to fit ${fmtSize(p.maxBytes)}.`);
  }
}
let finalQ = 0;
export { frame };
