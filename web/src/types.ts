export type VideoSpec = {
  width: number; height: number; aspect_min: number; aspect_max: number; max_width: number; max_height: number;
  fps_recommended: number; fps_min: number; fps_max: number; bitrate_kbps: Record<string, number>; high_fps_multiplier: number;
  max_bitrate_kbps: number; audio_bitrate_kbps: number; audio_sample_rate: number; codecs: string[]; preferred_codec: "h264" | "hevc";
  containers: string[]; preferred_container: "mp4" | "mov"; max_size_mb: number; min_duration_s: number; max_duration_s: number;
  keyframe_seconds: number; crf: number; hdr: boolean; loudness_lufs: number;
};
export type ImageSpec = {
  width: number; height: number; aspect_min: number; aspect_max: number; max_width: number; max_height: number;
  formats: string[]; preferred_format: string; quality: number; max_size_mb: number;
};
export type FormatSpec = {
  label: string; basis: "official" | "third_party" | "practical" | "custom"; verified_on: string; notes: string; sources: string[];
  video: VideoSpec | null; image: ImageSpec | null;
};
export type Platform = { name: string; formats: Record<string, FormatSpec> };
export type ProfileFile = { schema: 1; version: string; platforms: Record<string, Platform> };

export type Audio = { index: number; codec: string; profile: string; bitrate: number; sample_rate: number; channels: number };
export type Bars = { x: number; y: number; w: number; h: number };
export type Metrics = { sharpness: number; noise: number; blockiness: number; mean: number; low: number; high: number; cast: number };
export type Info = {
  width: number; height: number; size: number;
  // video
  duration: number; fps: number; vfr: boolean; codec: string; index: number; pix_fmt: string; hdr: string | null; space: string; transfer: string; range: string;
  sar: number; rotation: number; interlaced: boolean; bitrate: number; video_bitrate: number; audio: Audio | null;
  // image
  rotated: boolean; alpha: boolean; srgb: boolean; animated: boolean;
  // analysis
  shapeChecked?: boolean; metrics: Metrics | null; bars: Bars | null; focus: [number, number]; levels: [number, number][];
};
export type Assessment = { score: number; grade: string; reasons: string[] };
export type Suggestion = { key: EnhKey; why: string };
export type Media = { id: string; file: string; name: string; type: string; kind: "video" | "image"; info: Info; thumb: string; assessment: Assessment; suggestions: Suggestion[] };

export type EnhKey = "denoise" | "sharpen" | "color" | "stabilize" | "crop_bars" | "loudness" | "audio_enhance" | "ai_enhance";
export type Options = {
  auto: boolean; resolution: "auto" | "720" | "1080" | "1440" | "2160"; fps: "auto" | "24" | "25" | "30" | "50" | "60"; codec: "auto" | "h264" | "hevc";
  crf: number | null; speed: "fast" | "balanced" | "quality"; hdr: "auto" | "keep" | "sdr"; fit: "auto" | "keep" | "blur" | "black" | "crop";
  image_format: "auto" | "jpg" | "png" | "webp"; image_quality: number | null; hardware: boolean; always_encode: boolean; upscale: "off" | "standard" | "ai";
} & Record<EnhKey, boolean>;

export type Step = { kind: "encoding" | "enhancement" | "ai"; name: string; detail: string };
export type Check = { label: string; value: string; limit: string; ok: boolean };
export type Plan = {
  kind: "video" | "image"; mode: "copy" | "encode"; why: string[]; container: string; srcW: number; srcH: number; bars: Bars | null;
  width: number; height: number; innerW: number; innerH: number; pad: "blur" | "black" | null; crop: { w: number; h: number } | null; scale: number;
  ai: boolean; denoise: boolean; sharpen: boolean; color: boolean; steps: Step[]; warnings: string[]; before: Check[]; maxBytes: number;
  // video
  fps: number; codec: string; crf: number; maxrate: number; speed: Options["speed"]; hardware: boolean; gop: number; keepHdr: boolean; tonemap: boolean; stabilize: boolean;
  audio: null | { copy: boolean; kbps: number; rate: number; channels: number; loudness: number | null; enhance: boolean };
  // image
  quality: number;
};
export type Result = { file: string; size: number; width: number; height: number; checks: Check[]; similarity: number | null; notes: string[]; seconds: number; bitrate: number; fps: number; codec: string; quality: string; mime: string; heatIn: number[]; heatOut: number[] };
export type Job = {
  id: string; media: Media; platform: string; format: string; target: string; options: Options; plan: Plan; status: "queued" | "running" | "done" | "failed" | "cancelled";
  stage: string; progress: number; started: number; finished: number; created: number; error: string; result: Result | null; saved: boolean; purged: boolean;
};
