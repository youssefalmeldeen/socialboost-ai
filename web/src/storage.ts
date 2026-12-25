export function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem("sb." + key);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch { return fallback; }
}
export function save(key: string, value: unknown) {
  try { localStorage.setItem("sb." + key, JSON.stringify(value)); } catch (e) { console.warn("Could not save", key, e); }
}
export type Settings = { retention: number; autosave: boolean; feedUrl: string; feedAuto: boolean; feedLast: number };
export const defaults: Settings = { retention: 24, autosave: false, feedUrl: "", feedAuto: false, feedLast: 0 };
export const settings = (): Settings => ({ ...defaults, ...load("settings", {}) });
