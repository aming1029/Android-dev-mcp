package dev.androidmcp.debug;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.SystemClock;
import android.util.JsonReader;
import android.util.JsonToken;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/** Explicit, bounded app diagnostics. Never discovers views, files, preferences or network data. */
public final class DebugSdk implements Closeable {
    public static final int PROTOCOL_VERSION = 1;
    public static final String TOKEN_FILE = "android-mcp-debug.token";
    private static final int MAX_REQUEST_BYTES = 4096;
    private static final int MAX_RESPONSE_BYTES = 65536;
    private static final int EVENT_CAPACITY = 32;
    private static DebugSdk instance;
    private final Context context;
    private final LocalServerSocket listener;
    private final ScheduledExecutorService watchdog;
    private final byte[] token;
    private final Object stateLock = new Object();
    private final Object connectionLock = new Object();
    private final ArrayDeque<JSONObject> events = new ArrayDeque<>();
    private final long startedAt = System.currentTimeMillis();
    private final long startedElapsed = SystemClock.elapsedRealtime();
    private volatile boolean running = true;
    private LocalSocket active;
    private JSONObject state = new JSONObject();
    private String route = "";
    private long nextSequence = 1;
    private long dropped;

    /** Invoke once in the main app process. Release manifests are checked before any side effects. */
    public static synchronized DebugSdk start(Context suppliedContext) throws IOException {
        if (suppliedContext == null) throw new IllegalArgumentException("Context is required");
        Context app = suppliedContext.getApplicationContext();
        if (app == null) app = suppliedContext;
        if ((app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) {
            throw new IllegalStateException("Debug SDK requires a debuggable application");
        }
        if (instance != null && instance.running) return instance;
        instance = new DebugSdk(app);
        return instance;
    }

    private DebugSdk(Context app) throws IOException {
        context = app;
        // Bind first. A second process must never overwrite the owner's credential file.
        listener = new LocalServerSocket(socketName(app.getPackageName()));
        token = new byte[32];
        new SecureRandom().nextBytes(token);
        watchdog = Executors.newSingleThreadScheduledExecutor(task -> {
            Thread thread = new Thread(task, "android-mcp-debug-timeout");
            thread.setDaemon(true);
            return thread;
        });
        try {
            try (FileOutputStream output = app.openFileOutput(TOKEN_FILE, Context.MODE_PRIVATE)) {
                output.write(hex(token).getBytes(StandardCharsets.US_ASCII));
                output.flush();
            }
            Thread thread = new Thread(this::acceptLoop, "android-mcp-debug-reader");
            thread.setDaemon(true);
            thread.start();
        } catch (IOException | RuntimeException error) {
            running = false;
            try { listener.close(); } catch (IOException ignored) { }
            watchdog.shutdownNow();
            app.deleteFile(TOKEN_FILE);
            throw new IOException("Debug SDK could not start");
        }
    }

    /** Deterministic short abstract namespace name, including support for long package names. */
    public static String socketName(String packageName) {
        try {
            return "androidmcp.debug." + hex(MessageDigest.getInstance("SHA-256")
                    .digest(packageName.getBytes(StandardCharsets.UTF_8))).substring(0, 32);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError("SHA-256 is unavailable");
        }
    }

    /** Developer supplied route label. Do not supply a URL containing credentials or user identifiers. */
    public void setRoute(String value) {
        if (value == null || value.getBytes(StandardCharsets.UTF_8).length > 256) {
            throw new IllegalArgumentException("Route exceeds 256 UTF-8 bytes");
        }
        synchronized (stateLock) { ensureRunning(); route = value; }
    }

    /** Copies an explicit allowlist of diagnostic values. No callbacks run on the socket thread. */
    public void setState(JSONObject value) {
        JSONObject copy = copyObject(value, 16384);
        synchronized (stateLock) { ensureRunning(); state = copy; }
    }

    /** Stores a bounded recent event. Repeated reads do not consume or clear events. */
    public void recordEvent(String name, JSONObject data) {
        if (name == null || name.isEmpty() || name.getBytes(StandardCharsets.UTF_8).length > 128) {
            throw new IllegalArgumentException("Event name must contain 1 to 128 UTF-8 bytes");
        }
        JSONObject copy = copyObject(data, 1024);
        synchronized (stateLock) {
            ensureRunning();
            try {
                JSONObject event = new JSONObject().put("sequence", nextSequence++)
                        .put("at", System.currentTimeMillis()).put("name", name).put("data", copy);
                if (events.size() == EVENT_CAPACITY) { events.removeFirst(); dropped++; }
                events.addLast(event);
            } catch (JSONException impossible) { throw new IllegalArgumentException("Invalid event"); }
        }
    }

    private void ensureRunning() {
        if (!running) throw new IllegalStateException("Debug SDK is closed");
    }

    private static JSONObject copyObject(JSONObject value, int maxBytes) {
        if (value == null) throw new IllegalArgumentException("A JSON object is required");
        try {
            validateJson(value, 0, new int[]{512});
            String encoded = value.toString();
            if (encoded == null || encoded.getBytes(StandardCharsets.UTF_8).length > maxBytes) {
                throw new IllegalArgumentException("Diagnostic JSON exceeds its byte limit");
            }
            return new JSONObject(encoded);
        } catch (JSONException error) { throw new IllegalArgumentException("Invalid diagnostic JSON"); }
    }

    private static void validateJson(Object value, int depth, int[] budget) throws JSONException {
        if (depth > 8 || --budget[0] < 0) throw new IllegalArgumentException("Diagnostic JSON is too complex");
        if (value == null || value == JSONObject.NULL || value instanceof String || value instanceof Boolean) return;
        if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            if (Double.isNaN(number) || Double.isInfinite(number)) throw new IllegalArgumentException("Invalid JSON number");
            return;
        }
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            Iterator<String> names = object.keys();
            while (names.hasNext()) validateJson(object.get(names.next()), depth + 1, budget);
            return;
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            for (int i = 0; i < array.length(); i++) validateJson(array.get(i), depth + 1, budget);
            return;
        }
        throw new IllegalArgumentException("Only JSON values can be exposed");
    }

    private void acceptLoop() {
        try {
            while (running) {
                LocalSocket client = listener.accept();
                synchronized (connectionLock) {
                    if (!running) { closeSocket(client); break; }
                    active = client;
                }
                ScheduledFuture<?> deadline = null;
                try {
                    client.setSoTimeout(1500);
                    // Absolute deadline also bounds trickled requests and blocked response writes.
                    deadline = watchdog.schedule(() -> closeSocket(client), 2, TimeUnit.SECONDS);
                    serve(client);
                } catch (IOException | RuntimeException ignored) {
                    // Never log raw protocol input, tokens, developer state or exception text.
                } finally {
                    if (deadline != null) deadline.cancel(false);
                    closeSocket(client);
                    synchronized (connectionLock) { if (active == client) active = null; }
                }
            }
        } catch (IOException ignored) {
            // Unexpected listener failure follows the same resource cleanup path as close().
        } finally { close(); }
    }

    private void serve(LocalSocket client) throws IOException {
        JSONObject response;
        try {
            String encoded = readLine(client.getInputStream());
            Request request = parseRequest(encoded);
            if (!MessageDigest.isEqual(hex(token).getBytes(StandardCharsets.US_ASCII),
                    request.token.getBytes(StandardCharsets.UTF_8))) {
                response = error("unauthorized");
            } else if (request.version != PROTOCOL_VERSION) {
                response = error("unsupported_version");
            } else {
                String view = request.view;
                if (!view.equals("snapshot") && !view.equals("events") && !view.equals("status")) {
                    response = error("unsupported_view");
                } else {
                    response = new JSONObject().put("version", PROTOCOL_VERSION).put("ok", true).put("result", readView(view));
                }
            }
        } catch (JSONException | IllegalArgumentException | IllegalStateException error) { response = error("bad_request"); }
        byte[] bytes = response.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_RESPONSE_BYTES) bytes = error("response_too_large").toString().getBytes(StandardCharsets.UTF_8);
        client.getOutputStream().write(bytes);
        client.getOutputStream().write('\n');
        client.getOutputStream().flush();
    }

    private static final class Request {
        String token;
        String view;
        double version;
    }

    private static Request parseRequest(String encoded) throws IOException {
        Request result = new Request();
        int fields = 0;
        // Flat strict parsing rejects nesting, duplicate keys and unknown actions before allocation.
        try (JsonReader reader = new JsonReader(new StringReader(encoded))) {
            reader.setLenient(false);
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                int field = name.equals("token") ? 1 : name.equals("view") ? 2 : name.equals("version") ? 4 : 0;
                if (field == 0 || (fields & field) != 0) throw new IllegalArgumentException("Invalid request fields");
                fields |= field;
                if (field == 4) {
                    if (reader.peek() != JsonToken.NUMBER) throw new IllegalArgumentException("Invalid version");
                    result.version = reader.nextDouble();
                } else {
                    if (reader.peek() != JsonToken.STRING) throw new IllegalArgumentException("Invalid request value");
                    if (field == 1) result.token = reader.nextString(); else result.view = reader.nextString();
                }
            }
            reader.endObject();
            if (fields != 7 || reader.peek() != JsonToken.END_DOCUMENT) throw new IllegalArgumentException("Invalid request envelope");
        }
        return result;
    }

    private JSONObject readView(String view) throws JSONException {
        synchronized (stateLock) {
            if (view.equals("snapshot")) return new JSONObject().put("route", route).put("state", state).put("capturedAt", System.currentTimeMillis());
            if (view.equals("events")) {
                JSONArray recent = new JSONArray();
                for (JSONObject event : events) recent.put(event);
                return new JSONObject().put("events", recent).put("capacity", EVENT_CAPACITY)
                        .put("nextSequence", nextSequence).put("dropped", dropped);
            }
            return new JSONObject().put("packageName", context.getPackageName()).put("protocolVersion", PROTOCOL_VERSION)
                    .put("debuggable", true).put("readOnly", true).put("startedAt", startedAt)
                    .put("uptimeMs", SystemClock.elapsedRealtime() - startedElapsed)
                    .put("eventCount", events.size()).put("eventCapacity", EVENT_CAPACITY);
        }
    }

    private static String readLine(InputStream input) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        while (true) {
            int next = input.read();
            if (next == -1) throw new IOException("Incomplete request");
            if (next == '\n') break;
            if (bytes.size() >= MAX_REQUEST_BYTES) throw new IOException("Request exceeds byte limit");
            bytes.write(next);
        }
        return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
    }

    private static JSONObject error(String code) {
        try { return new JSONObject().put("version", PROTOCOL_VERSION).put("ok", false).put("error", code); }
        catch (JSONException impossible) { throw new AssertionError("Invalid fixed error envelope"); }
    }

    private static String hex(byte[] bytes) {
        char[] alphabet = "0123456789abcdef".toCharArray();
        char[] result = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            result[i * 2] = alphabet[(bytes[i] & 255) >>> 4];
            result[i * 2 + 1] = alphabet[bytes[i] & 15];
        }
        return new String(result);
    }

    private static void closeSocket(LocalSocket socket) {
        if (socket != null) try { socket.close(); } catch (IOException ignored) { }
    }

    /** Close active clients, listener and watchdog, remove the private token, and allow restart. */
    @Override public void close() {
        synchronized (DebugSdk.class) {
            if (!running) return;
            running = false;
            synchronized (connectionLock) { closeSocket(active); active = null; }
            try { listener.close(); } catch (IOException ignored) { }
            watchdog.shutdownNow();
            context.deleteFile(TOKEN_FILE);
            java.util.Arrays.fill(token, (byte) 0);
            synchronized (stateLock) { state = new JSONObject(); route = ""; events.clear(); }
            if (instance == this) instance = null;
        }
    }
}
