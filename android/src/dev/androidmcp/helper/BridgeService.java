package dev.androidmcp.helper;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import java.net.ServerSocket;
import java.net.Socket;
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
    private volatile ServerSocket lanServer;
    private volatile ScreenCapture screen;
    private volatile String lanError="";
    private final java.util.Set<Socket> lanClients=ConcurrentHashMap.newKeySet();
    private void notification(boolean sharing) {
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notice=new Notification.Builder(this,"bridge").setContentTitle(sharing?"Android Dev MCP 屏幕共享":"Android Dev MCP 已就绪")
            .setContentText(sharing?"点击管理屏幕共享和无线权限":"点击查看权限或暂停操作").setSmallIcon(android.R.drawable.ic_menu_manage).setContentIntent(open).setOngoing(true).build();
        if(Build.VERSION.SDK_INT>=29)startForeground(1,notice,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC|(sharing?android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION:0));
        else startForeground(1,notice);
    }
    private void startProjection(int resultCode,Intent data) {
        stopProjection();
        ScreenCapture next=new ScreenCapture(this,() -> main.post(() -> { if(screen!=null && !screen.isActive()) { screen=null; notification(false); } }));
        try { notification(true); next.start(resultCode,data); screen=next; event("屏幕共享已启动"); }
        catch(Exception e) { next.close(); notification(false); event("屏幕共享启动失败，请重新授权"); }
    }
    private void stopProjection() {
        ScreenCapture previous=screen; screen=null; if(previous!=null)previous.close(); notification(false);
    }
    public static void setLanEnabled(boolean enabled) { BridgeService service=instance; if(service!=null) service.configureLan(enabled); }
    private synchronized void configureLan(boolean enabled) {
        if(enabled) {
            if(lanServer!=null && !lanServer.isClosed()) return;
            try {
                String token=prefs.getString("lanToken","");
                if(token.isEmpty()) { byte[] bytes=new byte[32]; new java.security.SecureRandom().nextBytes(bytes); StringBuilder hex=new StringBuilder(); for(byte b:bytes)hex.append(String.format(Locale.ROOT,"%02x",b)); token=hex.toString(); prefs.edit().putString("lanToken",token).apply(); }
                lanServer=new ServerSocket(37891,16,java.net.InetAddress.getByName("0.0.0.0")); lanError="";
                final ServerSocket listening=lanServer;
                Thread thread=new Thread(() -> { while(running && !listening.isClosed()) { try { Socket client=listening.accept(); lanClients.add(client); try { workers.execute(() -> handle(client)); } catch(RejectedExecutionException full) { lanClients.remove(client); client.close(); event("局域网连接繁忙"); } } catch(Exception e) { if(!listening.isClosed())event("局域网连接接受失败"); } } },"mcp-lan-listener"); thread.setDaemon(true); thread.start();
            } catch(Exception e) { lanError="局域网服务启动失败，请检查端口或重试"; event(lanError); }
        } else {
            try { if(lanServer!=null)lanServer.close(); } catch(Exception ignored) {} lanServer=null;
            for(Socket client:lanClients)try { client.close(); } catch(Exception ignored) {} lanClients.clear();
        }
    }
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
        notification(false);
        remoteArgs = new Shizuku.UserServiceArgs(new ComponentName(getPackageName(), RemoteShell.class.getName())).daemon(false).processNameSuffix("mcp_shell").version(1);
        running = true;
        configureLan(prefs.getBoolean("lanEnabled",false));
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
        configureLan(prefs.getBoolean("lanEnabled",false));
        if(intent!=null && intent.hasExtra("projectionData")) {
            Intent data=intent.getParcelableExtra("projectionData");
            if(data!=null)startProjection(intent.getIntExtra("projectionCode",Activity.RESULT_CANCELED),data);
        }
        if(intent!=null && intent.getBooleanExtra("stopProjection",false))stopProjection();
        return START_STICKY;
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    private synchronized void event(String message) {
        events.addFirst(new java.text.SimpleDateFormat("HH:mm:ss", Locale.ROOT).format(new Date()) + " " + message);
        while (events.size() > 30) events.removeLast();
    }
    private boolean shizukuGranted() { try { return Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED; } catch (Exception e) { return false; } }
    private JSONObject status() throws Exception {
        JSONObject result = new JSONObject().put("version",3).put("packageName",getPackageName()).put("paused",prefs.getBoolean("paused",false)).put("rootAuthorized",prefs.getBoolean("rootAuthorized",false));
        result.put("shizukuAvailable",Shizuku.pingBinder()).put("shizukuGranted",shizukuGranted());
        result.put("shizukuUid",shizukuGranted() ? Shizuku.getUid() : -1);
        result.put("lastRequestAt",lastRequest);
        result.put("lanEnabled",prefs.getBoolean("lanEnabled",false)).put("lanListening",lanServer!=null && !lanServer.isClosed()).put("lanPort",37891).put("lanError",lanError);
        result.put("screenSharing",screen!=null && screen.isActive()).put("accessibilityEnabled",AgentAccessibility.available());
        result.put("permissions",new JSONObject().put("read",prefs.getBoolean("lanRead",true)).put("control",prefs.getBoolean("lanControl",true)).put("shell",prefs.getBoolean("lanShell",true)));
        android.util.DisplayMetrics metrics=new android.util.DisplayMetrics(); ((android.view.WindowManager)getSystemService(WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(metrics);
        result.put("device",new JSONObject().put("model",Build.MODEL).put("sdk",Build.VERSION.SDK_INT).put("android",Build.VERSION.RELEASE).put("displayWidth",metrics.widthPixels).put("displayHeight",metrics.heightPixels)
            .put("interactive",((PowerManager)getSystemService(POWER_SERVICE)).isInteractive()).put("locked",((KeyguardManager)getSystemService(KEYGUARD_SERVICE)).isKeyguardLocked()));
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
    private void handle(Socket socket) {
        try (Socket client=socket) { client.setSoTimeout(10000); handleStreams(client.getInputStream(),client.getOutputStream(),true); } catch(Exception ignored) {} finally { lanClients.remove(socket); }
    }
    private void handle(LocalSocket socket) {
        try (LocalSocket client=socket) { client.setSoTimeout(10000); handleStreams(client.getInputStream(),client.getOutputStream(),false); } catch(Exception ignored) {}
    }
    private void handleStreams(InputStream inputStream, OutputStream outputStream,boolean wireless) {
        try {

            long readDeadline=SystemClock.elapsedRealtime()+10000;
            ByteArrayOutputStream input = new ByteArrayOutputStream(); int c;
            while ((c = inputStream.read()) != -1 && c != '\n') {
                if(SystemClock.elapsedRealtime()>readDeadline)throw new IOException("Request read deadline exceeded");
                if (input.size() >= 1024 * 1024) throw new IOException("Request too large"); input.write(c);
            }
            JSONObject request = new JSONObject(input.toString("UTF-8")), response;
            // Authentication is selected by the accepted transport, never by a client-supplied field.
            String expected = prefs.getString(wireless?"lanToken":"token", ""), actual = request.optString("token", "");
            if (expected.isEmpty() || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),actual.getBytes(StandardCharsets.UTF_8))) response = new JSONObject().put("ok",false).put("error","Authentication failed");
            else {
                try { request.put("wireless",wireless); response = new JSONObject().put("ok",true).put("result",dispatch(request)); }
                catch (Exception e) { response = new JSONObject().put("ok",false).put("error",e.getMessage() == null ? e.toString() : e.getMessage()); }
            }
            outputStream.write((response.toString()+"\n").getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }
    private Object dispatch(JSONObject request) throws Exception {
        String action = request.getString("action"); lastRequest = System.currentTimeMillis();
        if(request.optBoolean("wireless",false)) {
            if(!prefs.getBoolean("lanEnabled",false))throw new IllegalStateException("局域网连接已关闭");
            String permission=action.equals("shell")?"lanShell":action.equals("status")||action.equals("screen")||action.equals("tree")?"lanRead":"lanControl";
            if(!action.equals("status") && !prefs.getBoolean(permission,true))throw new IllegalStateException("手机端已关闭此无线权限");
        }
        if (action.equals("status")) {
            JSONObject result=status();
            if(request.optBoolean("wireless",false) && !prefs.getBoolean("lanRead",true)) {
                // Keep the authorization handshake available so independently granted
                // control/shell permissions still work when observation is disabled.
                result.remove("device"); result.remove("screenSharing");
                result.put("events",new JSONArray()).put("lastRequestAt",0).put("readRestricted",true);
            }
            return result;
        }
        if(action.equals("lan_config")) {
            if(request.optBoolean("wireless",false))throw new IllegalStateException("此操作仅限本机 ADB 连接");
            return new JSONObject().put("port",37891).put("token",prefs.getString("lanToken",""));
        }
        if (prefs.getBoolean("paused",false)) throw new IllegalStateException("手机端已暂停 Agent 操作");
        if (action.equals("screen")) { ScreenCapture current=screen; if(current==null)throw new IllegalStateException("请先在辅助 APK 中启动屏幕共享"); return current.screenshot(); }
        if (action.equals("tree") || action.equals("tap") || action.equals("swipe") || action.equals("long_press") || action.equals("key") || action.equals("text")) {
            String mode=request.optString("mode","accessibility");
            if(action.equals("tree") || mode.equals("accessibility"))return AgentAccessibility.perform(request);
            int timeout=Math.max(100,Math.min(60000,request.optInt("timeoutMs",30000)));
            return new JSONObject(commands.call(() -> privilegedUi(request,mode,timeout),timeout+9000));
        }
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
            if(request.optBoolean("wireless",false) && (!prefs.getBoolean("lanEnabled",false)||!prefs.getBoolean("lanShell",true)))throw new IllegalStateException("无线命令权限已关闭");
            return privilegedCommand(request.getString("mode"),request.getString("command"),timeout);
    }
    private String privilegedCommand(String mode,String command,int timeout) throws Exception {
            String result;
            if (mode.equals("shizuku")) result = shizuku(command,timeout);
            else if (mode.equals("root")) {
                if (!prefs.getBoolean("rootAuthorized",false)) throw new IllegalStateException("请先在手机端授权 Root");
                result = CommandRunner.run(new String[]{"su","-c",command},timeout);
                JSONObject check = new JSONObject(result);
                if (check.optInt("exitCode") != 0 && check.optString("stderr").toLowerCase(Locale.ROOT).contains("denied")) prefs.edit().putBoolean("rootAuthorized",false).apply();
            } else throw new IllegalArgumentException("Unsupported privilege mode");
            event("执行 " + mode + " 命令"); return new JSONObject(result).put("mode",mode).toString();
    }
    private String checkedUiCommand(String mode,String command,int timeout) throws Exception {
        JSONObject response=new JSONObject(privilegedCommand(mode,command,timeout));
        if(response.optInt("exitCode",-1)!=0 || response.optBoolean("timedOut",false))throw new IllegalStateException("UI 命令失败，结果可能不完整");
        return response.optString("stdout");
    }
    private String privilegedUi(JSONObject request,String mode,int timeout) throws Exception {
        if(prefs.getBoolean("paused",false))throw new IllegalStateException("手机端已暂停 Agent 操作");
        if(request.optBoolean("wireless",false) && (!prefs.getBoolean("lanEnabled",false)||!prefs.getBoolean("lanControl",true)))throw new IllegalStateException("无线控制权限已关闭");
        String action=request.getString("action"),command;
        if(action.equals("text")) {
            String ime=getPackageName()+"/.AgentInputMethod";
            String previous=checkedUiCommand(mode,"settings get secure default_input_method",timeout).trim();
            if(!previous.matches("[a-zA-Z0-9_.$/]+") || previous.equals("null"))throw new IllegalStateException("无法读取原输入法以便恢复");
            String enabled=checkedUiCommand(mode,"ime list -s",timeout); boolean enabledByUs=false;
            try {
                if(!Arrays.asList(enabled.trim().split("\\s+")).contains(ime)) { checkedUiCommand(mode,"ime enable "+ime,timeout); enabledByUs=true; }
                checkedUiCommand(mode,"ime set "+ime,timeout); Thread.sleep(350);
                if(prefs.getBoolean("paused",false) || !prefs.getBoolean("lanControl",true))throw new IllegalStateException("手机端已暂停或关闭控制");
                CountDownLatch latch=new CountDownLatch(1); boolean[] committed={false};
                main.post(() -> { committed[0]=AgentInputMethod.commit(request.optString("text")); latch.countDown(); });
                if(!latch.await(3,TimeUnit.SECONDS)||!committed[0])throw new IllegalStateException("请先聚焦输入框");
                return new JSONObject().put("committed",true).put("mode",mode).toString();
            } finally {
                // Restoration is part of the already authorized input operation, even if LAN is disabled mid-request.
                try { checkedUiCommand(mode,"ime set "+previous,timeout); }
                finally { if(enabledByUs && !previous.equals(ime))checkedUiCommand(mode,"ime disable "+ime,timeout); }
            }
        }
        if(action.equals("key")) {
            String key=request.getString("key"); if(!key.matches("[A-Z0-9_]{1,50}"))throw new IllegalArgumentException("Invalid key");
            command="input keyevent "+key;
        } else {
            int x=request.getInt("x"),y=request.getInt("y");
            int endX=action.equals("swipe")?request.getInt("endX"):x,endY=action.equals("swipe")?request.getInt("endY"):y;
            if(x<0||y<0||endX<0||endY<0||x>32767||y>32767||endX>32767||endY>32767)throw new IllegalArgumentException("Invalid coordinates");
            int duration=Math.max(1,Math.min(5000,request.optInt("durationMs",500)));
            command=action.equals("tap")?"input tap "+x+" "+y:"input swipe "+x+" "+y+" "+endX+" "+endY+" "+duration;
        }
        return privilegedCommand(mode,command,timeout);
    }
    @Override public void onDestroy() {
        instance = null; running = false; ScreenCapture previous=screen; screen=null; if(previous!=null)previous.close();
        configureLan(false); try { if(server != null) server.close(); } catch(Exception ignored) {}
        if (remote != null) try { Shizuku.unbindUserService(remoteArgs,connection,true); } catch(Exception ignored) {}
        commands.close();workers.shutdownNow(); super.onDestroy();
    }
}
