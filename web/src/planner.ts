/**
 * Turns (measured media + platform profile + options) into one explicit plan. The recommendation on screen
 * and the FFmpeg command both come from this plan, so the app can't promise one thing and do another.
 */
import type { Bars, Check, FormatSpec, ImageSpec, Info, Options, Plan, Step, VideoSpec } from "./types";

export const EFFICIENCY: Record<string, number> = { h264: 1, hevc: 1.6, vp9: 1.5, av1: 1.9, mpeg4: 0.6, mpeg2video: 0.45, mjpeg: 0.2, prores: 0.12 };
export const CODEC: Record<string, string> = { h264: "H.264", hevc: "H.265", vp9: "VP9", av1: "AV1", mpeg4: "MPEG-4", prores: "ProRes" };
export const MB = 1048576;
export const fmtSize = (b: number) => (b < 1024 * 1000 ? `${Math.max(1, Math.round(b / 1024))} KB` : b < MB * 1000 ? `${+(b / MB).toFixed(1)} MB` : `${+(b / MB / 1024).toFixed(1)} GB`);
const g3 = (n: number) => String(+n.toFixed(2));

export const defaultOptions: Options = {
  auto: true, resolution: "auto", fps: "auto", codec: "auto", crf: null, speed: "balanced", hdr: "auto", fit: "auto", image_format: "auto", image_quality: null,
  hardware: false, always_encode: false, upscale: "off", denoise: false, sharpen: false, color: false, stabilize: false, crop_bars: false, loudness: false, audio_enhance: false, ai_enhance: false,
};
/** With automatic mode on, manual settings are ignored but chosen enhancements still apply. */
function effective(o: Options): Options {
  if (!o.auto) return o;
  const { denoise, sharpen, color, stabilize, crop_bars, loudness, audio_enhance, ai_enhance, upscale } = o;
  return { ...defaultOptions, denoise, sharpen, color, stabilize, crop_bars, loudness, audio_enhance, ai_enhance, upscale };
}

const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);

function geometry(s: VideoSpec | ImageSpec, W: number, H: number, o: Options, isVideo: boolean, warn: string[]) {
  const r = isVideo ? even : (x: number) => Math.max(1, Math.round(x));
  let bw = s.width, bh = s.height, fit = o.fit;
  if (o.resolution !== "auto") { const k = +o.resolution / Math.min(bw, bh); bw *= k; bh *= k; }
  const ar = W / H, lo = s.aspect_min, hi = s.aspect_max, ok = ar >= lo * 0.99 && ar <= hi * 1.01;
  let boxAr = bw / bh;
  if (fit === "auto") {
    fit = ok ? "keep" : "blur";
    if (!ok) boxAr = ar > hi ? hi : lo; // pad only as far as the platform needs
  } else if (fit === "keep" && !ok) warn.push(`This shape (${ar.toFixed(2)}:1) is outside what the format accepts (${lo} to ${hi}). The platform may crop it or refuse it.`);
  const up = o.upscale !== "off" ? 4 : 1;
  // A 4:5 feed box shouldn't shrink a landscape clip, so video may always use the full 16:9 length for its short side.
  const longest = Math.max(bw, bh, isVideo ? (Math.min(bw, bh) * 16) / 9 : 0);
  const bound = (w: number, h: number) => Math.min(Math.min(bw, bh) / Math.min(w, h), longest / Math.max(w, h), s.max_width / w, s.max_height / h);
  const differs = Math.abs(ar - boxAr) > 0.01;
  let crop: Plan["crop"] = null, W2 = W, H2 = H;
  if (fit === "crop" && differs) {
    [W2, H2] = ar > boxAr ? [H * boxAr, H] : [W, W / boxAr];
    crop = { w: even(Math.min(W2, W)), h: even(Math.min(H2, H)) };
  }
  let room = 0, scale: number, w: number, h: number, iw: number, ih: number, pad: Plan["pad"] = null;
  if ((fit === "blur" || fit === "black") && differs) {
    const [cw, ch] = ar > boxAr ? [W, W / boxAr] : [H * boxAr, H];
    room = bound(cw, ch); scale = Math.min(room, up);
    w = r(cw * scale); h = r(ch * scale);
    const k = Math.min(w / W, h / H);
    iw = Math.min(w, r(W * k)); ih = Math.min(h, r(H * k)); pad = fit;
  } else {
    room = bound(W2, H2); scale = Math.min(room, up);
    w = iw = r(W2 * scale); h = ih = r(H2 * scale);
  }
  return { width: w, height: h, innerW: iw, innerH: ih, pad, crop, scale, room };
}

function bitrateFor(table: Record<string, number>, short: number): number {
  const p = Object.entries(table).map(([k, v]) => [+k, v]).sort((a, b) => a[0] - b[0]);
  if (short <= p[0][0]) return p[0][1] * Math.max(0.25, (short / p[0][0]) ** 1.5);
  for (let i = 1; i < p.length; i++) if (short <= p[i][0]) return p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * (short - p[i - 1][0])) / (p[i][0] - p[i - 1][0]);
  return p[p.length - 1][1];
}

/** Compare a file with the profile's hard limits. Used on the original and again on the finished file. */
export function checks(f: FormatSpec, kind: "video" | "image", i: Info, type: string): Check[] {
  const s = (kind === "video" ? f.video : f.image)!, out: Check[] = [];
  const add = (label: string, value: string, limit: string, ok: boolean) => out.push({ label, value, limit, ok });
  add("Dimensions", `${i.width} × ${i.height}`, `up to ${s.max_width} × ${s.max_height}`, i.width <= s.max_width && i.height <= s.max_height);
  add("Shape", `${(i.width / i.height).toFixed(2)}:1`, `${s.aspect_min} to ${s.aspect_max}`, i.width / i.height >= s.aspect_min * 0.99 && i.width / i.height <= s.aspect_max * 1.01);
  add("File size", fmtSize(i.size), `up to ${fmtSize(s.max_size_mb * MB)}`, i.size <= s.max_size_mb * MB);
  if (kind === "image") {
    const t = (s as ImageSpec).formats;
    add("File type", type.toUpperCase(), t.join(", ").toUpperCase(), t.includes(type));
    return out;
  }
  const v = s as VideoSpec;
  add("Container", type.toUpperCase(), v.containers.join(", ").toUpperCase(), v.containers.includes(type));
  add("Video codec", CODEC[i.codec] || i.codec, v.codecs.map((c) => CODEC[c]).join(", "), v.codecs.includes(i.codec));
  add("Frame rate", `${g3(i.fps)} FPS`, `${v.fps_min} to ${v.fps_max}`, i.fps >= v.fps_min - 0.05 && i.fps <= v.fps_max + 0.05);
  add("Bitrate", `${(i.video_bitrate / 1e6).toFixed(1)} Mbps`, `up to ${v.max_bitrate_kbps / 1000} Mbps`, i.video_bitrate <= v.max_bitrate_kbps * 1000);
  const lo = v.min_duration_s, hi = v.max_duration_s;
  add("Length", `${i.duration.toFixed(1)} s`, hi ? `${lo} to ${hi} s` : lo ? `at least ${lo} s` : "no limit", i.duration >= lo - 0.05 && (!hi || i.duration <= hi + 0.1));
  if (i.audio) add("Audio", `${i.audio.codec.toUpperCase()} ${i.audio.sample_rate / 1000} kHz`, `AAC up to ${v.audio_sample_rate / 1000} kHz`, i.audio.codec === "aac" && i.audio.sample_rate <= v.audio_sample_rate);
  if (i.hdr) add("Dynamic range", i.hdr, v.hdr ? "HDR or SDR" : "SDR", v.hdr);
  return out;
}

export function makePlan(kind: "video" | "image", info: Info, type: string, f: FormatSpec, options: Options, hasModel: boolean): Plan {
  const o = effective(options), steps: Step[] = [], warn: string[] = [];
  const step = (k: Step["kind"], name: string, detail: string) => steps.push({ kind: k, name, detail });
  if ((o.ai_enhance || o.upscale === "ai") && !hasModel) throw new Error("AI needs a model file. Add one in Settings, or turn the AI options off.");
  const s = kind === "video" ? f.video : f.image;
  if (!s) throw new Error(`${f.label} takes ${kind === "video" ? "photos" : "videos"} only. Choose another format.`);

  let W = info.width, H = info.height, bars: Bars | null = null;
  if (o.crop_bars) {
    if (info.bars) {
      bars = info.bars;
      W = Math.round(bars.w * info.sar); H = bars.h;
      step("enhancement", "Remove black bars", `Keeps the ${W} × ${H} picture area.`);
    } else warn.push("No black bars were found, so nothing will be cropped.");
  }
  const { room: headroom, ...g } = geometry(s, W, H, o, kind === "video", warn);
  const resized = Math.abs(g.innerW - (g.crop?.w ?? W)) > 1 || Math.abs(g.innerH - (g.crop?.h ?? H)) > 1;
  const sameGeo = !g.pad && !g.crop && !bars && !resized && Math.abs(info.sar - 1) < 0.01;
  const enhance = o.denoise || o.sharpen || o.color || o.stabilize || o.ai_enhance;
  const ai = o.ai_enhance || (o.upscale === "ai" && g.scale > 1.001);
  const maxBytes = Math.floor(s.max_size_mb * MB);

  const sizeSteps = () => {
    if (g.crop) step("encoding", "Crop to shape", "Cuts the edges and keeps the most detailed area.");
    if (g.pad) step("encoding", "Fit without cropping", `Fills the empty area with ${g.pad === "blur" ? "a blurred copy of the picture" : "black"}, so nothing is cut or stretched.`);
    if (resized && g.scale < 1) step("encoding", "Resize", `${W} × ${H} to ${g.innerW} × ${g.innerH}. Proportions are kept.`);
    else if (g.scale > 1.001) o.upscale === "ai"
      ? step("ai", "AI upscaling", `${W} × ${H} to ${g.innerW} × ${g.innerH}. The model invents plausible detail. It is not recovered original detail.`)
      : step("encoding", "Standard upscaling", `${W} × ${H} to ${g.innerW} × ${g.innerH}. Larger, but no new detail.`);
    else if (o.upscale !== "off") warn.push("The file is already at the platform's size, so upscaling won't change it.");
    if (headroom > 1.4 && Math.min(W, H) < 1080 && o.upscale === "off") warn.push(`The original is smaller than this format recommends. It stays at ${g.width} × ${g.height}, because enlarging it wouldn't add real detail.`);
  };
  if (o.denoise && o.ai_enhance) warn.push("AI restoration already reduces noise. Using both can look smeared.");
  const common = { kind, srcW: W, srcH: H, bars, ...g, ai, denoise: o.denoise, sharpen: o.sharpen, color: o.color, steps, warnings: warn, before: checks(f, kind, info, type), maxBytes };
  const none = { fps: 0, codec: "", crf: 0, maxrate: 0, speed: o.speed, hardware: false, gop: 0, keepHdr: false, tonemap: false, stabilize: false, audio: null, quality: 0 };

  if (kind === "image") {
    const im = s as ImageSpec;
    const out = o.image_format !== "auto" ? o.image_format : im.formats.includes(type) && (type !== "png" || info.alpha) ? type : im.preferred_format;
    if (!im.formats.includes(out)) warn.push(`${out.toUpperCase()} isn't listed for this format. Upload may fail.`);
    if (info.alpha && (out === "jpg" || enhance || g.pad)) warn.push("Transparent areas will become white.");
    if (info.animated) warn.push("Only the first frame of this animated image is used.");
    const quality = o.image_quality ?? im.quality, why: string[] = [];
    if (!sameGeo) why.push("the size or shape changes");
    if (out !== type) why.push(`${type.toUpperCase()} becomes ${out.toUpperCase()}`);
    if (info.rotated) why.push("the camera rotation has to be applied");
    if (!info.srgb) why.push("the colours have to be converted to sRGB");
    if (info.animated) why.push("the image is animated");
    if (info.size > maxBytes) why.push("the file is over the size limit");
    if (enhance) why.push("enhancements are on");
    if (o.image_quality != null || o.always_encode) why.push("you asked for it");
    if (info.rotated) step("encoding", "Fix orientation", "Applies the camera's rotation to the pixels.");
    if (!info.srgb) step("encoding", "Convert to sRGB", "Keeps colours consistent across apps.");
    if (o.ai_enhance && !(o.upscale === "ai" && g.scale > 1.001)) step("ai", "AI restoration", "A model redraws the photo, then it is sized for the platform. Added detail is generated, not recovered.");
    sizeSteps();
    if (o.denoise) step("enhancement", "Reduce noise", "Standard filter (non-local means).");
    if (o.color) step("enhancement", "Correct colour", "Gentle contrast, brightness and white balance.");
    if (o.sharpen) step("enhancement", "Sharpen", "Contrast-adaptive sharpening (standard filter).");
    why.length ? step("encoding", `Save ${out.toUpperCase()}`, out === "png" ? "Lossless." : `Quality ${quality}, lowered only if needed to fit ${fmtSize(maxBytes)}.`)
      : step("encoding", "Keep pixels as they are", "The photo already fits, so it isn't compressed again.");
    step("encoding", "Remove private metadata", "Location, camera and author data are left out.");
    return { ...none, ...common, mode: why.length ? "encode" : "copy", why, container: out, quality };
  }

  const v = s as VideoSpec, src = info.fps, d = info.duration;
  let fps = src;
  if (o.fps !== "auto") {
    fps = +o.fps;
    if (fps > src + 0.5) warn.push(`${fps} FPS is above the original ${g3(src)} FPS. Frames will be repeated, so motion won't look smoother.`);
    if (fps < v.fps_min - 0.05 || fps > v.fps_max + 0.05) warn.push(`${fps} FPS is outside this format's ${v.fps_min} to ${v.fps_max} range.`);
  } else if (src > v.fps_max + 0.05) fps = [2, 3, 4, 5].map((n) => src / n).find((x) => x <= v.fps_max + 0.05) ?? v.fps_max;
  else if (src < v.fps_min - 0.05) fps = [2, 3, 4].map((n) => src * n).find((x) => x >= v.fps_min - 0.05 && x <= v.fps_max) ?? v.fps_recommended;
  fps = +fps.toFixed(3);

  let keepHdr = !!info.hdr && (o.hdr === "keep" || (o.hdr === "auto" && v.hdr));
  if (keepHdr && (g.pad || o.color || ai)) { keepHdr = false; warn.push("Padding, colour correction and AI work in SDR, so this HDR video will be converted."); }
  if (keepHdr && !v.hdr) warn.push("This format isn't listed as supporting HDR. Colours may look washed out after upload.");
  let codec: string = o.codec !== "auto" ? o.codec : keepHdr ? "hevc" : v.preferred_codec;
  if (keepHdr && codec === "h264") { codec = "hevc"; warn.push("HDR needs H.265, so H.265 will be used."); }
  if (!v.codecs.includes(codec)) warn.push(`${CODEC[codec]} isn't listed for this format. Upload may fail.`);

  const a = info.audio;
  let audio: Plan["audio"] = null;
  if (a) {
    const fits = a.codec === "aac" && !a.profile.includes("HE") && a.sample_rate <= v.audio_sample_rate && a.channels <= 2;
    const copy = fits && !o.loudness && !o.audio_enhance && !o.always_encode;
    const lossy = ["aac", "mp3", "opus", "vorbis", "ac3", "eac3"].includes(a.codec) && a.bitrate > 0;
    const kbps = Math.round(lossy ? Math.min(v.audio_bitrate_kbps, Math.max(96, (a.bitrate / 1000) * 1.25)) : v.audio_bitrate_kbps);
    audio = { copy, kbps: copy ? Math.round(a.bitrate / 1000) : a.channels === 1 ? Math.min(192, kbps) : kbps, rate: [44100, 48000].includes(a.sample_rate) ? Math.min(a.sample_rate, v.audio_sample_rate) : v.audio_sample_rate,
      channels: Math.min(2, a.channels || 2), loudness: o.loudness ? v.loudness_lufs : null, enhance: o.audio_enhance };
  } else if (o.loudness || o.audio_enhance) warn.push("This video has no sound, so the audio options have no effect.");

  // Bitrate ceiling: the platform's table, then the source's own quality, then the file size limit.
  const high = fps > 32 ? v.high_fps_multiplier : 1;
  let maxrate = Math.min(bitrateFor(v.bitrate_kbps, Math.min(g.width, g.height)) * high * (keepHdr ? 1.25 : 1), v.max_bitrate_kbps);
  if (!enhance && g.scale <= 1.001 && !g.pad) {
    const gain = (EFFICIENCY[info.codec] ?? 1) / EFFICIENCY[codec];
    maxrate = Math.min(maxrate, Math.max((info.video_bitrate / 1000) * Math.max(1, gain) * 1.15, 300));
  }
  const room = (maxBytes * 8 * 0.93) / d / 1000 - (audio?.kbps ?? 0);
  if (room < 80) throw new Error(`This video is too long to fit in ${fmtSize(maxBytes)}. Trim it or choose another format.`);
  if (room < maxrate) {
    maxrate = room;
    if (o.resolution === "auto") for (const tier of [1080, 720, 480, 360]) { // fewer clean pixels beat many starved ones
      const short = Math.min(g.width, g.height);
      if ((maxrate * 1000) / (g.width * g.height * fps) >= 0.045 || short <= tier) continue;
      const k = tier / short;
      g.width = common.width = even(g.width * k); g.height = common.height = even(g.height * k);
      g.innerW = common.innerW = even(g.innerW * k); g.innerH = common.innerH = even(g.innerH * k);
      g.scale = common.scale = g.scale * k;
    }
    warn.push(`The ${fmtSize(maxBytes)} limit forces a lower bitrate for a video this long. A shorter clip would look better.`);
  }
  maxrate = Math.floor(maxrate);
  if (v.max_duration_s && d > v.max_duration_s + 0.1) warn.push(`The video is ${Math.round(d)} s long and this format allows ${v.max_duration_s} s. Trim it before uploading.`);
  if (d < v.min_duration_s - 0.05) warn.push(`The video is ${d.toFixed(1)} s long and this format needs at least ${v.min_duration_s} s.`);

  const why: string[] = [];
  const movedDown = common.innerW !== W || common.innerH !== H;
  if (!sameGeo || (movedDown && Math.abs(common.innerW - W) > 1)) why.push("the size or shape changes");
  if (Math.abs(fps - src) > 0.05) why.push("the frame rate changes");
  if (info.vfr) why.push("its frame rate varies and platforms expect a constant one");
  if (!v.codecs.includes(info.codec) || ["vp9", "av1"].includes(info.codec) || (o.codec !== "auto" && info.codec !== codec)) why.push(`${CODEC[info.codec] || info.codec} isn't the codec to use here`);
  if (info.interlaced) why.push("the video is interlaced");
  if (info.hdr && !keepHdr) why.push("HDR has to become SDR");
  if (!info.hdr && !["yuv420p", "yuvj420p"].includes(info.pix_fmt)) why.push("its colour format isn't widely supported");
  const full = bitrateFor(v.bitrate_kbps, Math.min(W, H)) * (src > 32 ? v.high_fps_multiplier : 1) * 1.25;
  if (info.video_bitrate / 1000 > Math.min(full, v.max_bitrate_kbps, room)) why.push("its bitrate is higher than the platform makes use of");
  if (enhance) why.push("enhancements are on");
  if (o.crf != null || o.always_encode) why.push("you asked for it");
  const copy = !why.length;

  if (info.interlaced) step("encoding", "Deinterlace", "Turns interlaced fields into full frames.");
  if (o.stabilize) step("enhancement", "Stabilize", "Smooths camera shake. Zooms in slightly to hide moving edges.");
  if (info.hdr && !keepHdr) step("encoding", "HDR to SDR", `${info.hdr} converted to standard colour with tone mapping.`);
  if (o.ai_enhance && !(o.upscale === "ai" && g.scale > 1.001)) step("ai", "AI restoration", "A model redraws every frame, then it is sized for the platform. Added detail is generated, not recovered.");
  if (o.denoise) step("enhancement", "Reduce noise", "Standard filter (hqdn3d).");
  sizeSteps();
  if (o.color) step("enhancement", "Correct colour", "One gentle setting for the whole clip, so it can't flicker.");
  if (o.sharpen) step("enhancement", "Sharpen", "Contrast-adaptive sharpening (standard filter).");
  if (!copy && (Math.abs(fps - src) > 0.05 || info.vfr)) step("encoding", "Frame rate", `Constant ${g3(fps)} FPS.`);
  const crf = o.crf ?? (codec === "hevc" ? v.crf + 3 : v.crf);
  const hardware = o.hardware && !keepHdr;
  if (copy) step("encoding", "Keep video as it is", "It already fits this format, so it is copied without quality loss.");
  else step("encoding", `Encode ${CODEC[codec]}`, hardware ? `Phone's hardware encoder at ${(maxrate / 1000).toFixed(1)} Mbps. Faster, slightly lower quality.` : `Quality level CRF ${crf}, up to ${(maxrate / 1000).toFixed(1)} Mbps. Uses less where the picture is simple.`);
  if (audio?.copy) step("encoding", "Keep audio as it is", "Copied without quality loss.");
  else if (audio) {
    if (audio.enhance) step("enhancement", "Clean up audio", "Standard noise reduction, rumble filter and light compression.");
    if (audio.loudness != null) step("enhancement", "Even out loudness", `Measured, then set to ${audio.loudness} LUFS.`);
    step("encoding", "Encode audio", `AAC ${audio.kbps} kbps, ${audio.rate / 1000} kHz.`);
  }
  if (ai) {
    const frames = Math.ceil(d * fps);
    if (frames > 300) throw new Error(`AI on video is limited to 300 frames on a phone, and this clip has ${frames}. Trim it to about ${Math.floor(300 / fps)} seconds, or turn AI off.`);
    warn.push(`AI redraws ${frames} frames one by one. This can take an hour or more, so keep the phone charging.`);
  }
  return { ...none, ...common, mode: copy ? "copy" : "encode", why, container: v.preferred_container, fps, codec: copy ? info.codec : codec, crf, maxrate, hardware, gop: v.keyframe_seconds,
    keepHdr, tonemap: !!info.hdr && !keepHdr, stabilize: o.stabilize, audio };
}

export function planRows(p: Plan): [string, string][] {
  if (p.kind === "image") return [["Resolution", `${p.width} × ${p.height}`], ["File type", p.container.toUpperCase()], ["Quality", p.mode === "copy" ? "Unchanged" : p.container === "png" ? "Lossless" : String(p.quality)]];
  return [["Resolution", `${p.width} × ${p.height}`], ["Frame rate", `${g3(p.fps)} FPS`], ["Video", `${CODEC[p.codec] || p.codec} in ${p.container.toUpperCase()}`],
    ["Bitrate", p.mode === "copy" ? "Unchanged" : `Follows the content, up to ${(p.maxrate / 1000).toFixed(1)} Mbps`],
    ["Audio", !p.audio ? "None" : p.audio.copy ? "Unchanged" : `AAC ${p.audio.kbps} kbps`], ["Colour", p.keepHdr ? "HDR" : "SDR"]];
}
