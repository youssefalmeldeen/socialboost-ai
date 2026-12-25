"""Runs real photos and videos through the app's own planning and processing code, then inspects the files it made.

  python3 tests/test_engine.py            (see tests/mock_android.py for what has to be installed)
"""
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp())
MEDIA = Path(os.environ.get("SB_MEDIA", tmp / "media")); MEDIA.mkdir(exist_ok=True)
if not (MEDIA / "wide.webp").exists(): subprocess.run([str(ROOT / "tests/make_media.sh"), str(MEDIA)], check=True)
env = dict(os.environ, OUT=str(tmp / "www"), ENTRY=str(ROOT / "tests/TestEntry.ts"))
subprocess.run(["node", str(ROOT / "web/build.mjs")], env=env, check=True)
subprocess.run(["javac", "--release", "17", "-d", str(tmp / "cls"), *[str(ROOT / "app/src/main/java/com/youssef/socialboost" / f) for f in ("MetaStrip.java", "FileKind.java")], str(ROOT / "tests/StripMain.java")], check=True, stderr=subprocess.DEVNULL)
os.environ.update(SB_WWW=str(tmp / "www"), SB_CLASSES=str(tmp / "cls"))
sys.path.insert(0, str(ROOT / "tests"))
from mock_android import HOST, Phone

fails = []
def check(name, ok, detail=""):
    print(("  ok    " if ok else "  FAIL  ") + name + (f"   [{detail}]" if detail != "" else ""))
    if not ok: fails.append(name)

def ffp(p):
    d = json.loads(subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(p)], capture_output=True, text=True).stdout)
    return next(s for s in d["streams"] if s["codec_type"] == "video"), next((s for s in d["streams"] if s["codec_type"] == "audio"), None), d["format"]
def rgb(p, t=1.0, w=None):
    vf = ["-vf", f"scale={w}:-2"] if w else []
    r = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(t), "-i", str(p), "-frames:v", "1", *vf, "-c:v", "png", "-f", "image2pipe", "-"], capture_output=True).stdout
    import io; return np.asarray(Image.open(io.BytesIO(r)).convert("RGB")).astype(float)

with sync_playwright() as pw:
    b = pw.chromium.launch(); c = b.new_context(); page = c.new_page()
    phone = Phone(tmp / "work", model=True); phone.attach(c, page)
    page.on("pageerror", lambda e: print("PAGE ERROR", e))
    page.goto(HOST + "/index.html")
    k = [0]
    def go(media, target, est=False, **over):
        phone.to_pick = [str(MEDIA / media)]; k[0] += 1
        page.evaluate("([k,t,o,e])=>{window['r'+k]=null;T.go(t,o,e).then(x=>window['r'+k]={v:x},x=>window['r'+k]={e:x.message})}", [k[0], target, over, est])
        phone.wait(lambda: page.evaluate(f"window.r{k[0]}!==null"), 400)
        r = page.evaluate(f"window.r{k[0]}")
        if "e" in r: return r["e"]
        v = r["v"]; v["path"] = phone.work / v["r"]["file"]; return v
    def run(media, target, **kw):
        print(f"\n{media} -> {target} {({x: y for x, y in kw.items() if x != 'est'}) or ''}")
        r = go(media, target, **kw)
        if isinstance(r, str): check("processed", False, r); return None
        for w in r["plan"]["warnings"]: print("        note:", w)
        return r

    r = run("big_1080p.mp4", "instagram/reels", est=True)
    if r:
        v, a, f = ffp(r["path"]); raw = r["path"].read_bytes()
        check("landscape clip keeps its shape", (v["width"], v["height"]) == (1920, 1080), (v["width"], v["height"]))
        check("H.264 High, 4:2:0, tagged BT.709", v["codec_name"] == "h264" and v["profile"] == "High" and v["pix_fmt"] == "yuv420p" and v.get("color_space") == "bt709")
        check("smaller than the original", r["r"]["size"] < r["info"]["size"], f"{r['info']['size']} to {r['r']['size']}")
        check("size estimate within 35%", abs(r["est"] / r["r"]["size"] - 1) < .35, f"{r['est'] / r['r']['size']:.2f}x")
        check("similarity measured, above 0.97", (r["r"]["similarity"] or 0) > .97, r["r"]["similarity"])
        check("original sound copied", r["plan"]["audio"]["copy"] or a["codec_name"] == "aac")
        check("sound and picture stay in sync", abs(float(a["start_time"]) - float(v["start_time"])) < .03 and abs(float(a["duration"]) - float(v["duration"])) < .08, f"{a['duration']} / {v['duration']}")
        check("index at the front of the file", raw.find(b"moov") < raw.find(b"mdat"))
        check("location removed", b"30.0444" not in raw and "location" not in str(f.get("tags", {})))
        check("all limits met", all(x["ok"] for x in r["r"]["checks"]), [x["label"] for x in r["r"]["checks"] if not x["ok"]])
        check("bitrate map has data", len(r["r"]["heatOut"]) == 48 and sum(r["r"]["heatOut"]) > 0)
        ks = subprocess.run(["ffprobe", "-v", "error", "-skip_frame", "nokey", "-select_streams", "v", "-show_entries", "frame=pts_time", "-of", "csv=p=0", str(r["path"])], capture_output=True, text=True).stdout.replace(",", "").split()
        check("keyframe at least every 2 s", max(np.diff([float(x) for x in ks])) <= 2.05)

    r = run("ready_reel.mp4", "instagram/reels")
    if r:
        md5 = lambda p: subprocess.run(["ffmpeg", "-v", "error", "-i", str(p), "-map", "0:v", "-c", "copy", "-bsf:v", "h264_mp4toannexb", "-f", "md5", "-"], capture_output=True, text=True).stdout
        check("file that already fits is copied, not re-encoded", r["plan"]["mode"] == "copy", r["plan"]["why"])
        check("video data identical", md5(r["path"]) == md5(MEDIA / "ready_reel.mp4"))

    r = run("4k60_hevc.mp4", "instagram/reels")
    if r: v, *_ = ffp(r["path"]); check("4K60 H.265 to 1080p60 H.264", (v["height"], v["codec_name"], v["avg_frame_rate"]) == (1080, "h264", "60/1"), (v["width"], v["height"], v["codec_name"], v["avg_frame_rate"]))
    r = run("4k60_hevc.mp4", "youtube/standard")
    if r: check("YouTube keeps 4K", r["r"]["height"] == 2160 and all(x["ok"] for x in r["r"]["checks"]), r["plan"]["mode"])
    r = run("big_1080p.mp4", "youtube_shorts/short")
    if r: check("wide clip padded to square so it counts as a Short", r["r"]["width"] == r["r"]["height"] and r["plan"]["pad"] == "blur", (r["r"]["width"], r["r"]["height"]))
    r = run("big_1080p.mp4", "instagram/feed")
    if r: check("landscape clip isn't shrunk for the feed", r["r"]["width"] == 1920, (r["r"]["width"], r["r"]["height"]))
    r = run("big_1080p.mp4", "facebook/reels", auto=False, fit="crop")
    if r: check("crop to 9:16", abs(r["r"]["width"] / r["r"]["height"] - .5625) < .005, (r["r"]["width"], r["r"]["height"]))
    r = run("big_1080p.mp4", "tiktok/video", auto=False, fit="black", fps="24", codec="hevc", speed="fast", crf=26)
    if r: v, *_ = ffp(r["path"]); check("manual settings obeyed", (v["codec_name"], v["codec_tag_string"], v["avg_frame_rate"], v["width"], v["height"]) == ("hevc", "hvc1", "24/1", 1080, 1920), (v["codec_name"], v["codec_tag_string"], v["avg_frame_rate"], v["width"], v["height"]))
    r = run("rotated.mov", "tiktok/video", always_encode=True, auto=False)
    if r: v, *_ = ffp(r["path"]); check("phone rotation applied to pixels", (v["width"], v["height"]) == (720, 1280) and not v.get("side_data_list"), (v["width"], v["height"]))
    for hidden in (True, False):
        phone.hide_rotation = hidden
        for target in ("whatsapp/status", "instagram/reels", "x/post"):
            r = run("portrait_circle.mov", target)
            if r:
                im = rgb(r["path"]); w = im[..., 0] > 150; ys, xs = np.where(w); h, wd = im.shape[:2]
                check(f"portrait phone clip isn't stretched (rotation {'missing' if hidden else 'given'})", h > wd and abs((xs.max() - xs.min()) / (ys.max() - ys.min()) - 1) < .03, (wd, h, round((xs.max() - xs.min()) / (ys.max() - ys.min()), 3)))
    phone.hide_rotation = False
    r = run("bars.mp4", "x/post_premium", crop_bars=True)
    if r: check("black bars found and removed", r["info"]["bars"] and (r["r"]["width"], r["r"]["height"]) == (1920, 800), (r["info"]["bars"], r["r"]["height"]))
    r = run("hdr10.mov", "instagram/reels")
    if r:
        v, *_ = ffp(r["path"]); check("HDR10 becomes tagged SDR", v["pix_fmt"] == "yuv420p" and v.get("color_transfer") == "bt709")
        check("tone-mapped picture isn't black, flat or washed out", 40 < rgb(r["path"]).mean() < 200 and rgb(r["path"]).std() > 35, f"{rgb(r['path']).mean():.0f}/{rgb(r['path']).std():.0f}")
    r = run("hdr10.mov", "youtube/standard", always_encode=True, auto=False)
    if r: v, *_ = ffp(r["path"]); check("HDR kept for YouTube", v["codec_name"] == "hevc" and v["pix_fmt"] == "yuv420p10le" and v.get("color_transfer") == "smpte2084" and v.get("color_primaries") == "bt2020", (v["pix_fmt"], v.get("color_transfer")))
    r = run("small_15fps.webm", "facebook/feed", loudness=True, audio_enhance=True)
    if r:
        v, a, _ = ffp(r["path"]); check("VP9 at 15 FPS to H.264 at 30, not enlarged", (v["codec_name"], v["avg_frame_rate"], v["height"]) == ("h264", "30/1", 360), (v["avg_frame_rate"], v["height"]))
        check("low resolution is flagged", any("smaller" in w for w in r["plan"]["warnings"]))
        l = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(r["path"]), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
        i = float(l.split("Integrated loudness")[1].split("I:")[1].split("LUFS")[0]); check("quiet sound brought close to -14 LUFS or the safe gain limit", -20 < i < -12, i)
    r = run("small_15fps.webm", "instagram/reels", upscale="standard")
    if r: check("enlarged only when asked", r["r"]["height"] == 1080, (r["r"]["width"], r["r"]["height"]))
    r = run("shaky_noisy.mkv", "snapchat/spotlight", stabilize=True, denoise=True, sharpen=True, color=True)
    if r:
        check("noise measured and denoise suggested", r["info"]["metrics"]["noise"] > 3 and any(s["key"] == "denoise" for s in r["suggestions"]), r["info"]["metrics"])
        check("four filters together", all(x["ok"] for x in r["r"]["checks"] if x["label"] != "Length"), [x["label"] for x in r["r"]["checks"] if not x["ok"]])
        check("progress never goes backwards", all(y[1] >= x[1] - 1e-6 for x, y in zip(r["stages"], r["stages"][1:])))
    r = run("colours.mp4", "whatsapp/chat_hd")
    if r: d = np.abs(rgb(MEDIA / "colours.mp4", w=1280)[40:360:20, 40:1240:40] - rgb(r["path"])[40:360:20, 40:1240:40]); check("colours unchanged", np.median(d) < 3, f"median error {np.median(d):.1f}")
    r = run("colours.mp4", "whatsapp/chat_hd", color=True, sharpen=True)
    if r: d = np.abs(rgb(MEDIA / "colours.mp4", w=1280)[40:360:20, 40:1240:40] - rgb(r["path"])[40:360:20, 40:1240:40]); check("colour correction stays gentle", np.median(d) < 28, f"median change {np.median(d):.1f}")
    r = run("small_15fps.webm", "tiktok/video", ai_enhance=True)
    if r: v, a, _ = ffp(r["path"]); check("AI frame path keeps length and sound", abs(float(v["duration"]) - 4) < .15 and a is not None, v["duration"])
    r = run("big_1080p.mp4", "tiktok/video", auto=False, hardware=True)
    if r: check("falls back when the hardware encoder fails", any("hardware encoder" in n for n in r["r"]["notes"]), r["r"]["notes"])

    print("\nsize limit")
    page.evaluate("()=>{const s=structuredClone(T.profiles.spec('whatsapp','chat_hd'));s.video.max_size_mb=0.5;T.profiles.saveEdit('whatsapp','chat_hd',s)}")
    r = run("big_1080p.mp4", "whatsapp/chat_hd")
    if r: check("stays under a very small limit", r["r"]["size"] <= .5 * 1048576, r["r"]["size"])
    page.evaluate("()=>T.profiles.resetEdit('whatsapp','chat_hd')")
    bad = page.evaluate("()=>{const s=structuredClone(T.profiles.spec('x','post'));s.video.crf='<img>';try{T.profiles.saveEdit('x','post',s);return 'saved'}catch(e){return e.message}}")
    check("invalid profile edits refused", bad != "saved", bad)
    check("invalid feed refused", page.evaluate("()=>{try{T.profiles.parseFile('{\"schema\":1,\"version\":\"9\",\"platforms\":{\"x\":{\"name\":\"X\",\"formats\":{\"a\":{}}}}}');return 'ok'}catch(e){return e.message}}") != "ok")

    r = run("photo_rotated_gps.jpg", "instagram/feed")
    if r:
        im = Image.open(r["path"]); check("photo upright, 3:4 padded to 4:5, within 1440 px", im.height > im.width and im.width <= 1440 and abs(im.width / im.height - .8) < .01, im.size)
        check("no EXIF left", not im.getexif() and b"SecretCam" not in r["path"].read_bytes())
    r = run("ready_photo.jpg", "instagram/feed")
    if r:
        x, y = np.asarray(Image.open(r["path"])), np.asarray(Image.open(MEDIA / "ready_photo.jpg")); raw = r["path"].read_bytes()
        check("photo that fits keeps identical pixels", r["plan"]["mode"] == "copy" and np.array_equal(x, y))
        check("camera, comment and motion-photo data removed", b"Secret" not in raw)
    r = run("plain.png", "x/post", denoise=True, sharpen=True, color=True)
    if r: check("opaque PNG becomes JPG", Image.open(r["path"]).format == "JPEG", r["r"]["quality"])
    r = run("logo_alpha.png", "telegram/file")
    if r: check("transparent PNG keeps transparency", Image.open(r["path"]).convert("RGBA").getpixel((5, 5))[3] == 0, r["plan"]["mode"])
    r = run("logo_alpha.png", "instagram/stories")
    if r: check("transparency becomes white for JPG", min(Image.open(r["path"]).getpixel((5, 5))) > 245)
    r = run("wide.webp", "instagram/feed")
    if r: im = Image.open(r["path"]); check("3:1 photo padded to 1.91:1", abs(im.width / im.height - 1.91) < .02, im.size)
    r = run("wide.webp", "telegram/file")
    if r: raw = r["path"].read_bytes(); check("WEBP copied with metadata removed", r["plan"]["mode"] == "copy" and b"SecretCam" not in raw and Image.open(r["path"]).size == (2400, 800))
    r = run("photo_rotated_gps.jpg", "tiktok/video", ai_enhance=True, auto=False, fit="crop")
    if r: im = Image.open(r["path"]); check("AI photo path with crop", im.size == (1080, 1920), im.size)
    page.evaluate("()=>{const s=structuredClone(T.profiles.spec('x','post'));s.image.max_size_mb=0.15;T.profiles.saveEdit('x','post',s)}")
    r = run("plain.png", "x/post")
    if r: check("photo quality lowered to fit the limit", r["r"]["size"] <= .15 * 1048576 and r["r"]["notes"], r["r"]["notes"])

    print("\nbad input")
    for m, t in (("broken.mp4", "tiktok/video"), ("fake.mp4", "tiktok/video"), ("ready_photo.jpg", "youtube/standard"), ("bars.mp4", "youtube/thumbnail")):
        e = go(m, t); check(f"{m} on {t} gives a clear message", isinstance(e, str) and "/" not in e, e if isinstance(e, str) else "no error")
    left = [f.name for f in phone.work.iterdir() if not any(s in f.name for s in ("-out.", "-thumb.")) and not f.name.startswith("m")]
    check("temporary files cleaned up", not left, left)
    b.close()
print(f"\n{len(fails)} failed" if fails else "\nAll checks passed"); [print(" -", f) for f in fails]
sys.exit(bool(fails))
