/** Everything the web layer can ask Android to do goes through this one file. */
type Reply = { ok: boolean; data?: any; error?: string };
declare global {
  interface Window {
    SBNative?: { call(id: string, method: string, json: string): void };
    __sbReply?: (id: string, json: string) => void;
    __sbEvent?: (name: string, json: string) => void;
  }
}

const waiting = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const listeners = new Map<string, Set<(d: any) => void>>();
let seq = 0;

window.__sbReply = (id, json) => {
  const w = waiting.get(id);
  if (!w) return;
  waiting.delete(id);
  const r: Reply = JSON.parse(json);
  r.ok ? w.resolve(r.data) : w.reject(new Error(r.error || "Something went wrong on the phone."));
};
window.__sbEvent = (name, json) => listeners.get(name)?.forEach((f) => f(JSON.parse(json)));

export function on(name: string, f: (d: any) => void): () => void {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name)!.add(f);
  return () => void listeners.get(name)!.delete(f);
}

function call<T = any>(method: string, args: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!window.SBNative) return reject(new Error("This page only works inside the SocialBoost AI app."));
    const id = String(++seq);
    waiting.set(id, { resolve, reject });
    window.SBNative.call(id, method, JSON.stringify(args));
  });
}

export type Picked = { file: string; name: string; size: number; type: string };
export type ModelInfo = { name: string; size: number } | null;

export const native = {
  info: () => call<{ version: string; android: number; ffmpeg: string | null; model: ModelInfo }>("info"),
  pick: () => call<Picked[]>("pick"),
  shared: () => call<Picked[]>("shared"),
  /** {w}/ in any argument is replaced with the app's private work folder. */
  ffmpeg: (args: string[], tag = "", duration = 0) => call<{ code: number; log: string }>("ffmpeg", { args, tag, duration }),
  ffprobe: (args: string[]) => call<string>("ffprobe", { args }),
  cancel: () => call("cancel"),
  read: (file: string) => call<string>("read", { file }),
  size: (file: string) => call<number>("size", { file }),
  remove: (files: string[]) => call("remove", { files }),
  list: () => call<{ file: string; modified: number; size: number }[]>("list"),
  imageInfo: (file: string) => call<{ width: number; height: number; rotated: boolean; alpha: boolean; srgb: boolean; animated: boolean }>("imageInfo", { file }),
  decode: (file: string, out: string, flatten: boolean, maxSide = 0) => call<{ width: number; height: number }>("decode", { file, out, flatten, maxSide }),
  encode: (file: string, out: string, format: string, quality: number, maxBytes: number) => call<{ size: number; quality: number }>("encode", { file, out, format, quality, maxBytes }),
  strip: (file: string, out: string, type: string) => call<number>("strip", { file, out, type }),
  ai: (file: string, out: string, width: number, height: number, tag = "") => call("ai", { file, out, width, height, tag }),
  importModel: () => call<ModelInfo>("importModel"),
  downloadModel: () => call<ModelInfo>("downloadModel"),
  removeModel: () => call("removeModel"),
  save: (file: string, name: string, mime: string) => call<string>("save", { file, name, mime }),
  share: (file: string, name: string, mime: string) => call("share", { file, name, mime }),
  view: (file: string, mime: string) => call("view", { file, mime }),
  fetchFeed: (url: string) => call<string>("fetchFeed", { url }),
  openLink: (url: string) => call("openLink", { url }),
  exit: () => call("exit"),
  busy: (on: boolean, text = "", percent = 0) => call("busy", { on, text, percent }),
};

export const fileUrl = (file: string) => `/work/${encodeURIComponent(file)}`;
