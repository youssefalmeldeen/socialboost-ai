package com.youssef.socialboost;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

final class Files2 {
    private Files2() {}

    /** Resolves a plain file name inside a folder. Anything that could step outside it is refused. */
    static File inside(File dir, String name) throws IOException {
        if (name == null || !name.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,120}")) throw new IOException("Invalid file name.");
        return new File(dir, name);
    }

    static byte[] bytes(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.max(64, Math.min(f.length(), 1 << 28)));
            copy(in, out, Long.MAX_VALUE);
            return out.toByteArray();
        }
    }

    static String text(File f) throws IOException { return new String(bytes(f), StandardCharsets.UTF_8); }

    static long copy(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buf = new byte[1 << 16];
        long total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > max) throw new IOException("This file is too large.");
            out.write(buf, 0, n);
        }
        return total;
    }

    static void delete(File f) {
        if (f.exists() && !f.delete()) f.deleteOnExit();
    }
}
