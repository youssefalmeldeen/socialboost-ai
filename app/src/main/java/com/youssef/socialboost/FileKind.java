package com.youssef.socialboost;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Decides what a file is from its content. Names and MIME types from other apps aren't trusted. */
final class FileKind {
    private static final Set<String> HEIC = new HashSet<>(Arrays.asList("heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"));

    private FileKind() {}

    /** Returns jpg, png, webp, heic, mp4, mov, mkv, webm, avi or ts. Throws a readable error for anything else. */
    static String detect(File f) throws IOException {
        byte[] h = new byte[4096];
        int n = 0;
        try (FileInputStream in = new FileInputStream(f)) {
            int r;
            while (n < h.length && (r = in.read(h, n, h.length - n)) > 0) n += r;
        }
        if (n >= 12) {
            if ((h[0] & 255) == 0xFF && (h[1] & 255) == 0xD8 && (h[2] & 255) == 0xFF) return "jpg";
            if ((h[0] & 255) == 0x89 && at(h, 1, "PNG")) return "png";
            if (at(h, 0, "RIFF") && at(h, 8, "WEBP")) return "webp";
            if (at(h, 0, "RIFF") && at(h, 8, "AVI ")) return "avi";
            if (at(h, 4, "ftyp")) {
                String brand = ascii(h, 8, 4);
                if (HEIC.contains(brand)) return "heic";
                if (brand.startsWith("avi")) throw new IOException("AVIF photos aren't supported. Convert it to JPG first.");
                return brand.equals("qt  ") ? "mov" : "mp4";
            }
            for (String a : new String[] {"moov", "mdat", "wide", "free", "skip"}) if (at(h, 4, a)) return "mov";
            if ((h[0] & 255) == 0x1A && h[1] == 0x45 && (h[2] & 255) == 0xDF && (h[3] & 255) == 0xA3)
                return ascii(h, 0, Math.min(n, 64)).contains("webm") ? "webm" : "mkv";
            if (n > 376 && h[0] == 0x47 && h[188] == 0x47 && h[376] == 0x47) return "ts";
        }
        throw new IOException("This isn't a supported photo or video.");
    }

    private static boolean at(byte[] b, int pos, String s) {
        for (int i = 0; i < s.length(); i++) if (b[pos + i] != s.charAt(i)) return false;
        return true;
    }

    private static String ascii(byte[] b, int pos, int len) {
        return new String(b, pos, len, java.nio.charset.StandardCharsets.ISO_8859_1);
    }
}
