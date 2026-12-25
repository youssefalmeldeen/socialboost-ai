package com.youssef.socialboost;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Log;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The only object the web interface can call. Every method works on plain names inside the app's private work folder. */
public final class Bridge {
    private static final String TAG = "SocialBoost";
    private static final String MODEL_NAME = "realesr-general-x4v3.onnx";
    private static final String MODEL_URL = "https://huggingface.co/jonathanst29/tinier-upscale-models/resolve/main/" + MODEL_NAME;
    private static final long MAX_IMPORT = 8L << 30, MAX_MODEL = 200L << 20;

    interface Handler { Object run(JSONObject a) throws Exception; }

    private final MainActivity app;
    final File work, models;
    private final ExecutorService heavy = Executors.newSingleThreadExecutor(), light = Executors.newFixedThreadPool(3);
    private volatile boolean stop;
    private Upscaler upscaler;

    Bridge(MainActivity app) {
        this.app = app;
        work = new File(app.getFilesDir(), "work");
        models = new File(app.getFilesDir(), "models");
        if (!work.isDirectory() && !work.mkdirs()) Log.e(TAG, "No work folder");
        if (!models.isDirectory() && !models.mkdirs()) Log.e(TAG, "No model folder");
    }

    @JavascriptInterface
    public void call(String id, String method, String json) {
        Handler h = find(method);
        boolean slow = method.equals("ffmpeg") || method.equals("ffprobe") || method.equals("ai") || method.equals("encode");
        if (h == null) { reply(id, null, "Unknown request."); return; }
        if (method.equals("cancel")) { stop = true; FFmpeg.cancel(); reply(id, null, null); return; }
        (slow ? heavy : light).execute(() -> {
            try {
                reply(id, h.run(new JSONObject(json)), null);
            } catch (OutOfMemoryError e) {
                reply(id, null, "There wasn't enough memory. Choose a lower resolution or close other apps.");
            } catch (IOException e) {
                Log.w(TAG, method, e);
                String m = e.getMessage();
                reply(id, null, m == null || m.contains("/") ? "The phone couldn't read or write a file. Check the free storage." : m);
            } catch (Throwable e) {
                Log.e(TAG, method, e);
                reply(id, null, "Something went wrong on the phone (" + e.getClass().getSimpleName() + ").");
            }
        });
    }

    private void reply(String id, Object data, String error) {
        try {
            JSONObject r = new JSONObject().put("ok", error == null).put("data", data == null ? JSONObject.NULL : data).put("error", error);
            app.js("window.__sbReply(" + JSONObject.quote(id) + "," + JSONObject.quote(r.toString()) + ")");
        } catch (JSONException e) { Log.e(TAG, "reply", e); }
    }

    void event(String name, JSONObject data) {
        app.js("window.__sbEvent&&window.__sbEvent(" + JSONObject.quote(name) + "," + JSONObject.quote(data.toString()) + ")");
    }

    private File file(JSONObject a, String key) throws IOException, JSONException { return Files2.inside(work, a.getString(key)); }

    private Handler find(String m) {
        switch (m) {
            case "info": return a -> new JSONObject().put("version", app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName).put("android", Build.VERSION.SDK_INT)
                    .put("ffmpeg", nullable(FFmpeg.version())).put("model", nullable(model()));
            case "pick": return a -> importAll(app.choose("*/*", new String[] {"image/*", "video/*"}, true));
            case "shared": return a -> importAll(app.takeShared());
            case "ffmpeg": return this::ffmpeg;
            case "ffprobe": return a -> FFmpeg.ffprobe(args(a), new File(work, "probe-" + UUID.randomUUID() + ".txt"));
            case "cancel": return a -> null;
            case "read": return a -> Files2.text(file(a, "file"));
            case "size": return a -> file(a, "file").length();
            case "remove": return a -> { JSONArray f = a.getJSONArray("files"); for (int i = 0; i < f.length(); i++) Files2.delete(Files2.inside(work, f.getString(i))); return null; };
            case "list": return a -> { JSONArray r = new JSONArray(); File[] all = work.listFiles(); if (all != null) for (File f : all) r.put(new JSONObject().put("file", f.getName()).put("modified", f.lastModified()).put("size", f.length())); return r; };
            case "imageInfo": return a -> Photos.info(file(a, "file"));
            case "decode": return a -> Photos.decode(file(a, "file"), file(a, "out"), a.getBoolean("flatten"), a.optInt("maxSide"));
            case "encode": return a -> Photos.encode(file(a, "file"), file(a, "out"), a.getString("format"), a.getInt("quality"), a.getLong("maxBytes"));
            case "strip": return a -> { byte[] b = MetaStrip.strip(Files2.bytes(file(a, "file")), a.getString("type")); try (OutputStream o = new FileOutputStream(file(a, "out"))) { o.write(b); } return b.length; };
            case "ai": return this::ai;
            case "importModel": return a -> { List<Uri> u = app.choose("*/*", null, false); if (u.isEmpty()) return null; try (InputStream in = open(u.get(0))) { return install(in, displayName(u.get(0))); } };
            case "downloadModel": return a -> { try (InputStream in = https(MODEL_URL)) { return install(in, MODEL_NAME); } };
            case "removeModel": return a -> { closeModel(); File[] all = models.listFiles(); if (all != null) for (File f : all) Files2.delete(f); return null; };
            case "save": return this::save;
            case "share": return a -> { Intent i = new Intent(Intent.ACTION_SEND).setType(a.getString("mime")).putExtra(Intent.EXTRA_STREAM, provide(a)); return launch(i, a, true); };
            case "view": return a -> launch(new Intent(Intent.ACTION_VIEW).setDataAndType(provide(a), a.getString("mime")), a, false);
            case "fetchFeed": return a -> { try (InputStream in = https(a.getString("url"))) { java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); Files2.copy(in, o, 1_000_000); return new String(o.toByteArray(), StandardCharsets.UTF_8); } };
            case "openLink": return a -> { Uri u = Uri.parse(a.getString("url")); if (!"https".equals(u.getScheme())) throw new IOException("Only https links can be opened."); return start(new Intent(Intent.ACTION_VIEW, u)); };
            case "exit": return a -> { app.runOnUiThread(() -> app.moveTaskToBack(true)); return null; };
            case "busy": return a -> { if (a.getBoolean("on")) { app.askForNotifications(); WorkService.show(app, a.getString("text"), a.getInt("percent")); } else WorkService.hide(app); return null; };
            default: return null;
        }
    }

    private static Object nullable(Object o) { return o == null ? JSONObject.NULL : o; }

    // ---- FFmpeg ----

    private String[] args(JSONObject a) throws JSONException {
        JSONArray j = a.getJSONArray("args");
        String[] r = new String[j.length()];
        for (int i = 0; i < r.length; i++) r[i] = j.getString(i).replace("{w}/", work.getAbsolutePath() + "/");
        return r;
    }

    private Object ffmpeg(JSONObject a) throws Exception {
        String tag = a.optString("tag");
        double duration = a.optDouble("duration", 0);
        String[] given = args(a);
        stop = false;
        if (tag.isEmpty() || duration <= 0) return result(FFmpeg.ffmpeg(given));
        // FFmpeg writes its progress to a file. Reading the file works the same in every version of the library.
        File p = new File(work, "progress-" + UUID.randomUUID() + ".txt");
        String[] all = new String[given.length + 2];
        all[0] = "-progress";
        all[1] = p.getAbsolutePath();
        System.arraycopy(given, 0, all, 2, given.length);
        Thread watch = new Thread(() -> {
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    Thread.sleep(500);
                    double t = lastTime(p);
                    if (t >= 0) event("progress", new JSONObject().put("tag", tag).put("value", Math.min(1, t / duration)));
                }
            } catch (InterruptedException | JSONException ignored) { }
        });
        watch.start();
        try { return result(FFmpeg.ffmpeg(all)); } finally { watch.interrupt(); Files2.delete(p); }
    }

    private static JSONObject result(FFmpeg.Result r) throws JSONException {
        String l = r.log;
        return new JSONObject().put("code", r.code).put("log", l.length() > 4000 ? l.substring(l.length() - 4000) : l);
    }

    static double lastTime(File f) {
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            int n = (int) Math.min(1024, r.length());
            byte[] b = new byte[n];
            r.seek(r.length() - n);
            r.readFully(b);
            String s = new String(b, StandardCharsets.US_ASCII);
            int i = s.lastIndexOf("out_time_us=");
            if (i < 0) return -1;
            int e = s.indexOf('\n', i);
            return e < 0 ? -1 : Long.parseLong(s.substring(i + 12, e).trim()) / 1e6;
        } catch (IOException | NumberFormatException e) {
            return -1;
        }
    }

    // ---- AI ----

    private JSONObject model() throws JSONException {
        File[] all = models.listFiles((d, n) -> n.endsWith(".onnx"));
        return all == null || all.length == 0 ? null : new JSONObject().put("name", all[0].getName()).put("size", all[0].length());
    }

    private synchronized void closeModel() { if (upscaler != null) { upscaler.close(); upscaler = null; } }

    private JSONObject install(InputStream in, String name) throws Exception {
        File tmp = new File(models, "new.tmp");
        try {
            try (OutputStream o = new FileOutputStream(tmp)) { Files2.copy(in, o, MAX_MODEL); }
            new Upscaler(tmp).close(); // refuses anything that isn't a working model
            closeModel();
            File[] old = models.listFiles((d, n) -> n.endsWith(".onnx"));
            if (old != null) for (File f : old) Files2.delete(f);
            String clean = name.replaceAll("(?i)\\.onnx$", "").replaceAll("[^A-Za-z0-9._-]", "_");
            if (!tmp.renameTo(new File(models, (clean.isEmpty() ? "model" : clean) + ".onnx"))) throw new IOException("The model couldn't be stored.");
            return model();
        } finally { Files2.delete(tmp); }
    }

    private Object ai(JSONObject a) throws Exception {
        String tag = a.optString("tag");
        stop = false;
        synchronized (this) {
            if (upscaler == null) {
                JSONObject m = model();
                if (m == null) throw new IOException("Add an AI model in Settings first.");
                upscaler = new Upscaler(new File(models, m.getString("name")));
            }
        }
        upscaler.process(file(a, "file"), file(a, "out"), a.getInt("width"), a.getInt("height"), v -> {
            try { event("progress", new JSONObject().put("tag", tag).put("value", v)); } catch (JSONException ignored) { }
        }, () -> stop);
        return null;
    }

    // ---- Files in and out ----

    private InputStream open(Uri u) throws IOException {
        InputStream in = app.getContentResolver().openInputStream(u);
        if (in == null) throw new IOException("That file can't be opened.");
        return in;
    }

    private String displayName(Uri u) {
        try (Cursor c = app.getContentResolver().query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (RuntimeException ignored) { }
        return "file";
    }

    /** Copies chosen files into the work folder, so the originals are never opened for writing. */
    private JSONArray importAll(List<Uri> uris) throws JSONException, IOException {
        JSONArray r = new JSONArray();
        String problem = null;
        for (Uri u : uris) {
            // Another app could hand over a link to this app's own private files.
            if (!ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) || (app.getPackageName() + ".files").equals(u.getAuthority())) continue;
            String id = "m" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
            File tmp = new File(work, id + ".tmp");
            try {
                try (InputStream in = open(u); OutputStream o = new FileOutputStream(tmp)) { Files2.copy(in, o, MAX_IMPORT); }
                String type = FileKind.detect(tmp);
                File f = new File(work, id + "." + type);
                if (!tmp.renameTo(f)) throw new IOException("The phone is out of storage.");
                r.put(new JSONObject().put("file", f.getName()).put("name", displayName(u)).put("size", f.length()).put("type", type));
            } catch (IOException | SecurityException e) {
                Log.w(TAG, "import", e);
                problem = e instanceof SecurityException || e.getMessage() == null || e.getMessage().contains("/") ? "A file couldn't be read. Check the free storage." : e.getMessage();
            } finally { Files2.delete(tmp); }
        }
        if (r.length() == 0 && problem != null) throw new IOException(problem);
        return r;
    }

    private Object save(JSONObject a) throws Exception {
        String mime = a.getString("mime"), name = a.getString("name");
        boolean video = mime.startsWith("video/");
        String dir = (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/SocialBoost";
        ContentResolver cr = app.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, dir);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri u = cr.insert(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
        if (u == null) throw new IOException("The gallery refused the file.");
        try (InputStream in = new java.io.FileInputStream(file(a, "file")); OutputStream o = cr.openOutputStream(u)) {
            if (o == null) throw new IOException("The gallery refused the file.");
            Files2.copy(in, o, Long.MAX_VALUE);
        } catch (IOException e) {
            cr.delete(u, null, null);
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(u, done, null, null);
        return dir;
    }

    private Uri provide(JSONObject a) throws IOException, JSONException { return FileProvider.getUriForFile(app, app.getPackageName() + ".files", file(a, "file"), a.optString("name", a.getString("file"))); }

    private Object launch(Intent i, JSONObject a, boolean chooser) throws Exception {
        Uri u = provide(a);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(ClipData.newRawUri("", u));
        return start(chooser ? Intent.createChooser(i, null) : i);
    }

    private Object start(Intent i) throws IOException {
        try { app.startActivity(i); } catch (android.content.ActivityNotFoundException e) { throw new IOException("No app on this phone can open it."); }
        return null;
    }

    /** HTTPS only, including every redirect. */
    private static InputStream https(String address) throws IOException {
        URL u = new URL(address);
        for (int hop = 0; hop < 6; hop++) {
            if (!u.getProtocol().toLowerCase(Locale.ROOT).equals("https")) throw new IOException("Only https addresses are allowed.");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            int code;
            try { code = c.getResponseCode(); } catch (IOException e) { throw new IOException("The server couldn't be reached. Check your connection.", e); }
            if (code == 200) return c.getInputStream();
            String next = c.getHeaderField("Location");
            c.disconnect();
            if (code < 300 || code >= 400 || next == null) throw new IOException("The server answered with error " + code + ".");
            u = new URL(u, next);
        }
        throw new IOException("Too many redirects.");
    }
}
