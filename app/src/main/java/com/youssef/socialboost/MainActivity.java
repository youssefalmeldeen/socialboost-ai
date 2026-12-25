package com.youssef.socialboost;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.SynchronousQueue;

public class MainActivity extends Activity {
    /** A made-up address that is answered from inside the app and never reaches the network. */
    private static final String HOST = "app.socialboost.invalid";
    private static final int PICK = 7;
    private final SynchronousQueue<List<Uri>> picked = new SynchronousQueue<>();
    private final List<Uri> shared = new ArrayList<>();
    private WebView web;
    private Bridge bridge;
    private boolean choosing, asked;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        bridge = new Bridge(this);
        if (state == null) collect(getIntent());
        web = new WebView(this);
        web.setBackgroundColor(0xFF100C1F);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !HOST.equals(r.getUrl().getHost()); }
        });
        web.addJavascriptInterface(bridge, "SBNative");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private WebResourceResponse serve(Uri u) {
        try {
            String path = u.getPath() == null ? "" : u.getPath();
            if (HOST.equals(u.getHost())) {
                if (path.startsWith("/work/")) {
                    File f = Files2.inside(bridge.work, path.substring(6));
                    return new WebResourceResponse(mime(path), null, 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), new FileInputStream(f));
                }
                if (path.matches("/[a-z]+\\.[a-z]+")) {
                    InputStream in = getAssets().open("www" + path);
                    return new WebResourceResponse(mime(path), "utf-8", in);
                }
            }
        } catch (IOException ignored) { }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String p) {
        return p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".jpg") ? "image/jpeg"
                : p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "application/octet-stream";
    }

    void js(String code) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); }); }

    // ---- Choosing files ----

    /** Opens Android's file chooser and waits for the answer. Called from a background thread. */
    List<Uri> choose(String type, String[] types, boolean many) throws InterruptedException {
        synchronized (this) { if (choosing) return new ArrayList<>(); choosing = true; }
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
            if (types != null) i.putExtra(Intent.EXTRA_MIME_TYPES, types);
            runOnUiThread(() -> {
                try { startActivityForResult(i, PICK); } catch (RuntimeException e) { answer(new ArrayList<>()); }
            });
            return picked.take();
        } finally { synchronized (this) { choosing = false; } }
    }

    private void answer(List<Uri> r) { new Thread(() -> { try { picked.put(r); } catch (InterruptedException ignored) { } }).start(); }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK) answer(result == RESULT_OK && data != null ? uris(data) : new ArrayList<>());
    }

    private static List<Uri> uris(Intent d) {
        List<Uri> r = new ArrayList<>();
        ClipData c = d.getClipData();
        if (c != null) for (int i = 0; i < c.getItemCount(); i++) { if (c.getItemAt(i).getUri() != null) r.add(c.getItemAt(i).getUri()); }
        else if (d.getData() != null) r.add(d.getData());
        return r;
    }

    // ---- Files shared from other apps ----

    @SuppressWarnings("deprecation")
    private void collect(Intent i) {
        if (i == null || !(Intent.ACTION_SEND.equals(i.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(i.getAction()))) return;
        List<Uri> r = uris(i);
        if (r.isEmpty()) {
            if (Intent.ACTION_SEND.equals(i.getAction())) { Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) r.add(u); }
            else { ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (l != null) r.addAll(l); }
        }
        synchronized (shared) { shared.addAll(r); }
    }

    List<Uri> takeShared() {
        synchronized (shared) { List<Uri> r = new ArrayList<>(shared); shared.clear(); return r; }
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        collect(i);
        bridge.event("shared", new JSONObject());
    }

    void askForNotifications() {
        if (Build.VERSION.SDK_INT < 33 || asked) return;
        asked = true;
        runOnUiThread(() -> { if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1); });
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { bridge.event("back", new JSONObject()); }

    @Override protected void onDestroy() {
        FFmpeg.cancel();
        WorkService.hide(this);
        if (web != null) { WebView w = web; web = null; w.destroy(); }
        super.onDestroy();
    }
}
