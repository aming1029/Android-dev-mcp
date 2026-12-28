package dev.androidmcp.helper;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.content.pm.PackageManager;
import android.view.View;
import android.widget.*;
import org.json.JSONObject;
import rikka.shizuku.Shizuku;

public final class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status, rootStatus, operationLog, lanDetails;
    private SharedPreferences prefs;
    private boolean active;
    private final Shizuku.OnRequestPermissionResultListener permissionListener = (code, result) -> refresh();
    private int dp(int v) { return (int)(v * getResources().getDisplayMetrics().density); }
    private GradientDrawable surface(int color, int stroke) { GradientDrawable shape = new GradientDrawable(); shape.setColor(color); shape.setCornerRadius(dp(24)); shape.setStroke(dp(1),stroke); return shape; }
    private void addText(LinearLayout layout, String text, int size, int color) {
        TextView view = new TextView(this); view.setText(text); view.setTextSize(size); view.setTextColor(color); view.setPadding(0,dp(8),0,dp(8)); layout.addView(view);
    }
    private Button button(LinearLayout layout, String text, View.OnClickListener action) {
        Button button = new Button(this); button.setText(text); button.setTextColor(Color.rgb(74,67,58)); button.setAllCaps(false); button.setBackground(surface(Color.rgb(255,255,255),Color.rgb(232,225,214))); button.setOnClickListener(action); LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1,dp(56)); params.topMargin=dp(8); button.setElevation(dp(2)); layout.addView(button,params); return button;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); prefs = getSharedPreferences("bridge",MODE_PRIVATE);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        final int ink = Color.rgb(61,55,48), muted = Color.rgb(125,115,102), cream = Color.rgb(248,245,238);
        getWindow().setStatusBarColor(cream); getWindow().setNavigationBarColor(cream); getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        ScrollView scroll = new ScrollView(this); LinearLayout layout = new LinearLayout(this); layout.setOrientation(LinearLayout.VERTICAL); layout.setPadding(dp(20),dp(28),dp(20),dp(24)); layout.setBackgroundColor(cream); scroll.addView(layout); setContentView(scroll);
        TextView title = new TextView(this); title.setText("Android Dev MCP"); title.setTextSize(28); title.setTypeface(null,1); title.setTextColor(ink); title.setPadding(dp(4),dp(4),0,dp(2)); layout.addView(title);
        TextView subtitle = new TextView(this); subtitle.setText("设备上的 Agent 开发助手"); subtitle.setTextSize(15); subtitle.setTextColor(muted); subtitle.setPadding(dp(4),0,0,dp(20)); layout.addView(subtitle);
        LinearLayout statusCard = new LinearLayout(this); statusCard.setOrientation(LinearLayout.VERTICAL); statusCard.setPadding(dp(20),dp(12),dp(20),dp(14)); statusCard.setBackground(surface(Color.argb(224,255,255,255),Color.rgb(232,225,214))); statusCard.setElevation(dp(3)); layout.addView(statusCard,new LinearLayout.LayoutParams(-1,-2));
        status = new TextView(this); status.setTextSize(16); status.setTextColor(ink); status.setPadding(0,dp(8),0,dp(8)); statusCard.addView(status);
        Switch pause = new Switch(this); pause.setText("暂停 Agent 操作"); pause.setTextSize(16); pause.setTextColor(ink); pause.setChecked(prefs.getBoolean("paused",false)); pause.setPadding(0,dp(12),0,dp(12)); statusCard.addView(pause);
        pause.setOnCheckedChangeListener((view,checked) -> { prefs.edit().putBoolean("paused",checked).apply(); refresh(); });
        button(layout,"授权 Shizuku",view -> {
            try {
                if (!Shizuku.pingBinder()) { Toast.makeText(this,"请先安装并启动 Shizuku 管理器",Toast.LENGTH_LONG).show(); return; }
                if (Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) Shizuku.requestPermission(100);
                else Toast.makeText(this,"Shizuku 已授权",Toast.LENGTH_SHORT).show();
            } catch(Exception e) { Toast.makeText(this,e.toString(),Toast.LENGTH_LONG).show(); }
        });
        rootStatus = new TextView(this); rootStatus.setTextSize(14); rootStatus.setTextColor(ink); rootStatus.setPadding(dp(4),dp(12),dp(4),dp(12)); layout.addView(rootStatus);
        addText(layout,"无线连接与权限",20,ink);
        LinearLayout wirelessCard=new LinearLayout(this); wirelessCard.setOrientation(LinearLayout.VERTICAL); wirelessCard.setPadding(dp(16),dp(12),dp(16),dp(16)); wirelessCard.setBackground(surface(Color.argb(224,255,255,255),Color.rgb(232,225,214))); layout.addView(wirelessCard);
        Switch lan = new Switch(this); lan.setText("允许同一局域网连接"); lan.setTextSize(16); lan.setTextColor(ink); lan.setPadding(0,dp(14),0,dp(8)); lan.setChecked(prefs.getBoolean("lanEnabled",false)); wirelessCard.addView(lan);
        lan.setOnCheckedChangeListener((view,enabled) -> { prefs.edit().putBoolean("lanEnabled",enabled).apply(); startForegroundService(new Intent(this,BridgeService.class)); handler.postDelayed(this::refresh,500); });
        addText(wirelessCard,"连接后直接接受已认证电脑的请求。以下权限可随时关闭。",13,muted);
        permission(wirelessCard,"读取状态、屏幕和控件","lanRead",ink);
        permission(wirelessCard,"点击、滑动和文字输入","lanControl",ink);
        permission(wirelessCard,"执行 Shizuku / Root 命令","lanShell",ink);
        button(wirelessCard,"启用无障碍控制",view -> startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        button(wirelessCard,"启动屏幕共享",view -> {
            android.media.projection.MediaProjectionManager manager=(android.media.projection.MediaProjectionManager)getSystemService(MEDIA_PROJECTION_SERVICE);
            startActivityForResult(manager.createScreenCaptureIntent(),734);
        });
        button(wirelessCard,"停止屏幕共享",view -> { startForegroundService(new Intent(this,BridgeService.class).putExtra("stopProjection",true)); handler.postDelayed(this::refresh,300); });
        lanDetails=new TextView(this); lanDetails.setTextSize(13); lanDetails.setTextColor(muted); lanDetails.setTextIsSelectable(true); lanDetails.setPadding(dp(4),dp(12),dp(4),dp(8)); wirelessCard.addView(lanDetails);
        button(wirelessCard,"复制连接配置",view -> {
            try {
                String token=prefs.getString("lanToken","");
                if(token.isEmpty()) { Toast.makeText(this,"请先开启局域网连接",Toast.LENGTH_SHORT).show(); return; }
                JSONObject connection=new JSONObject().put("host",addresses().split("\\n")[0]).put("port",37891).put("token",token);
                ((android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Android Dev MCP",connection.toString()));
                Toast.makeText(this,"连接配置已复制，请仅分享给可信电脑",Toast.LENGTH_SHORT).show();
            } catch(Exception ignored) { Toast.makeText(this,"复制失败，请查看网络地址",Toast.LENGTH_SHORT).show(); }
        });
        button(wirelessCard,"重置访问令牌",view -> {
            prefs.edit().remove("lanToken").apply(); BridgeService.setLanEnabled(false); startForegroundService(new Intent(this,BridgeService.class)); handler.postDelayed(this::refresh,500);
        });
        addText(wirelessCard,"屏幕共享使用系统授权，无障碍控制需在系统设置中启用。无线通道未加密，仅限可信局域网。",13,muted);
        button(layout,"授权并检测 Root",view -> {
            rootStatus.setText("正在请求 Root，请在权限管理器中确认…");
            new Thread(() -> {
                boolean granted = false; String result;
                try { JSONObject response = new JSONObject(CommandRunner.run(new String[]{"su","-c","id"},30000)); granted = response.optInt("exitCode") == 0 && response.optString("stdout").contains("uid=0"); result = granted ? "Root 已授权" : "Root 未授权或不可用"; }
                catch(Exception e) { result = "Root 不可用"; }
                prefs.edit().putBoolean("rootAuthorized",granted).apply(); String message = result;
                handler.post(() -> { rootStatus.setText(message); refresh(); });
            },"root-check").start();
        });
        EditText testInput = new EditText(this); testInput.setSingleLine(true); testInput.setHint("输入测试"); testInput.setTextColor(ink); testInput.setHintTextColor(muted); testInput.setContentDescription("MCP 输入测试"); testInput.setBackground(surface(Color.argb(230,255,255,255),Color.rgb(232,225,214))); testInput.setPadding(dp(16),dp(4),dp(16),dp(4)); LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(-1,dp(56)); inputParams.topMargin=dp(8); layout.addView(testInput,inputParams);
        addText(layout,"操作记录",20,ink);
        LinearLayout logCard = new LinearLayout(this); logCard.setPadding(dp(16),dp(12),dp(16),dp(12)); logCard.setBackground(surface(Color.argb(224,255,255,255),Color.rgb(232,225,214))); layout.addView(logCard);
        operationLog = new TextView(this); operationLog.setTextSize(14); operationLog.setTextColor(ink); operationLog.setText("等待操作记录"); logCard.addView(operationLog);
        TextView note = new TextView(this); note.setText("中文输入会临时切换输入法并在完成后恢复。Shizuku 和 Root 授权由你在手机上确认。"); note.setTextSize(13); note.setTextColor(muted); note.setPadding(dp(4),dp(16),dp(4),0); layout.addView(note);
        Shizuku.addRequestPermissionResultListener(permissionListener);
        startForegroundService(new Intent(this,BridgeService.class)); refresh();
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode==734) {
            if(resultCode==RESULT_OK && data!=null) { startForegroundService(new Intent(this,BridgeService.class).putExtra("projectionCode",resultCode).putExtra("projectionData",data)); Toast.makeText(this,"正在启动屏幕共享",Toast.LENGTH_SHORT).show(); }
            else Toast.makeText(this,"屏幕共享未授权",Toast.LENGTH_SHORT).show();
            refresh();
        }
    }
    private void permission(LinearLayout layout,String label,String key,int ink) {
        Switch control=new Switch(this); control.setText(label); control.setTextColor(ink); control.setTextSize(14); control.setPadding(0,dp(8),0,dp(8)); control.setChecked(prefs.getBoolean(key,true)); layout.addView(control);
        control.setOnCheckedChangeListener((view,enabled) -> prefs.edit().putBoolean(key,enabled).apply());
    }
    private String addresses() {
        java.util.ArrayList<String> addresses=new java.util.ArrayList<>();
        try {
            java.util.Enumeration<java.net.NetworkInterface> interfaces=java.net.NetworkInterface.getNetworkInterfaces();
            while(interfaces.hasMoreElements()) {
                java.net.NetworkInterface item=interfaces.nextElement(); if(!item.isUp() || item.isLoopback())continue;
                java.util.Enumeration<java.net.InetAddress> candidates=item.getInetAddresses();
                while(candidates.hasMoreElements()) {
                    java.net.InetAddress candidate=candidates.nextElement();
                    if(candidate instanceof java.net.Inet4Address && candidate.isSiteLocalAddress()) {
                        if(item.getName().startsWith("wlan"))addresses.add(0,candidate.getHostAddress()); else addresses.add(candidate.getHostAddress());
                    }
                }
            }
        } catch(Exception ignored) {}
        return addresses.isEmpty()?"未找到局域网地址":android.text.TextUtils.join("\n",addresses);
    }
    private void refresh() {
        boolean available = Shizuku.pingBinder(), granted = false;
        try { granted = available && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED; } catch(Exception ignored) {}
        status.setText("服务已启动 · " + (prefs.getBoolean("paused",false) ? "已暂停" : "等待 / 接受 Agent 连接") + "\nShizuku " + (granted ? "已授权" : available ? "等待授权" : "未启动"));
        try {
            JSONObject snapshot = BridgeService.snapshot();
            if(snapshot != null) {
                lanDetails.setText((snapshot.optBoolean("lanListening")?"局域网监听中":"局域网未启动")+" · 端口 37891\n"+addresses()+"\n访问令牌已隐藏，使用「复制连接配置」获取\n屏幕共享 "+(snapshot.optBoolean("screenSharing")?"已启动":"已停止")+" · 无障碍 "+(snapshot.optBoolean("accessibilityEnabled")?"已启用":"未启用")+"\n"+snapshot.optString("lanError"));
                boolean connected = System.currentTimeMillis() - snapshot.optLong("lastRequestAt") < 30000;
                status.setText("连接" + (connected ? "活跃" : "待命") + " · " + (prefs.getBoolean("paused",false) ? "已暂停" : "允许 Agent 操作") + "\nShizuku " + (granted ? "已授权" : available ? "等待授权" : "未启动"));
                org.json.JSONArray events = snapshot.getJSONArray("events"); StringBuilder text = new StringBuilder();
                for(int i=0;i<Math.min(events.length(),8);i++) text.append(events.getString(i)).append('\n');
                operationLog.setText(text.length()==0 ? "暂无操作记录" : text.toString().trim());
            }
        } catch(Exception ignored) {}
        rootStatus.setText(prefs.getBoolean("rootAuthorized",false) ? "Root 已授权" : "Root 尚未授权");
    }
    private final Runnable ticker = new Runnable() { public void run() { if(active) { refresh(); handler.postDelayed(this,2000); } } };
    @Override public void onResume() { super.onResume(); active=true; handler.post(ticker); }
    @Override public void onPause() { active=false; handler.removeCallbacks(ticker); super.onPause(); }
    @Override public void onDestroy() { Shizuku.removeRequestPermissionResultListener(permissionListener); super.onDestroy(); }
}
