package dev.androidmcp.helper;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class CommandRunner {
    // Keep both streams and escaped JSON safely below the Binder transaction limit.
    private static final int LIMIT = 32 * 1024;
    private static Thread drain(InputStream input, ByteArrayOutputStream output) {
        Thread thread = new Thread(() -> {
            try {
                byte[] buffer = new byte[8192]; int n;
                while ((n = input.read(buffer)) != -1) {
                    synchronized (output) { if (output.size() < LIMIT) output.write(buffer, 0, Math.min(n, LIMIT - output.size())); }
                }
            } catch (Exception ignored) {}
        });
        thread.setDaemon(true); thread.start(); return thread;
    }
    public static String run(String[] args, int timeoutMs) throws Exception {
        long start = System.currentTimeMillis();
        Process process = new ProcessBuilder(args).start();
        ByteArrayOutputStream stdout = new ByteArrayOutputStream(), stderr = new ByteArrayOutputStream();
        Thread a = drain(process.getInputStream(), stdout), b = drain(process.getErrorStream(), stderr);
        boolean done = process.waitFor(Math.max(100, Math.min(timeoutMs, 60000)), TimeUnit.MILLISECONDS);
        if (!done) process.destroyForcibly();
        a.join(1000); b.join(1000);
        JSONObject result = new JSONObject();
        synchronized (stdout) { result.put("stdout", stdout.toString("UTF-8")); }
        synchronized (stderr) { result.put("stderr", stderr.toString("UTF-8")); }
        result.put("exitCode", done ? process.exitValue() : -1);
        result.put("timedOut", !done);
        result.put("truncated", stdout.size() >= LIMIT || stderr.size() >= LIMIT);
        result.put("durationMs", System.currentTimeMillis() - start);
        return result.toString();
    }
}
