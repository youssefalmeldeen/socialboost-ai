package com.youssef.socialboost;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Removes location, camera and author data from photos without touching the compressed pixels. */
final class MetaStrip {
    private MetaStrip() {}

    static byte[] strip(byte[] b, String type) throws IOException {
        switch (type) {
            case "jpg": return jpeg(b);
            case "png": return png(b);
            case "webp": return webp(b);
            default: throw new IOException("This photo type can't be copied as it is.");
        }
    }

    private static IOException damaged() { return new IOException("This photo is damaged."); }

    private static byte[] jpeg(byte[] b) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(b.length);
        if (b.length < 4 || u8(b, 0) != 0xFF || u8(b, 1) != 0xD8) throw damaged();
        out.write(b, 0, 2);
        int p = 2;
        while (p + 4 <= b.length) {
            if (u8(b, p) != 0xFF) throw damaged();
            int m = u8(b, p + 1);
            if (m == 0xFF) { p++; continue; }
            if (m == 0xD9) { out.write(0xFF); out.write(0xD9); return out.toByteArray(); } // drops anything after the picture, such as motion-photo video
            int len = (u8(b, p + 2) << 8) | u8(b, p + 3);
            int end = p + 2 + len;
            if (len < 2 || end > b.length) throw damaged();
            boolean icc = m == 0xE2 && len > 14 && new String(b, p + 4, 11, StandardCharsets.ISO_8859_1).equals("ICC_PROFILE");
            boolean drop = (m >= 0xE1 && m <= 0xEF && m != 0xEE && !icc) || m == 0xFE;
            if (!drop) out.write(b, p, end - p);
            p = end;
            if (m == 0xDA) { // scan data runs until the next real marker
                int q = p;
                while (q + 1 < b.length && !(u8(b, q) == 0xFF && u8(b, q + 1) != 0 && !(u8(b, q + 1) >= 0xD0 && u8(b, q + 1) <= 0xD7) && u8(b, q + 1) != 0xFF)) q++;
                if (q + 1 >= b.length) { out.write(b, p, b.length - p); out.write(0xFF); out.write(0xD9); return out.toByteArray(); }
                out.write(b, p, q - p);
                p = q;
            }
        }
        if (p + 2 <= b.length && u8(b, p) == 0xFF && u8(b, p + 1) == 0xD9) { out.write(0xFF); out.write(0xD9); return out.toByteArray(); }
        throw damaged();
    }

    private static byte[] png(byte[] b) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(b.length);
        out.write(b, 0, 8);
        int p = 8;
        while (p + 12 <= b.length) {
            long len = ((long) u8(b, p) << 24) | (u8(b, p + 1) << 16) | (u8(b, p + 2) << 8) | u8(b, p + 3);
            if (p + 12 + len > b.length) throw damaged();
            String t = new String(b, p + 4, 4, StandardCharsets.ISO_8859_1);
            int whole = (int) len + 12;
            if (!(t.equals("eXIf") || t.equals("tEXt") || t.equals("zTXt") || t.equals("iTXt") || t.equals("tIME"))) out.write(b, p, whole);
            p += whole;
            if (t.equals("IEND")) return out.toByteArray();
        }
        throw damaged();
    }

    private static byte[] webp(byte[] b) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(b.length);
        out.write(b, 0, 12);
        int p = 12;
        while (p + 8 <= b.length) {
            long len = u8(b, p + 4) | (u8(b, p + 5) << 8) | (u8(b, p + 6) << 16) | ((long) u8(b, p + 7) << 24);
            long whole = 8 + len + (len & 1);
            if (p + 8 + len > b.length) throw damaged();
            String t = new String(b, p, 4, StandardCharsets.ISO_8859_1);
            if (!t.equals("EXIF") && !t.equals("XMP ")) {
                int n = (int) Math.min(whole, b.length - p);
                byte[] c = java.util.Arrays.copyOfRange(b, p, p + n);
                if (t.equals("VP8X")) c[8] &= (byte) ~0x0C; // clear the EXIF and XMP flags
                out.write(c, 0, n);
            }
            p += (int) Math.min(whole, b.length - p);
        }
        byte[] r = out.toByteArray();
        int size = r.length - 8;
        for (int i = 0; i < 4; i++) r[4 + i] = (byte) (size >> (8 * i));
        return r;
    }

    private static int u8(byte[] b, int i) { return b[i] & 255; }
}
