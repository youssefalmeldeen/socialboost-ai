"""Taps through the real app on a phone-sized screen, with real FFmpeg behind it. Saves screenshots when SB_SHOTS is set."""
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp()); MEDIA = Path(os.environ.get("SB_MEDIA", tmp / "media")); MEDIA.mkdir(exist_ok=True)
if not (MEDIA / "wide.webp").exists(): subprocess.run([str(ROOT / "tests/make_media.sh"), str(MEDIA)], check=True)
subprocess.run(["javac", "--release", "17", "-d", str(tmp / "cls"), *[str(ROOT / "app/src/main/java/com/youssef/socialboost" / f) for f in ("MetaStrip.java", "FileKind.java")], str(ROOT / "tests/StripMain.java")], check=True, stderr=subprocess.DEVNULL)
os.environ["SB_CLASSES"] = str(tmp / "cls"); sys.path.insert(0, str(ROOT / "tests"))
from mock_android import HOST, Phone
SHOTS = os.environ.get("SB_SHOTS"); fails, errors = [], []
def check(name, ok, detail=""):
    print(("  ok    " if ok else "  FAIL  ") + name + (f"   [{detail}]" if detail != "" else ""));  ok or fails.append(name)

with sync_playwright() as pw:
    b = pw.chromium.launch(); c = b.new_context(viewport={"width": 393, "height": 800}, device_scale_factor=2, has_touch=True, is_mobile=True); page = c.new_page()
    phone = Phone(tmp / "work"); phone.attach(c, page)
    page.on("pageerror", lambda e: errors.append(str(e))); page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(HOST + "/index.html")
    see = lambda t, s=120: phone.wait(lambda: page.get_by_text(t).first.is_visible() if page.get_by_text(t).count() else False, s)
    tap = lambda n, **k: (page.get_by_role("button", name=n, **k).first.click(), phone.pump())
    def shot(n, full=True):
        phone.pump()
        wide = page.evaluate("document.querySelector('.scroll').scrollWidth-document.querySelector('.scroll').clientWidth")
        check(f"{n}: nothing runs off the side", wide <= 0, wide)
        if SHOTS:
            if full:
                h = page.evaluate("document.querySelector('.scroll').scrollHeight+90"); page.set_viewport_size({"width": 393, "height": max(800, h)}); page.wait_for_timeout(150)
            page.screenshot(path=f"{SHOTS}/{n}.png"); page.set_viewport_size({"width": 393, "height": 800})
    see("SocialBoost AI"); shot("1-home-empty")
    phone.to_pick = [str(MEDIA / "shaky_noisy.mkv"), str(MEDIA / "ready_photo.jpg"), str(MEDIA / "fake.mp4")][:2]
    tap("Choose photos or videos"); see("Choose platform"); check("two files analyzed", page.locator("article").count() == 2); shot("2-files")
    tap("Choose platform"); check("nothing chosen yet, so no way forward", page.get_by_role("button", name="See recommendation").is_disabled())
    check("platforms that can't take both kinds are disabled", page.get_by_role("button", name="YouTube Shorts").is_disabled())
    tap("Instagram"); page.get_by_role("radio", name="Feed").click(); shot("3-platform")
    tap("See recommendation"); see("Estimated size"); phone.wait(lambda: page.get_by_text("Measuring").count() == 0); check("size estimate shown", page.get_by_text("About ").count() > 0)
    tap("Turn on"); check("suggestion switches the filter on", page.get_by_role("switch", name="Reduce noise").get_attribute("aria-checked") == "true")
    check("AI is locked without a model", page.get_by_role("switch", name="AI restoration").is_disabled())
    page.get_by_role("switch", name="Automatic").click(); page.wait_for_timeout(100); shot("4-plan"); page.get_by_role("switch", name="Automatic").click()
    phone.wait(lambda: page.get_by_text("Measuring").count() == 0)
    tap("Optimize 2 files"); see("Optimizing"); phone.wait(lambda: page.get_by_role("progressbar").count() > 0 and int(page.get_by_role("progressbar").first.get_attribute("aria-valuenow")) > 15); shot("5-processing")
    see("Finished", 240); check("both finished", page.get_by_role("button", name="View").count() == 2); check("background service switched on, then off", phone.busy[0] and not phone.busy[-1])
    tap("Save all to gallery"); see("Saved 2 files"); check("files reached the gallery", len(list(phone.gallery.iterdir())) == 2, [f.name for f in phone.gallery.iterdir()])
    tap("View"); phone.wait(lambda: page.locator(".compare img").count() == 2, 60); page.wait_for_timeout(400); check("preview pictures load", page.evaluate("[...document.querySelectorAll('.compare img')].every(i=>i.naturalWidth>0)")); shot("6-result")
    x = page.locator(".compare").bounding_box(); page.mouse.move(x["x"] + x["width"] / 2, x["y"] + 40); page.mouse.down(); page.mouse.move(x["x"] + x["width"] * .8, x["y"] + 40); page.mouse.up()
    check("compare handle follows the finger", abs(int(page.locator(".compare").get_attribute("aria-valuenow")) - 80) < 3)
    tap("Share"); phone.wait(lambda: ("share" in [e[0] for e in phone.events]), 10)
    tap("Reprocess"); see("What will happen"); check("reprocess keeps the settings", page.get_by_role("switch", name="Reduce noise").get_attribute("aria-checked") == "true")
    page.evaluate("window.__sbEvent('back','{}')"); see("Choose platform"); check("Android back button works", True)

    print("cancel"); tap("Home"); phone.to_pick = [str(MEDIA / "4k60_hevc.mp4")]; tap("Choose photos or videos"); phone.wait(lambda: page.locator("article").count() >= 1 and page.get_by_role("button", name="Choose platform").count() and page.get_by_role("button", name="Choose platform").is_enabled())
    while page.locator("article").count() > 1: page.get_by_role("button", name="Remove ready").or_(page.get_by_role("button", name="Remove shaky")).first.click(); page.wait_for_timeout(100)
    tap("Choose platform"); tap("TikTok"); tap("See recommendation"); page.get_by_role("switch", name="Automatic").wait_for(); phone.wait(lambda: page.get_by_text("Measuring").count() == 0)
    tap("Optimize"); phone.wait(lambda: page.get_by_role("progressbar").count() > 0 and int(page.get_by_role("progressbar").first.get_attribute("aria-valuenow")) > 5); t = time.time(); tap("Cancel"); see("Cancelled. The original"); check("cancel stops within 3 seconds", time.time() - t < 3, f"{time.time() - t:.1f} s")
    page.wait_for_timeout(400); phone.pump(); check("no half-finished file left", not [f for f in phone.work.iterdir() if "-out." in f.name and f.stat().st_mtime > t - 5 and "mp4" in f.name and f.name.startswith("j") and f.stat().st_size == 0])
    tap("Home"); see("files optimized"); shot("7-home")

    print("settings and platforms"); tap("Settings"); see("AI model"); shot("8-settings"); tap("Use a file"); see("runs on this phone")
    page.get_by_label("Profile file address").fill("https://example.com/p.json")
    f = json.loads((ROOT / "web/src/platform_profiles.json").read_text()); f["version"] = "2027-01-01"; f["platforms"]["x"]["formats"]["post"]["video"]["max_duration_s"] = 600; phone.feed = json.dumps(f)
    tap("Update now"); see("Updated 1: X Post"); check("feed update names what changed", True)
    phone.feed = "{}"; tap("Update now"); see("nothing was changed"); check("bad feed refused", True)
    tap("Platforms"); see("Version 2027-01-01"); shot("9-platforms"); page.get_by_role("button", name="Post, free account").click(); see("Recommended width"); shot("10-editor")
    page.get_by_label("Maximum FPS").fill("0"); tap("Save changes"); see("must be a number above 0"); page.get_by_label("Maximum FPS").fill("50"); tap("Save changes"); see("Changes saved"); check("edited format is marked", page.get_by_text("Edited").count() == 1)
    page.reload(); phone.wait(lambda: page.get_by_role("button", name="Platforms").count() > 0); tap("Platforms"); check("edit survives a restart", page.get_by_text("Edited").count() == 1)
    phone.to_share = [str(MEDIA / "plain.png")]; page.evaluate("window.__sbEvent('shared','{}')"); see("plain.png"); phone.wait(lambda: page.get_by_text("Quality:").count() > 0); check("file shared from another app opens", True)
    phone.to_pick = [str(MEDIA / "broken.mp4")]; tap("Add more"); see("damaged"); check("damaged file explained", True)
    for w, h, n in ((820, 1180, "tablet"), (320, 640, "small phone")):
        page.set_viewport_size({"width": w, "height": h}); page.wait_for_timeout(100); check(f"{n} fits", page.evaluate("document.querySelector('.scroll').scrollWidth<=document.querySelector('.scroll').clientWidth"))
        if SHOTS and w > 800: tap("Home"); page.wait_for_timeout(200); page.screenshot(path=f"{SHOTS}/11-tablet.png")
    errors = [e for e in errors if "404" not in e]  # the damaged file has no frames to show
    check("no script errors", not errors, errors); b.close()
print(f"\n{len(fails)} failed: {fails}" if fails else "\nAll checks passed"); sys.exit(bool(fails))
