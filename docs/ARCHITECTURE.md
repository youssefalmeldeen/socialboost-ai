# Architecture

```
 Screens (React, Tailwind)          web/src/App.tsx, ui.tsx
   |
 Queue, history, cleanup            web/src/jobs.ts
   |
 Analysis -> Planner -> Engine      web/src/analysis.ts, planner.ts, engine.ts
   |            |
   |        Platform profiles       web/src/platform_profiles.json, profiles.ts
   |
 Bridge (one function, JSON)        web/src/native.ts  <->  Bridge.java
   |
 Android                            FFmpeg.java      FFmpegKit
                                    Photos.java      HEIC, JPG, PNG, WEBP
                                    Upscaler.java    ONNX Runtime
                                    MetaStrip.java   lossless metadata removal
                                    WorkService.java background work
```

The original brief asked for a FastAPI server with OpenCV and Pillow. An APK can't rely on a Python server, so the phone does that work: FFmpeg for video and filters, Android's own codecs for photos, and TypeScript for the logic.

## Why the logic is in the web layer

The planner and FFmpeg commands decide the quality of the result. Kept in TypeScript, they run unchanged in a desktop browser against a real FFmpeg, so they can be tested without a phone. The Java side stays small.

## One plan

`makePlan()` returns sizes, codec, bitrate ceiling, filters, steps and warnings. The recommendation screen displays that object and the engine executes it, so they can't disagree. After processing, the finished file is probed again and checked against the same profile.

## Video quality

1. Copy the video stream if it already fits.
2. Otherwise encode with CRF and a bitrate ceiling. The ceiling is the lowest of the platform's table, a margin above the source's own bitrate, and what the file size limit allows.
3. If the size limit starves the picture, lower the resolution.
4. If the file is still over the limit, encode again lower.

## Storage

Media is copied to the app's private `files/work` folder under random names. History, settings and edited profiles are in the WebView's local storage. Backups are off.
