import React, { useEffect, useRef, useState } from "react";
import { FaFacebook, FaInstagram, FaLinkedin, FaSnapchat, FaTelegram, FaTiktok, FaWhatsapp, FaXTwitter, FaYoutube } from "react-icons/fa6";
import { SiYoutubeshorts } from "react-icons/si";
import { LuChevronLeft, LuGlobe, LuMoveHorizontal } from "react-icons/lu";

const LOGOS: Record<string, any> = { instagram: FaInstagram, tiktok: FaTiktok, facebook: FaFacebook, youtube: FaYoutube, youtube_shorts: SiYoutubeshorts, snapchat: FaSnapchat, whatsapp: FaWhatsapp, x: FaXTwitter, linkedin: FaLinkedin, telegram: FaTelegram };
export function Logo({ id, size = 22 }: { id: string; size?: number }) { const I = LOGOS[id] || LuGlobe; return <I size={size} aria-hidden />; }

export function Header({ title, back, children }: { title: string; back?: () => void; children?: any }) {
  return (
    <div className="flex items-center gap-2 mb-5 min-h-11">
      {back && <button aria-label="Back" className="-ml-3 size-11 grid place-items-center" onClick={back}><LuChevronLeft size={26} /></button>}
      <h1 className="text-[27px] flex-1">{title}</h1>
      {children}
    </div>
  );
}
export function Switch({ on, set, label, note, disabled, tag }: { on: boolean; set: (v: boolean) => void; label: string; note?: string; disabled?: boolean; tag?: any }) {
  return (
    <div className={"flex items-center gap-4 py-3 " + (disabled ? "opacity-50" : "")} onClick={() => !disabled && set(!on)}>
      <div className="flex-1 min-w-0"><div className="font-medium flex items-center gap-2 flex-wrap">{label}{tag}</div>{note && <div className="text-mute text-[13px]">{note}</div>}</div>
      <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="switch" onClick={(e: any) => { e.stopPropagation(); set(!on); }} />
    </div>
  );
}
export function Choice({ label, value, set, options }: { label: string; value: string; set: (v: any) => void; options: [string, string][] }) {
  return <label className="block"><span className="text-mute text-[13px] block mb-1">{label}</span><select value={value} onChange={(e: any) => set(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
}
/** The signature element: a thermal bar. Width is progress, or each slice is real bitrate over time. */
export function Progress({ value }: { value: number }) {
  return <div className="h-2 rounded-full bg-raise overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}><div className="heat h-full" style={{ width: "100%", clipPath: `inset(0 ${100 - value * 100}% 0 0)`, transition: "clip-path .4s linear" }} /></div>;
}
const RAMP = [[42, 26, 99], [122, 53, 160], [216, 67, 124], [245, 133, 63], [255, 224, 138]];
const ramp = (t: number) => { const x = Math.min(0.9999, Math.max(0, t)) * 4, i = Math.floor(x), f = x - i; return `rgb(${RAMP[i].map((c, k) => Math.round(c + (RAMP[i + 1][k] - c) * f)).join(",")})`; };
export function HeatStrip({ data, max }: { data: number[]; max: number }) {
  return <div className="flex h-9 rounded-sm overflow-hidden" role="img" aria-label={`Bitrate over time, peak ${(Math.max(...data) / 1000).toFixed(1)} megabits per second`}>{data.map((v, i) => <div key={i} className="flex-1" style={{ background: ramp(Math.sqrt(v / Math.max(1, max))) }} />)}</div>;
}
export function Compare({ before, after, ratio }: { before: string; after: string; ratio: number }) {
  const [x, setX] = useState(50), box = useRef<HTMLDivElement>(null), drag = useRef(false);
  const move = (e: any) => { const r = box.current!.getBoundingClientRect(); setX(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))); };
  return (
    <div>
      <div ref={box} className="compare mx-auto" style={{ aspectRatio: String(ratio), maxHeight: "58vh", maxWidth: `calc(58vh * ${ratio})` }} role="slider" tabIndex={0} aria-label="Compare original and optimized" aria-valuenow={Math.round(x)} aria-valuemin={0} aria-valuemax={100}
        onKeyDown={(e: any) => { if (e.key === "ArrowLeft") setX(Math.max(0, x - 5)); if (e.key === "ArrowRight") setX(Math.min(100, x + 5)); }}
        onPointerDown={(e: any) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); move(e); }} onPointerMove={(e: any) => drag.current && move(e)} onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)}>
        <img src={after} alt="Optimized" /><img src={before} alt="Original" style={{ clipPath: `inset(0 ${100 - x}% 0 0)` }} />
        <div className="line" style={{ left: `${x}%` }}><div className="knob"><LuMoveHorizontal size={20} /></div></div>
      </div>
      <div className="flex justify-between text-[13px] text-mute mt-2"><span>Original</span><span>Optimized</span></div>
    </div>
  );
}
let push: (m: string) => void = () => {};
export const toast = (m: string) => push(m);
export function Toasts() {
  const [m, set] = useState("");
  useEffect(() => { let t: any; push = (x) => { set(x); clearTimeout(t); t = setTimeout(() => set(""), 4500); }; }, []);
  return m ? <div role="status" className="fixed left-4 right-4 bottom-24 z-50 mx-auto max-w-md bg-text text-ink rounded-lg px-4 py-3 font-medium" onClick={() => set("")}>{m}</div> : null;
}
export const time = (s: number) => {
  const n = Math.max(1, Math.round(s)), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), x = n % 60;
  return [h && `${h} h`, m && `${m} min`, !h && x && `${x} s`].filter(Boolean).join(" ");
};
