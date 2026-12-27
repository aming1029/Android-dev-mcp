package dev.androidmcp.helper;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;
import rikka.shizuku.Shizuku;

public final class BridgeService extends Service {
    private static volatile BridgeService instance;
    public static JSONObject snapshot() { try { return instance == null ? null : instance.status(); } catch(Exception e) { return null; } }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(6,6,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<Runnable>(12));
    private final CommandGate commands = new CommandGate(2);
    private volatile boolean running;
    private volatile IBinder remote;
    private LocalServerSocket server;
    private SharedPreferences prefs;
    private volatile long lastRequest;
    private final ArrayDeque<String> events = new ArrayDeque<>();
    private Shizuku.UserServiceArgs remoteArgs;
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) { remote = binder; }
        @Override public void onServiceDisconnected(ComponentName name) { remote = null; }
    };
    @Override public void onCreate() {
        super.onCreate(); instance = this; prefs = getSharedPreferences("bridge", MODE_PRIVATE);
        NotificationManager manager = (NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        manager.createNotificationChannel(new NotificationChannel("bridge", "Android 开发连接", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        startForeground(1, new Notification.Builder(this, "bridge").setContentTitle("Android Dev MCP 已就绪").setContentText("点击查看权限或暂停操作").setSmallIcon(android.R.drawable.ic_menu_manage).setContentIntent(open).setOngoing(true).build());
        remoteArgs = new Shizuku.UserServiceArgs(new ComponentName(getPackageName(), RemoteShell.class.getName())).daemon(false).processNameSuffix("mcp_shell").version(1);
        running = true;
        Thread listener = new Thread(() -> {
            try {
                server = new LocalServerSocket("android_dev_mcp_helper");
                while (running) {
                    LocalSocket socket = server.accept();
                    try { workers.execute(() -> handle(socket)); }
                    catch(RejectedExecutionException full) { socket.close();event("连接繁忙，已拒绝额外请求"); }
                }
            } catch (Exception e) { if (running) event("连接服务异常 " + e.getClass().getSimpleName()); }
        }, "mcp-listener");
        listener.setDaemon(true); listener.start();
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("token")) {
            String token = intent.getStringExtra("token");
            if (token != null && token.matches("[a-f0-9]{64}")) prefs.edit().putString("token", token).apply();
        }
        return START_STICKY;
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    private synchronized void event(String message) {
        events.addFirst(new java.text.SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(new Date()) + " " + message);
        while (events.size() > 30) events.removeLast();
    }
    private boolean shizukuGranted() { try { return Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED; } catch (Exception e) { return false; } }
    private JSONObject status() throws Exception {
        JSONObject result = new JSONObject().put("version",2).put("packageName",getPackageName()).put("paused",prefs.getBoolean("paused",false)).put("rootAuthorized",prefs.getBoolean("rootAuthorized",false));
        result.put("shizukuAvailable",Shizuku.pingBinder()).put("shizukuGranted",shizukuGranted());
        result.put("shizukuUid",shizukuGranted() ? Shizuku.getUid() : -1);
        result.put("lastRequestAt",lastRequest);
        result.put("activeCommands",commands.activeCount()).put("activeConnections",workers.getActiveCount()).put("queuedConnections",workers.getQueue().size());
        synchronized(this) { result.put("events",new JSONArray(events)); }
        return result;
    }
    private String shizuku(String command, int timeout) throws Exception {
        if (!shizukuGranted()) throw new IllegalStateException("Shizuku 未启动或未授权");
        if (remote == null || !remote.isBinderAlive()) {
            main.post(() -> { try { Shizuku.bindUserService(remoteArgs, connection); } catch(Exception e) { event("Shizuku 服务连接失败"); } });
            long deadline = System.currentTimeMillis() + 7000;
            while ((remote == null || !remote.isBinderAlive()) && System.currentTimeMillis() < deadline) Thread.sleep(50);
        }
        IBinder binder = remote;
        if (binder == null || !binder.isBinderAlive()) throw new IllegalStateException("Shizuku user service unavailable");
        Parcel request = Parcel.obtain(), reply = Parcel.obtain();
        try {
            request.writeInterfaceToken(RemoteShell.DESCRIPTOR); request.writeString(command); request.writeInt(timeout);
            if (!binder.transact(IBinder.FIRST_CALL_TRANSACTION, request, reply, 0)) throw new IllegalStateException("User service transaction failed");
            reply.readException(); return reply.readString();
        } finally { request.recycle(); reply.recycle(); }
    }
    private void handle(LocalSocket socket) {
        try (LocalSocket client = socket) {
            client.setSoTimeout(10000);
            long readDeadline=SystemClock.elapsedRealtime()+10000;
            ByteArrayOutputStream input = new ByteArrayOutputStream(); int c;
            while ((c = client.getInputStream().read()) != -1 && c != '\n') {
                if(SystemClock.elapsedRealtime()>readDeadline)throw new IOException("Request read deadline exceeded");
                if (input.size() >= 1024 * 1024) throw new IOException("Request too large"); input.write(c);
            }
            JSONObject request = new JSONObject(input.toString("UTF-8")), response;
            String expected = prefs.getString("token", ""), actual = request.optString("token", "");
            if (expected.isEmpty() || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),actual.getBytes(StandardCharsets.UTF_8))) response = new JSONObject().put("ok",false).put("error","Authentication failed");
            else {
                try { response = new JSONObject().put("ok",true).put("result",dispatch(request)); }
                catch (Exception e) { response = new JSONObject().put("ok",false).put("error",e.getMessage() == null ? e.toString() : e.getMessage()); }
            }
            client.getOutputStream().write((response.toString()+"\n").getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }
    private Object dispatch(JSONObject request) throws Exception {
        String action = request.getString("action"); lastRequest = System.currentTimeMillis();
        if (action.equals("status")) return status();
        if (prefs.getBoolean("paused",false)) throw new IllegalStateException("手机端已暂停 Agent 操作");
        if (action.equals("event")) { event(request.optString("message","操作").substring(0,Math.min(120,request.optString("message","操作").length()))); return true; }
        if (action.equals("input")) {
            CountDownLatch latch = new CountDownLatch(1); boolean[] success = {false};
            main.post(() -> { success[0] = AgentInputMethod.commit(request.optString("text")); latch.countDown(); });
            if (!latch.await(3,TimeUnit.SECONDS) || !success[0]) throw new IllegalStateException("没有可编辑输入框，请先聚焦输入框");
            event("输入文字"); return new JSONObject().put("committed",true);
        }
        if (action.equals("shell")) {
            int timeout = Math.max(100,Math.min(60000,request.optInt("timeoutMs",30000)));
            return new JSONObject(commands.call(() -> executeShell(request,timeout),timeout+9000));
        }
        throw new IllegalArgumentException("Unknown action");
    }
    private String executeShell(JSONObject request,int timeout) throws Exception {
            if(prefs.getBoolean("paused",false))throw new IllegalStateException("手机端已暂停 Agent 操作");
            String mode = request.getString("mode"); String result;
            if (mode.equals("shizuku")) result = shizuku(request.getString("command"),timeout);
            else if (mode.equals("root")) {
                if (!prefs.getBoolean("rootAuthorized",false)) throw new IllegalStateException("请先在手机端授权 Root");
                result = CommandRunner.run(new String[]{"su","-c",request.getString("command")},timeout);
                JSONObject check = new JSONObject(result);
                if (check.optInt("exitCode") != 0 && check.optString("stderr").toLowerCase(Locale.ROOT).contains("denied")) prefs.edit().putBoolean("rootAuthorized",false).apply();
            } else throw new IllegalArgumentException("Unsupported privilege mode");
            event("执行 " + mode + " 命令"); return new JSONObject(result).put("mode",mode).toString();
    }
    @Override public void onDestroy() {
        instance = null; running = false; try { if(server != null) server.close(); } catch(Exception ignored) {}
        if (remote != null) try { Shizuku.unbindUserService(remoteArgs,connection,true); } catch(Exception ignored) {}
        commands.close();workers.shutdownNow(); super.onDestroy();
    }
}
