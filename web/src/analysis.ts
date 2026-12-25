/** Local, rule-based analysis of real pixels and stream data. No AI model and no network. */
import { fileUrl, native, type Picked } from "./native";
import { EFFICIENCY } from "./planner";
import type { Assessment, Bars, Info, Media, Metrics, Suggestion } from "./types";

const DEMUX: Record<string, string> = { mp4: "mov", mov: "mov", mkv: "matroska", webm: "matroska", avi: "avi", ts: "mpegts" };
/** Only local files may be opened, and the container type is forced, so a crafted file can't pull in other files or URLs. */
export const input = (file: string, type: string) => ["-protocol_whitelist", "file,pipe", ...(DEMUX[type] ? ["-f", DEMUX[type]] : []), "-i", `{w}/${file}`];
export const TONEMAP = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";
const frac = (s?: string) => { const [a, b] = (s || "0").split(/[/:]/).map(Number); return b ? a / b : a || 0; };

export async function run(args: string[], tag = "", duration = 0): Promise<string> {
  const r = await native.ffmpeg(["-y", "-hide_banner", "-nostdin", ...args], tag, duration);
  if (r.code !== 0) throw Object.assign(new Error(explain(r.log)), { log: r.log });
  return r.log;
}
function explain(log: string): string {
  const l = log.toLowerCase();
  if (l.includes("no space left")) return "The phone is out of storage. Free some space and try again.";
  if (l.includes("invalid data found") || l.includes("moov atom not found")) return "This video is damaged and can't be decoded.";
  if (l.includes("cannot allocate memory")) return "There wasn't enough memory. Choose a lower resolution and try again.";
  if (l.includes("unknown encoder") || l.includes("no such filter")) return "This FFmpeg build is missing a needed part.";
  return "FFmpeg couldn't process this file.";
}

export async function probe(file: string, type: string, size: number): Promise<Info> {
  const inp = input(file, type);
  const raw = JSON.parse((await native.ffprobe(["-v", "error", ...inp, "-print_format", "json", "-show_format", "-show_streams"])) || "{}");
  const streams: any[] = raw.streams || [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic), a = streams.find((s) => s.codec_type === "audio");
  if (!v?.width) throw new Error("This file has no video track.");
  const duration = +(raw.format?.duration || v.duration || 0);
  if (!(duration > 0)) throw new Error("This video has no readable length. It may be incomplete.");
  const rotation = ((Math.round(+(v.side_data_list?.find((s: any) => "rotation" in s)?.rotation ?? 0)) % 360) + 360) % 360;
  let w = v.width, h = v.height, sar = frac(v.sample_aspect_ratio || "1:1") || 1;
  if (rotation === 90 || rotation === 270) { [w, h] = [h, w]; sar = 1 / sar; }
  const avg = frac(v.avg_frame_rate), base = frac(v.r_frame_rate), aBit = +(a?.bit_rate || 0), total = +(raw.format?.bit_rate || 0) || (size * 8) / duration;
  return {
    width: Math.round(w * sar), height: h, size, duration, fps: +(avg || base || 30).toFixed(3), vfr: !!(avg && base && base < 241 && Math.abs(avg - base) / base > 0.02),
    codec: v.codec_name || "unknown", index: v.index, pix_fmt: v.pix_fmt || "yuv420p", hdr: ({ smpte2084: "HDR10 (PQ)", "arib-std-b67": "HLG" } as any)[v.color_transfer] ?? null,
    space: v.color_space || "unknown", transfer: v.color_transfer || "unknown", range: v.color_range || (String(v.pix_fmt).startsWith("yuvj") ? "pc" : "tv"),
    sar, rotation, interlaced: !["progressive", "unknown", undefined].includes(v.field_order), bitrate: total, video_bitrate: +(v.bit_rate || v.tags?.BPS || 0) || Math.max(1, total - aBit),
    audio: a ? { index: a.index, codec: a.codec_name || "unknown", profile: a.profile || "", bitrate: aBit, sample_rate: +(a.sample_rate || 0), channels: a.channels || 2 } : null,
    rotated: false, alpha: false, srgb: true, animated: false, metrics: null, bars: null, focus: [0.5, 0.5], levels: [],
  };
}

/** Extract one frame as a JPG in the work folder. */
export async function frame(file: string, type: string, i: Info, t: number, out: string, width = 960): Promise<void> {
  const vf = [...(i.hdr ? [TONEMAP] : []), `scale='min(${width},trunc(iw*sar/2)*2)':-2`, "setsar=1", "format=yuvj420p"].join(",");
  await run(["-v", "error", "-ss", Math.max(0, Math.min(t, i.duration - 0.12)).toFixed(3), ...input(file, type), "-map", `0:${i.index}`, "-frames:v", "1", "-vf", vf, "-c:v", "mjpeg", "-q:v", "2", "-f", "image2", "-update", "1", `{w}/${out}`]);
}

async function pixels(file: string, max = 720): Promise<ImageData> {
  const b = await createImageBitmap(await (await fetch(fileUrl(file))).blob()).catch(() => { throw new Error("This file is damaged and can't be decoded."); });
  const k = Math.min(1, max / Math.max(b.width, b.height)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(b, 0, 0, c.width, c.height);
  b.close();
  return x.getImageData(0, 0, c.width, c.height);
}
const pct = (a: ArrayLike<number>, p: number) => { const s = Float32Array.from(a).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const median = (a: number[]) => pct(a, 0.5);

function luma(im: ImageData): Float32Array {
  const d = im.data, g = new Float32Array(im.width * im.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return g;
}

export function measure(frames: ImageData[]): { metrics: Metrics; focus: [number, number]; levels: [number, number][] } {
  const sharp: number[] = [], noise: number[] = [], block: number[] = [], all: number[] = [], mean = [0, 0, 0];
  let count = 0, sx = 0, sy = 0, sw = 0;
  for (const im of frames) {
    const { width: w, height: h, data } = im, g = luma(im), B = 24;
    const cells = new Map<number, [number, number]>(), edge = new Float32Array(w * h);
    let ls = 0, ls2 = 0, n = 0, onB = 0, onN = 0, offB = 0, offN = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, c = g[i], n4 = g[i - 1] + g[i + 1] + g[i - w] + g[i + w], nd = g[i - w - 1] + g[i - w + 1] + g[i + w - 1] + g[i + w + 1];
      const lap = n4 - 4 * c;
      ls += lap; ls2 += lap * lap; n++;
      const key = ((y / B) | 0) * 1000 + ((x / B) | 0), cell = cells.get(key) || [0, 0];
      cell[0] += Math.abs(4 * c - 2 * n4 + nd); cell[1]++; cells.set(key, cell);
      const dx = Math.abs(g[i + 1] - c);
      if (x % 8 === 7) { onB += dx; onN++; } else { offB += dx; offN++; }
      edge[i] = dx + Math.abs(g[i + w] - c);
    }
    sharp.push(ls2 / n - (ls / n) ** 2);
    // Immerkaer noise estimate on the flattest blocks, so texture isn't mistaken for noise.
    noise.push(pct([...cells.values()].filter((c) => c[1] > 60).map((c) => c[0] / c[1]), 0.2) * (Math.sqrt(Math.PI / 2) / 6));
    block.push((onB / Math.max(1, onN) + 0.1) / (offB / Math.max(1, offN) + 0.1));
    const cut = pct(edge, 0.7);
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const e = edge[y * w + x] - cut; if (e > 0) { sx += e * (x / w); sy += e * (y / h); sw += e; } }
    for (let i = 0; i < data.length; i += 16) { mean[0] += data[i]; mean[1] += data[i + 1]; mean[2] += data[i + 2]; count++; }
    for (let i = 0; i < g.length; i += 7) all.push(g[i]);
  }
  const m = mean.map((x) => x / count + 0.001), grey = (m[0] + m[1] + m[2]) / 3;
  const lo = Math.min(pct(all, 0.005), 28) * 0.8, hi = 255 - (255 - Math.max(pct(all, 0.995), 190)) * 0.8;
  const levels = m.map((c): [number, number] => {
    const gain = 1 + (Math.min(1.18, Math.max(0.85, grey / c)) - 1) * 0.4; // part-way to neutral, so intended moods survive
    return [+(lo / 255).toFixed(4), +(Math.min(255, Math.max(150, hi / gain)) / 255).toFixed(4)];
  });
  const r1 = (x: number) => +x.toFixed(2);
  return {
    metrics: { sharpness: r1(median(sharp)), noise: r1(median(noise)), blockiness: r1(median(block)), mean: r1(all.reduce((a, b) => a + b, 0) / all.length), low: r1(pct(all, 0.01)), high: r1(pct(all, 0.99)), cast: r1(Math.max(...m) - Math.min(...m)) },
    focus: sw ? [r1(sx / sw), r1(sy / sw)] : [0.5, 0.5], levels,
  };
}

const asBars = (x0: number, y0: number, x1: number, y1: number, W: number, H: number): Bars | null => {
  const w = Math.floor((x1 - x0) / 2) * 2, h = Math.floor((y1 - y0) / 2) * 2;
  return w <= 0 || h <= 0 || w * h < 0.3 * W * H || (W - w < 0.03 * W && H - h < 0.03 * H) ? null : { x: x0, y: y0, w, h };
};
async function videoBars(file: string, type: string, i: Info, id: string): Promise<Bars | null> {
  let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
  const out = `${id}-crop.txt`;
  for (const p of [0.12, 0.37, 0.62, 0.87]) {
    await run(["-v", "error", "-ss", (i.duration * p).toFixed(2), ...input(file, type), "-map", `0:${i.index}`, "-t", "0.6", "-vf", `cropdetect=limit=24/255:round=2:reset=0:skip=0,metadata=mode=print:file={w}/${out}`, "-f", "null", "-"]);
    const last = (k: string) => { const m = [...text.matchAll(new RegExp(`cropdetect\\.${k}=(-?\\d+)`, "g"))]; return m.length ? +m[m.length - 1][1] : NaN; };
    const text = await native.read(out).catch(() => "");
    const [w, h, x, y] = ["w", "h", "x", "y"].map(last);
    if (w > 0 && h > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); }
  }
  await native.remove([out]);
  return x1 ? asBars(x0, y0, x1, y1, Math.round(i.width / i.sar), i.height) : null;
}
function imageBars(im: ImageData, W: number, H: number): Bars | null {
  const { width: w, height: h, data: d } = im, row = new Uint8Array(h), col = new Uint8Array(w);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) > 24) row[y] = col[x] = 1;
  const a = [col.indexOf(1), row.indexOf(1), col.lastIndexOf(1) + 1, row.lastIndexOf(1) + 1], kx = W / w, ky = H / h;
  // Move one sample inward where a bar exists, so a scaled-down edge never leaves a dark line.
  return a[0] < 0 ? null : asBars(a[0] ? Math.ceil((a[0] + 1) * kx) : 0, a[1] ? Math.ceil((a[1] + 1) * ky) : 0, a[2] < w ? Math.floor((a[2] - 1) * kx) : W, a[3] < h ? Math.floor((a[3] - 1) * ky) : H, W, H);
}

export function assess(kind: "video" | "image", i: Info): Assessment {
  const m = i.metrics, reasons: string[] = [], short = Math.min(i.width, i.height);
  let score = 100;
  const hit = (n: number, why: string) => { score -= n; reasons.push(why); };
  if (short < 480) hit(35, `Low resolution. The shorter side is only ${short} px.`);
  else if (short < 720) hit(18, `Below HD. The shorter side is ${short} px.`);
  if (kind === "video") {
    const bpp = (i.video_bitrate / (i.width * i.height * Math.max(1, i.fps))) * (EFFICIENCY[i.codec] ?? 1);
    if (bpp < 0.02) hit(28, "Heavily compressed already. Lost detail can't be brought back.");
    else if (bpp < 0.04) hit(12, "Moderately compressed already.");
    if (i.fps < 23) hit(8, `Low frame rate, ${i.fps} FPS.`);
  }
  if (m) {
    if (m.blockiness > 1.35) hit(12, "Visible compression blocks.");
    if (m.noise > 6) hit(14, "Strong noise. It uses up bitrate and compresses badly.");
    else if (m.noise > 3) hit(6, "Some noise.");
    if (m.sharpness < 25) hit(14, "Looks soft or slightly out of focus.");
    if (m.mean < 45) hit(6, "Dark overall.");
    if (m.high - m.low < 110) hit(6, "Low contrast.");
  }
  score = Math.max(5, score);
  return { score, grade: score >= 88 ? "Excellent" : score >= 72 ? "Good" : score >= 50 ? "Fair" : "Low", reasons: reasons.length ? reasons : ["No technical problems found."] };
}
export function suggest(i: Info): Suggestion[] {
  const m = i.metrics, out: Suggestion[] = [];
  if (!m) return out;
  if (m.noise > 3) out.push({ key: "denoise", why: "Noise was measured in flat areas." });
  if (!i.hdr && (m.high - m.low < 150 || m.mean < 60 || m.cast > 28)) out.push({ key: "color", why: "Contrast, brightness or colour balance is off." });
  if (m.sharpness < 60 && m.noise < 5) out.push({ key: "sharpen", why: "Edges measure soft." });
  if (i.bars) out.push({ key: "crop_bars", why: "Black bars were found around the picture." });
  return out;
}

/**
 * A decoded frame shows the shape people really see. Phones store portrait clips sideways with a rotation note,
 * and that note can be missing from the probe output, so the frame always wins. Otherwise the picture gets squeezed.
 */
export function fixShape(i: Info, seen: number): void {
  i.shapeChecked = true;
  const off = (a: number, b: number) => Math.abs(Math.log(a / b));
  if (off(seen, i.width / i.height) < 0.03) return;
  if (off(seen, i.height / i.width) < 0.03) {
    const h = Math.round(i.width / i.sar);
    i.width = Math.round(i.height / i.sar); i.height = h; i.sar = 1 / i.sar;
    i.rotation ||= 90;
  } else {
    const w = Math.round(i.height * seen);
    i.sar *= w / i.width; i.width = w;
  }
}

export async function analyze(p: Picked): Promise<Media> {
  const id = p.file.replace(/\..*$/, ""), thumb = `${id}-thumb.jpg`, kind = p.type in DEMUX ? "video" : "image";
  let info: Info;
  if (kind === "video") {
    info = await probe(p.file, p.type, p.size);
    const names = [0.1, 0.35, 0.6, 0.85].map((_, n) => `${id}-f${n}.jpg`), frames: ImageData[] = [];
    for (const [n, t] of [0.1, 0.35, 0.6, 0.85].entries()) {
      try { await frame(p.file, p.type, info, info.duration * t, names[n], 720); frames.push(await pixels(names[n])); } catch (e) { if (n === 3 && !frames.length) throw e; }
    }
    await frame(p.file, p.type, info, info.duration * 0.35, thumb, 720);
    if (frames.length) fixShape(info, frames[0].width / frames[0].height);
    if (frames.length) Object.assign(info, measure(frames));
    // Shrinking a frame hides its noise, so noise is measured on a full-size piece.
    const piece = `${id}-n.jpg`;
    try {
      await run(["-v", "error", "-ss", (info.duration * 0.4).toFixed(3), ...input(p.file, p.type), "-map", `0:${info.index}`, "-frames:v", "1", "-vf", `${info.hdr ? TONEMAP + "," : ""}crop='min(iw,640)':'min(ih,640)',format=yuvj444p`, "-c:v", "mjpeg", "-q:v", "1", "-f", "image2", "-update", "1", `{w}/${piece}`]);
      if (info.metrics) info.metrics.noise = measure([await pixels(piece)]).metrics.noise;
    } catch { /* keep the first estimate */ }
    names.push(piece);
    info.bars = await videoBars(p.file, p.type, info, id).catch(() => null);
    await native.remove(names);
  } else {
    const im = await native.imageInfo(p.file);
    await native.decode(p.file, thumb, true, 1440);
    const px = await pixels(thumb, 1440);
    info = { width: im.width, height: im.height, size: p.size, duration: 0, fps: 0, vfr: false, codec: "", index: 0, pix_fmt: "", hdr: null, space: "", transfer: "", range: "", sar: 1, rotation: 0, interlaced: false, bitrate: 0, video_bitrate: 0, audio: null,
      rotated: im.rotated, alpha: im.alpha, srgb: im.srgb, animated: im.animated, bars: imageBars(px, im.width, im.height), ...measure([px]) };
  }
  return { id, file: p.file, name: p.name, type: p.type, kind, info, thumb, assessment: assess(kind, info), suggestions: suggest(info) };
}
