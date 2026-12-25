package com.youssef.socialboost;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorSpace;
import android.graphics.ImageDecoder;
import android.media.ExifInterface;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Reading and writing photos with Android's own codecs, including HEIC. */
final class Photos {
    /** About 200 MB as a bitmap. Larger photos are read at a reduced size. */
    private static final long MAX_PIXELS = 50_000_000L;

    private Photos() {}

    static JSONObject info(File f) throws IOException, JSONException {
        final int[] size = new int[2];
        final boolean[] flags = new boolean[2];
        ImageDecoder.Source src = ImageDecoder.createSource(f);
        Bitmap tiny = ImageDecoder.decodeBitmap(src, (d, i, s) -> {
            size[0] = i.getSize().getWidth();
            size[1] = i.getSize().getHeight();
            ColorSpace cs = i.getColorSpace();
            flags[0] = cs == null || cs.isSrgb();
            flags[1] = i.isAnimated();
            d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            int k = Math.max(1, Math.max(size[0], size[1]) / 256);
            d.setTargetSampleSize(k);
        });
        boolean alpha = false;
        if (tiny.hasAlpha()) {
            int[] px = new int[tiny.getWidth() * tiny.getHeight()];
            tiny.getPixels(px, 0, tiny.getWidth(), 0, 0, tiny.getWidth(), tiny.getHeight());
            for (int p : px) if ((p >>> 24) < 250) { alpha = true; break; }
        }
        tiny.recycle();
        int o = ExifInterface.ORIENTATION_NORMAL;
        try { o = new ExifInterface(f).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL); } catch (IOException | RuntimeException ignored) { }
        // Android's decoder already applies the rotation to the reported size.
        return new JSONObject().put("width", size[0]).put("height", size[1]).put("alpha", alpha).put("srgb", flags[0]).put("animated", flags[1])
                .put("rotated", o != ExifInterface.ORIENTATION_NORMAL && o != ExifInterface.ORIENTATION_UNDEFINED);
    }

    /** Decode upright, in sRGB, as PNG (or JPG when the output name says so). */
    static JSONObject decode(File in, File out, boolean flatten, int maxSide) throws IOException, JSONException {
        Bitmap b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(in), (d, i, s) -> {
            int w = i.getSize().getWidth(), h = i.getSize().getHeight();
            double k = maxSide > 0 ? Math.min(1, (double) maxSide / Math.max(w, h)) : 1;
            if (w * k * h * k > MAX_PIXELS) k = Math.sqrt((double) MAX_PIXELS / ((double) w * h));
            if (k < 1) d.setTargetSize(Math.max(1, (int) Math.round(w * k)), Math.max(1, (int) Math.round(h * k)));
            d.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
            d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
        if (flatten && b.hasAlpha()) {
            Bitmap w = Bitmap.createBitmap(b.getWidth(), b.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(w);
            c.drawColor(Color.WHITE);
            c.drawBitmap(b, 0, 0, null);
            b.recycle();
            b = w;
        }
        try (OutputStream o = new FileOutputStream(out)) {
            boolean jpg = out.getName().endsWith(".jpg");
            if (!b.compress(jpg ? Bitmap.CompressFormat.JPEG : Bitmap.CompressFormat.PNG, jpg ? 95 : 100, o)) throw new IOException("The photo couldn't be read.");
        }
        JSONObject r = new JSONObject().put("width", b.getWidth()).put("height", b.getHeight());
        b.recycle();
        return r;
    }

    /** Save with the wanted quality, lowering it only when the size limit requires it. Bitmaps carry no metadata. */
    static JSONObject encode(File in, File out, String format, int quality, long maxBytes) throws IOException, JSONException {
        BitmapFactory.Options opt = new BitmapFactory.Options();
        opt.inScaled = false;
        Bitmap b = BitmapFactory.decodeFile(in.getAbsolutePath(), opt);
        if (b == null) throw new IOException("There wasn't enough memory for this photo.");
        try {
            byte[] best = compress(b, format, quality);
            int q = quality;
            if (best.length > maxBytes && !format.equals("png")) {
                int lo = 40, hi = quality - 1;
                best = null;
                while (lo <= hi) {
                    int mid = (lo + hi) / 2;
                    byte[] t = compress(b, format, mid);
                    if (t.length <= maxBytes) { best = t; q = mid; lo = mid + 1; } else hi = mid - 1;
                }
            }
            if (best == null || best.length > maxBytes)
                throw new IOException(format.equals("png") ? "As PNG this photo is over the size limit. Choose JPG in the settings." : "This photo can't be made small enough. Choose a lower resolution.");
            try (OutputStream o = new FileOutputStream(out)) { o.write(best); }
            return new JSONObject().put("size", best.length).put("quality", q);
        } finally {
            b.recycle();
        }
    }

    @SuppressWarnings("deprecation")
    private static byte[] compress(Bitmap b, String format, int quality) throws IOException {
        Bitmap.CompressFormat f = format.equals("png") ? Bitmap.CompressFormat.PNG : format.equals("jpg") ? Bitmap.CompressFormat.JPEG
                : Build.VERSION.SDK_INT >= 30 ? Bitmap.CompressFormat.WEBP_LOSSY : Bitmap.CompressFormat.WEBP;
        // On Android 10 quality 100 would switch WEBP to lossless.
        int q = format.equals("webp") && Build.VERSION.SDK_INT < 30 ? Math.min(99, quality) : quality;
        ByteArrayOutputStream o = new ByteArrayOutputStream(1 << 20);
        if (!b.compress(f, q, o)) throw new IOException("The photo couldn't be saved.");
        return o.toByteArray();
    }
}
