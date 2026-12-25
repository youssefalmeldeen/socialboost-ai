import shipped from "./platform_profiles.json";
import { native } from "./native";
import { load, save } from "./storage";
import type { FormatSpec, ProfileFile } from "./types";

/**
 * Platform specifications come in three layers, later ones win:
 *   1. platform_profiles.json (shipped)  2. a feed the user configured  3. edits made in the app
 */
const STALE_DAYS = 120;
const KEYS = {
  video: ["width", "height", "aspect_min", "aspect_max", "max_width", "max_height", "fps_recommended", "fps_min", "fps_max", "high_fps_multiplier", "max_bitrate_kbps",
    "audio_bitrate_kbps", "audio_sample_rate", "max_size_mb", "keyframe_seconds", "crf"],
  image: ["width", "height", "aspect_min", "aspect_max", "max_width", "max_height", "quality", "max_size_mb"],
};

/** Returns a problem in plain words, or null when the format is valid. */
export function validate(f: any): string | null {
  if (!f || typeof f !== "object" || typeof f.label !== "string" || !f.label || f.label.length > 60) return "A format needs a name.";
  if (!["official", "third_party", "practical", "custom"].includes(f.basis)) return "The source type isn't valid.";
  if (!/^\d{4}-\d\d-\d\d$/.test(f.verified_on || "")) return "The checked date isn't valid.";
  if (typeof f.notes !== "string" || f.notes.length > 1000) return "The notes are missing or too long.";
  if (!Array.isArray(f.sources) || f.sources.some((s: any) => typeof s !== "string" || !s.startsWith("https://"))) return "Sources must be https links.";
  if (!f.video && !f.image) return "A format needs video or photo settings.";
  for (const kind of ["video", "image"] as const) {
    const s = f[kind];
    if (!s) continue;
    for (const k of KEYS[kind]) if (typeof s[k] !== "number" || !isFinite(s[k]) || s[k] <= 0) return `${k.replace(/_/g, " ")} must be a number above 0.`;
    if (s.aspect_min > s.aspect_max) return "The smallest shape is larger than the largest.";
    if (s.width > 8192 || s.height > 8192 || s.width < 64 || s.height < 64) return "Width and height must be 64 to 8192.";
  }
  const v = f.video;
  if (v) {
    if (v.fps_min > v.fps_max || v.fps_max > 240) return "Check the frame rate limits.";
    if (v.crf < 10 || v.crf > 40 || v.crf % 1) return "CRF must be a whole number from 10 to 40.";
    if (!v.bitrate_kbps || typeof v.bitrate_kbps["1080"] !== "number" || Object.entries(v.bitrate_kbps).some(([k, n]) => !/^\d+$/.test(k) || typeof n !== "number" || n < 100)) return "Bitrates must be at least 100 kbps.";
    if (!["h264", "hevc"].includes(v.preferred_codec) || !Array.isArray(v.codecs) || !v.codecs.length || v.codecs.some((c: any) => !["h264", "hevc", "vp9", "av1"].includes(c))) return "Check the video codecs.";
    if (!["mp4", "mov"].includes(v.preferred_container) || !Array.isArray(v.containers) || !v.containers.length) return "Check the containers.";
    if (![44100, 48000].includes(v.audio_sample_rate)) return "Audio sample rate must be 44100 or 48000.";
    if (!(v.max_duration_s >= 0) || !(v.min_duration_s >= 0)) return "Durations can't be negative.";
    if (typeof v.hdr !== "boolean" || !(v.loudness_lufs <= -5 && v.loudness_lufs >= -30)) return "Loudness must be between -30 and -5.";
  }
  const i = f.image;
  if (i && (!Array.isArray(i.formats) || !i.formats.length || i.formats.some((x: any) => !["jpg", "png", "webp"].includes(x)) || !["jpg", "png", "webp"].includes(i.preferred_format) || i.quality > 100)) return "Check the photo formats and quality.";
  return null;
}

export function parseFile(text: string): ProfileFile {
  let d: any;
  try { d = JSON.parse(text); } catch { throw new Error("The profile file isn't valid JSON, so nothing was changed."); }
  if (d?.schema !== 1 || typeof d.version !== "string" || typeof d.platforms !== "object" || !d.platforms) throw new Error("This isn't a SocialBoost profile file, so nothing was changed.");
  for (const [pk, p] of Object.entries<any>(d.platforms)) {
    if (!/^[a-z0-9_]{1,40}$/.test(pk) || typeof p?.name !== "string" || typeof p.formats !== "object") throw new Error("The profile file has an invalid platform, so nothing was changed.");
    for (const [fk, f] of Object.entries<any>(p.formats)) {
      const bad = /^[a-z0-9_]{1,40}$/.test(fk) ? validate(f) : "Invalid format key.";
      if (bad) throw new Error(`${p.name} has a problem, so nothing was changed. ${bad}`);
    }
  }
  return d;
}

export function all(): ProfileFile {
  const base = structuredClone(shipped) as unknown as ProfileFile;
  const feed = load<ProfileFile | null>("feed", null);
  if (feed) {
    base.version = feed.version;
    for (const [k, p] of Object.entries(feed.platforms)) base.platforms[k] = { name: p.name, formats: { ...base.platforms[k]?.formats, ...p.formats } };
  }
  for (const [key, f] of Object.entries(load<Record<string, FormatSpec>>("overrides", {}))) {
    const [p, k] = key.split("/");
    if (base.platforms[p]?.formats[k] && !validate(f)) base.platforms[p].formats[k] = f;
  }
  return base;
}
export const spec = (p: string, f: string): FormatSpec => {
  const s = all().platforms[p]?.formats[f];
  if (!s) throw new Error("That format no longer exists.");
  return s;
};
export const isEdited = (p: string, f: string) => `${p}/${f}` in load<Record<string, FormatSpec>>("overrides", {});
export const isStale = (f: FormatSpec) => (Date.now() - Date.parse(f.verified_on)) / 864e5 > STALE_DAYS;
export function saveEdit(p: string, f: string, s: FormatSpec) {
  const bad = validate(s);
  if (bad) throw new Error(bad);
  save("overrides", { ...load("overrides", {}), [`${p}/${f}`]: s });
}
export function resetEdit(p: string, f: string) {
  const o = load<Record<string, FormatSpec>>("overrides", {});
  delete o[`${p}/${f}`];
  save("overrides", o);
}
export async function updateFromFeed(url: string): Promise<string> {
  if (!url.startsWith("https://")) throw new Error("The address must start with https://.");
  const next = parseFile(await native.fetchFeed(url));
  const old = all();
  const changed: string[] = [];
  for (const [pk, p] of Object.entries(next.platforms))
    for (const [fk, f] of Object.entries(p.formats))
      if (!isEdited(pk, fk) && JSON.stringify(old.platforms[pk]?.formats[fk]) !== JSON.stringify(f)) changed.push(`${p.name} ${f.label}`);
  save("feed", next);
  return changed.length ? `Updated ${changed.length}: ${changed.slice(0, 4).join(", ")}${changed.length > 4 ? "…" : ""}` : "Already up to date.";
}
