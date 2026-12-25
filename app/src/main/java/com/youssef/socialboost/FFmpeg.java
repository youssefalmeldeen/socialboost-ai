package com.youssef.socialboost;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/**
 * Runs FFmpeg and FFprobe through FFmpegKit.
 *
 * FFmpegKit was retired by its author and lives on in forks that use different package names,
 * so its few methods are looked up by name. Changing the library in build.gradle needs no code change here.
 */
final class FFmpeg {
    private static final String[] PACKAGES = {"com.antonkarpenko.ffmpegkit", "com.arthenica.ffmpegkit"};
    private static String pkg;

    private FFmpeg() {}

    static final class Result {
        final int code;
        final String log;
        Result(int code, String log) { this.code = code; this.log = log; }
    }

    private static synchronized Class<?> kit(String name) throws IOException {
        if (pkg != null) {
            try { return Class.forName(pkg + "." + name); } catch (ClassNotFoundException e) { throw new IOException("FFmpeg isn't available."); }
        }
        for (String p : PACKAGES) {
            try { Class<?> c = Class.forName(p + "." + name); pkg = p; return c; } catch (ClassNotFoundException ignored) { }
        }
        throw new IOException("FFmpeg isn't in this build of the app.");
    }

    private static Result execute(String cls, String[] args) throws IOException {
        try {
            Object session = kit(cls).getMethod("executeWithArguments", String[].class).invoke(null, (Object) args);
            Object rc = session.getClass().getMethod("getReturnCode").invoke(session);
            int code = rc == null ? -1 : ((Number) rc.getClass().getMethod("getValue").invoke(rc)).intValue();
            Object log = session.getClass().getMethod("getAllLogsAsString").invoke(session);
            return new Result(code, log == null ? "" : log.toString());
        } catch (InvocationTargetException e) {
            Throwable t = e.getCause() == null ? e : e.getCause();
            throw new IOException("FFmpeg couldn't start on this phone (" + t.getClass().getSimpleName() + ").", t);
        } catch (ReflectiveOperationException e) {
            throw new IOException("This FFmpeg library version isn't compatible.", e);
        } catch (LinkageError e) {
            throw new IOException("FFmpeg can't run on this phone's processor.", e);
        }
    }

    static Result ffmpeg(String[] args) throws IOException { return execute("FFmpegKit", args); }

    /**
     * FFmpegKit never clears the name given with -o, so a second call on the same thread is refused.
     * The name is kept per thread, so every call gets a thread of its own. If that ever stops working,
     * the output is read from the log instead.
     */
    static String ffprobe(String[] args, File out) throws IOException {
        String[] all = new String[args.length + 2];
        System.arraycopy(args, 0, all, 0, args.length);
        all[args.length] = "-o";
        all[args.length + 1] = out.getAbsolutePath();
        String[] text = new String[1];
        Thread t = new Thread(() -> {
            try {
                if (execute("FFprobeKit", all).code == 0 && out.exists()) text[0] = Files2.text(out);
            } catch (IOException ignored) {
                // the log is tried next
            } finally {
                Files2.delete(out);
            }
        }, "ffprobe");
        t.start();
        try {
            t.join();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Cancelled");
        }
        if (text[0] != null && !text[0].trim().isEmpty()) return text[0];
        Result r = execute("FFprobeKit", args);
        if (r.code != 0) throw new IOException("This video can't be read. It may be damaged or incomplete.");
        int from = r.log.indexOf('{'), to = r.log.lastIndexOf('}');
        return from >= 0 && to > from ? r.log.substring(from, to + 1) : r.log;
    }

    static void cancel() {
        try {
            Method m = kit("FFmpegKit").getMethod("cancel");
            m.invoke(null);
        } catch (Exception | LinkageError ignored) { }
    }

    static String version() {
        try {
            Object v = kit("FFmpegKitConfig").getMethod("getFFmpegVersion").invoke(null);
            return v == null ? null : v.toString();
        } catch (Exception | LinkageError e) {
            return null;
        }
    }
}
