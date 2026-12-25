# SocialBoost AI

An Android app that prepares photos and videos for Instagram, TikTok, Facebook, YouTube, YouTube Shorts, Snapchat, WhatsApp, X, LinkedIn and Telegram before those platforms compress them. All processing happens on the phone.

Needs Android 10 or later on a 64-bit ARM phone, with an up-to-date Android System WebView.

## Get the APK

1. Unzip the project on your PC and run `push-to-github.bat`. It opens the page to create an empty repository, then pushes.
2. Open the **Actions** tab on GitHub and wait for **Build APK** to turn green.
3. On your phone, open the repository's **Releases** page and download `SocialBoost-AI.apk`.
4. Open the file. Android asks once to allow installs from your browser.

Every push to `main` builds a new version. It installs over the old one and keeps your history.

Without the script:

```
git init
git add -A
git commit -m "SocialBoost AI"
git branch -M main
git remote add origin https://github.com/youssefalmeldeen/socialboost-ai.git
git push -u origin main
```

## What it does

- Reads the real resolution, frame rate, codec, bitrate, HDR, noise, sharpness and black bars of each file.
- Recommends settings from the chosen platform's profile, with a size estimate measured by encoding short samples.
- Copies files that already fit without re-encoding. Photos keep identical pixels.
- Never enlarges, crops or stretches unless you ask. Shapes a platform refuses are padded.
- Converts HDR to SDR where needed and keeps HDR for YouTube.
- Removes location, camera and author data.
- Processes several files in a queue that continues with the screen off.
- Shows a before/after comparison, bitrate over time, and a check against every listed limit.

You can also share files to it straight from the gallery.

## Which parts are AI

| Feature | Method |
|---|---|
| AI restoration, AI upscaling | A neural network (ONNX) on the phone. Needs a model file. |
| Analysis and recommendations | Measurements and rules. Not AI. |
| Noise, sharpening, colour, stabilization, audio | Standard FFmpeg filters. Not AI. |

Add the model in **Settings**. "Download model" gets Real-ESRGAN General x4v3 (4.6 MB, BSD-3-Clause) from a third-party ONNX conversion on [Hugging Face](https://huggingface.co/jonathanst29/tinier-upscale-models). "Use a file" accepts any model that takes float32 RGB `[1,3,H,W]` in 0..1 with free H and W, and returns the same picture enlarged.

The model runs on the CPU. Photos take from seconds to minutes. Video is limited to 300 frames and can take an hour or more. AI adds plausible detail; it doesn't recover lost detail.

No paid API is used.

## Platform specifications

They live in `web/src/platform_profiles.json` and can be edited in the app under **Platforms**. Each format says whether its numbers come from official documentation, a third party, or are a practical choice, with links and the date checked.

Platforms don't publish a common feed of their limits, so automatic updates need a file you host. Copy `platform_profiles.json`, edit it, and put its raw GitHub address in **Settings**. The app validates the file before using it.

## Privacy and security

- The app uses the internet only for the model download and your profile file. The web interface itself has no network access.
- File types are recognised from content, and FFmpeg may open only local files.
- Originals are copied in and never written to. Working copies are deleted after the time set in Settings.

`app/personal.keystore` and its password are in this repository so that updates install over each other. Anyone with a copy can sign an APK that installs over yours, so keep the repository private or replace the key. Make your own before publishing on Google Play.

## Change the code

The interface in `web/` is already built into `app/src/main/assets/www`, so GitHub needs no Node. After changing it:

```
cd web
npm install
npm run check
npm run build
```

To build the APK on a PC, open the folder in Android Studio.

`tests/test_engine.py` runs generated photos and videos through the app's processing code, and `tests/test_app.py` taps through the screens. Both run on a computer with FFmpeg, Java, Python and Playwright. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Troubleshooting

- **Build fails on "Check that FFmpeg…":** the FFmpeg library changed. The log names the missing part.
- **"App not installed":** an older copy signed with another key is on the phone. Uninstall it first.
- **Encoding is slow:** turn off Automatic, then choose the Fast speed or the hardware encoder.

## License

GPL-3.0, because the bundled FFmpeg build includes x264 and x265.
