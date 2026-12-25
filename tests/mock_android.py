"""Stands in for the Android side so the real web app and its real FFmpeg commands can be tested on a computer.

Needs: python3, playwright + chromium, pillow, numpy, and ffmpeg/ffprobe with x264, x265, zimg and vid.stab.
"""
import io, json, os, re, shutil, subprocess, threading, time, uuid
from pathlib import Path
from PIL import Image, ImageCms, ImageOps

ROOT = Path(__file__).resolve().parents[1]
WWW = Path(os.environ.get("SB_WWW", ROOT / "app/src/main/assets/www"))
HOST = "https://app.socialboost.invalid"


def sniff(p: Path) -> str:
    h = p.read_bytes()[:400]
    if h[:3] == b"\xff\xd8\xff": return "jpg"
    if h[:4] == b"\x89PNG": return "png"
    if h[8:12] == b"WEBP": return "webp"
    if h[4:8] == b"ftyp": return "mov" if h[8:12] == b"qt  " else "mp4"
    if h[:4] == b"\x1aE\xdf\xa3": return "webm" if b"webm" in h[:64] else "mkv"
    raise ValueError("This isn't a supported photo or video.")


class Phone:
    hide_rotation = False

    def __init__(self, work: Path, model=False):
        self.work, self.to_pick, self.to_share, self.proc, self.stop = work, [], [], None, False
        self.gallery = work.parent / "gallery"
        self.gallery.mkdir(parents=True, exist_ok=True)
        work.mkdir(parents=True, exist_ok=True)
        self.model = {"name": "test-model.onnx", "size": 4600000} if model else None
        self.commands, self.busy, self.events, self.replies, self.lock = [], [], [], [], threading.Lock()

    def attach(self, context, page):
        page.expose_function("__call", lambda i, m, j: threading.Thread(target=self._handle, args=(i, m, json.loads(j)), daemon=True).start())
        page.add_init_script("window.SBNative={call:(i,m,j)=>{window.__call(i,m,j)}}")
        context.route("**/*", self._route)
        self.page = page

    def pump(self):
        """Deliver replies. Playwright may only be used from the main thread."""
        with self.lock:
            out, self.replies = self.replies, []
        for fn, a, b in out:
            self.page.evaluate("([f,a,b])=>window[f]&&window[f](a,b)", [fn, a, b])

    def wait(self, cond, timeout=180):
        end = time.time() + timeout
        while time.time() < end:
            self.pump()
            if cond(): return
            self.page.wait_for_timeout(60)
        raise TimeoutError(self.page.inner_text("body")[:1500])

    def _send(self, *a):
        with self.lock: self.replies.append(a)

    def _route(self, route):
        u = route.request.url
        if not u.startswith(HOST): return route.abort()
        path = u[len(HOST):].split("?")[0]
        f = self.work / path[6:] if path.startswith("/work/") else WWW / path[1:]
        if not f.is_file(): return route.fulfill(status=404, body="")
        t = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(f.suffix, "application/octet-stream")
        route.fulfill(status=200, body=f.read_bytes(), content_type=t)

    def _handle(self, i, m, a):
        try: r = {"ok": True, "data": getattr(self, "do_" + m)(a)}
        except Exception as e: r = {"ok": False, "error": str(e)}
        self._send("__sbReply", i, json.dumps(r))

    def _in(self, name):
        assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,120}", name), name
        return self.work / name

    def _import(self, paths):
        r = []
        for p in paths:
            t = sniff(Path(p)); n = "m" + uuid.uuid4().hex[:12] + "." + t
            shutil.copy(p, self.work / n)
            r.append({"file": n, "name": Path(p).name, "size": os.path.getsize(p), "type": t})
        return r

    def do_info(self, a): return {"version": "test", "android": 34, "ffmpeg": "6.1", "model": self.model}
    def do_pick(self, a): r, self.to_pick = self.to_pick, []; return self._import(r)
    def do_shared(self, a): r, self.to_share = self.to_share, []; return self._import(r)
    def _args(self, a): return [x.replace("{w}/", f"{self.work}/") for x in a["args"]]

    def do_ffmpeg(self, a):
        args = self._args(a); self.commands.append(args); self.stop = False
        prog = self.work / f"progress-{uuid.uuid4().hex}.txt"
        track = a.get("tag") and a.get("duration")
        self.proc = subprocess.Popen(["ffmpeg", *(["-progress", str(prog)] if track else []), *args], stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
        def watch():
            while self.proc.poll() is None:
                time.sleep(.15)
                if track and prog.exists():
                    t = re.findall(r"out_time_us=(\d+)", prog.read_text())
                    if t: self._send("__sbEvent", "progress", json.dumps({"tag": a["tag"], "value": min(1, int(t[-1]) / 1e6 / a["duration"])}))
        threading.Thread(target=watch, daemon=True).start()
        err = self.proc.communicate()[1].decode(errors="replace")
        prog.unlink(missing_ok=True)
        if self.proc.returncode and not self.stop: print("FFMPEG FAILED", " ".join(args), "\n", err[-1500:])
        return {"code": self.proc.returncode, "log": err[-4000:]}

    def do_ffprobe(self, a):
        out = self.work / f"probe-{uuid.uuid4().hex}.txt"
        r = subprocess.run(["ffprobe", *self._args(a), "-o", str(out)], capture_output=True, text=True)
        if r.returncode: raise RuntimeError("This video can't be read. It may be damaged or incomplete.")
        t = out.read_text(); out.unlink()
        # The FFmpeg library on the phone can leave the rotation out, so tests can do the same.
        return re.sub(r'"rotation": *-?\d+', '"other": 0', t) if self.hide_rotation else t

    def do_cancel(self, a):
        self.stop = True
        if self.proc and self.proc.poll() is None: self.proc.kill()
    def do_read(self, a): return self._in(a["file"]).read_text()
    def do_size(self, a): p = self._in(a["file"]); return p.stat().st_size if p.exists() else 0
    def do_remove(self, a): [self._in(f).unlink(missing_ok=True) for f in a["files"]]
    def do_list(self, a): return [{"file": f.name, "modified": f.stat().st_mtime * 1000, "size": f.stat().st_size} for f in self.work.iterdir()]

    def _open(self, p):
        im = Image.open(p); icc = im.info.get("icc_profile"); srgb = True
        if icc:
            prof = ImageCms.ImageCmsProfile(io.BytesIO(icc)); srgb = "srgb" in ImageCms.getProfileDescription(prof).lower()
            if not srgb: im = ImageCms.profileToProfile(im, prof, ImageCms.createProfile("sRGB"), outputMode="RGB")
        rot = im.getexif().get(274, 1)
        return ImageOps.exif_transpose(im), srgb, rot != 1

    def do_imageInfo(self, a):
        p = self._in(a["file"]); im, srgb, rot = self._open(p)
        alpha = "A" in im.mode and im.getchannel("A").getextrema()[0] < 250
        return {"width": im.width, "height": im.height, "rotated": rot, "alpha": alpha, "srgb": srgb, "animated": False}
    def do_decode(self, a):
        im, _, _ = self._open(self._in(a["file"])); im = im.convert("RGBA" if "A" in im.mode else "RGB")
        if a["flatten"] and im.mode == "RGBA": bg = Image.new("RGB", im.size, "white"); bg.paste(im, mask=im.getchannel("A")); im = bg
        if a.get("maxSide"): im.thumbnail((a["maxSide"],) * 2, Image.LANCZOS)
        im.save(self._in(a["out"]), quality=95); return {"width": im.width, "height": im.height}
    def do_encode(self, a):
        im = Image.open(self._in(a["file"])); fmt = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP"}[a["format"]]
        if fmt == "JPEG": im = im.convert("RGB")
        for q in range(a["quality"], 39, -1):
            b = io.BytesIO(); im.save(b, fmt, quality=q)
            if b.tell() <= a["maxBytes"]: self._in(a["out"]).write_bytes(b.getvalue()); return {"size": b.tell(), "quality": q}
            if fmt == "PNG": raise RuntimeError("As PNG this photo is over the size limit. Choose JPG in the settings.")
        raise RuntimeError("too big")
    def do_strip(self, a):
        """Uses the app's real Java code when it has been compiled (SB_CLASSES), so that code is tested too."""
        src, out = self._in(a["file"]), self._in(a["out"])
        subprocess.run(["java", "-cp", os.environ["SB_CLASSES"], "com.youssef.socialboost.StripMain", str(src), str(out), a["type"]], check=True, capture_output=True)
        return out.stat().st_size
    def do_ai(self, a):
        im = Image.open(self._in(a["file"])).convert("RGB"); time.sleep(.01)
        im.resize((a["width"], a["height"]), Image.LANCZOS).save(self._in(a["out"]))
        self._send("__sbEvent", "progress", json.dumps({"tag": a["tag"], "value": 1}))
    def do_importModel(self, a): self.model = {"name": "test-model.onnx", "size": 4600000}; return self.model
    do_downloadModel = do_importModel
    def do_removeModel(self, a): self.model = None
    def do_save(self, a): shutil.copy(self._in(a["file"]), self.gallery / a["name"]); return "Movies/SocialBoost" if a["mime"].startswith("video") else "Pictures/SocialBoost"
    def do_share(self, a): self.events.append(("share", a["name"]))
    def do_view(self, a): self.events.append(("view", a["file"]))
    def do_openLink(self, a): self.events.append(("link", a["url"]))
    def do_fetchFeed(self, a): return self.feed
    def do_busy(self, a): self.busy.append(a["on"])
    def do_exit(self, a): self.events.append(("exit", ""))
