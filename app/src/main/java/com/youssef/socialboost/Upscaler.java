package com.youssef.socialboost;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.FloatBuffer;
import java.util.Collections;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

/**
 * Runs a super-resolution model in small tiles so memory stays low.
 * Expected model: float32 RGB in 0..1, shape [1,3,H,W] in and [1,3,H*s,W*s] out, with free H and W.
 */
final class Upscaler implements AutoCloseable {
    private static final int TILE = 160, PAD = 10;
    interface Progress { void at(float value); }
    interface Stop { boolean now(); }

    private final OrtEnvironment env = OrtEnvironment.getEnvironment();
    private final OrtSession session;
    private final String input;
    private int scale;

    Upscaler(File model) throws IOException {
        try (OrtSession.SessionOptions o = new OrtSession.SessionOptions()) {
            o.setIntraOpNumThreads(Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() - 2)));
            session = env.createSession(model.getAbsolutePath(), o);
            input = session.getInputNames().iterator().next();
            float[] t = run(new float[3 * 16 * 16], 16, 16); // proves the model works before it is accepted
            scale = (int) Math.round(Math.sqrt(t.length / (3.0 * 16 * 16)));
            if (scale < 1 || scale > 8 || t.length != 3 * 16 * 16 * scale * scale) throw new IOException("This model isn't a compatible upscaling model.");
        } catch (OrtException e) {
            throw new IOException("This model can't be used. It has to be a super-resolution model in ONNX format.", e);
        }
    }

    private float[] run(float[] chw, int w, int h) throws OrtException {
        try (OnnxTensor in = OnnxTensor.createTensor(env, FloatBuffer.wrap(chw), new long[] {1, 3, h, w});
             OrtSession.Result r = session.run(Collections.singletonMap(input, in))) {
            FloatBuffer b = ((OnnxTensor) r.get(0)).getFloatBuffer();
            float[] out = new float[b.remaining()];
            b.get(out);
            return out;
        }
    }

    void process(File src, File dst, int width, int height, Progress progress, Stop stop) throws IOException {
        Bitmap in = BitmapFactory.decodeFile(src.getAbsolutePath());
        if (in == null) throw new IOException("The picture couldn't be read.");
        int w = in.getWidth(), h = in.getHeight();
        // The result is built directly at the final size, so a 4x model never needs a 16x bitmap in memory.
        Bitmap out = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(out);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG);
        double kx = (double) width / w, ky = (double) height / h;
        int cols = (w + TILE - 1) / TILE, rows = (h + TILE - 1) / TILE, done = 0;
        try {
            for (int ty = 0; ty < rows; ty++) for (int tx = 0; tx < cols; tx++) {
                if (stop.now()) throw new IOException("Cancelled");
                int x0 = tx * TILE, y0 = ty * TILE, x1 = Math.min(w, x0 + TILE), y1 = Math.min(h, y0 + TILE);
                int px0 = Math.max(0, x0 - PAD), py0 = Math.max(0, y0 - PAD), pw = Math.min(w, x1 + PAD) - px0, ph = Math.min(h, y1 + PAD) - py0;
                Bitmap big = tile(in, px0, py0, pw, ph);
                // Reduce in halves first, so shrinking a 4x result doesn't skip pixels.
                double f = Math.min(pw * scale / (pw * kx), ph * scale / (ph * ky));
                while (f >= 2) {
                    Bitmap half = Bitmap.createScaledBitmap(big, Math.max(1, big.getWidth() / 2), Math.max(1, big.getHeight() / 2), true);
                    if (half != big) big.recycle();
                    big = half;
                    f /= 2;
                }
                canvas.save();
                // Edges snap to whole output pixels, so neighbouring tiles meet without a seam.
                canvas.clipRect((int) Math.round(x0 * kx), (int) Math.round(y0 * ky), (int) Math.round(x1 * kx), (int) Math.round(y1 * ky));
                canvas.drawBitmap(big, null, new android.graphics.RectF((float) (px0 * kx), (float) (py0 * ky), (float) ((px0 + pw) * kx), (float) ((py0 + ph) * ky)), paint);
                canvas.restore();
                big.recycle();
                progress.at(++done / (float) (cols * rows));
            }
            try (OutputStream o = new FileOutputStream(dst)) {
                if (!out.compress(Bitmap.CompressFormat.PNG, 100, o)) throw new IOException("The picture couldn't be saved.");
            }
        } catch (OrtException e) {
            throw new IOException("The AI model stopped with an error.", e);
        } finally {
            in.recycle();
            out.recycle();
        }
    }

    private Bitmap tile(Bitmap in, int x, int y, int w, int h) throws OrtException {
        int n = w * h;
        int[] px = new int[n];
        in.getPixels(px, 0, w, x, y, w, h);
        float[] f = new float[3 * n];
        for (int i = 0; i < n; i++) {
            f[i] = ((px[i] >> 16) & 255) / 255f;
            f[n + i] = ((px[i] >> 8) & 255) / 255f;
            f[2 * n + i] = (px[i] & 255) / 255f;
        }
        float[] r = run(f, w, h);
        int bw = w * scale, bh = h * scale, m = bw * bh;
        int[] o = new int[m];
        for (int i = 0; i < m; i++) o[i] = 0xFF000000 | (c(r[i]) << 16) | (c(r[m + i]) << 8) | c(r[2 * m + i]);
        return Bitmap.createBitmap(o, bw, bh, Bitmap.Config.ARGB_8888);
    }

    private static int c(float v) { return Math.max(0, Math.min(255, Math.round(v * 255f))); }

    @Override public void close() {
        try { session.close(); } catch (OrtException ignored) { }
    }
}
