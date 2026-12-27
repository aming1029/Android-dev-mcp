package dev.androidmcp.helper;

import android.app.*;
import android.os.*;
import android.content.*;
import android.graphics.Color;
import android.content.pm.PackageManager;
import android.view.View;
import android.widget.*;
import org.json.JSONObject;
import rikka.shizuku.Shizuku;

public final class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status, rootStatus, operationLog;
    private SharedPreferences prefs;
    private boolean active;
    private final Shizuku.OnRequestPermissionResultListener permissionListener = (code, result) -> refresh();
    private int dp(int v) { return (int)(v * getResources().getDisplayMetrics().density); }
    private void addText(LinearLayout layout, String text, int size, int color) {
        TextView view = new TextView(this); view.setText(text); view.setTextSize(size); view.setTextColor(color); view.setPadding(0,dp(8),0,dp(8)); layout.addView(view);
    }
    private Button button(LinearLayout layout, String text, View.OnClickListener action) {
        Button button = new Button(this); button.setText(text); button.setAllCaps(false); button.setOnClickListener(action); layout.addView(button,new LinearLayout.LayoutParams(-1,dp(56))); return button;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); prefs = getSharedPreferences("bridge",MODE_PRIVATE);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.rgb(240,245,250)); getWindow().setNavigationBarColor(Color.rgb(240,245,250)); getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        ScrollView scroll = new ScrollView(this); LinearLayout layout = new LinearLayout(this); layout.setOrientation(LinearLayout.VERTICAL); layout.setPadding(dp(24),dp(32),dp(24),dp(24)); layout.setBackgroundColor(Color.rgb(240,245,250)); scroll.addView(layout); setContentView(scroll);
        addText(layout,"Android Dev MCP",28,Color.rgb(20,40,60));
        addText(layout,"设备上的 Agent 开发助手",16,Color.DKGRAY);
        status = new TextView(this); status.setTextSize(16); status.setPadding(0,dp(20),0,dp(16)); layout.addView(status);
        Switch pause = new Switch(this); pause.setText("暂停 Agent 操作"); pause.setTextSize(18); pause.setChecked(prefs.getBoolean("paused",false)); pause.setPadding(0,dp(12),0,dp(24)); layout.addView(pause);
        pause.setOnCheckedChangeListener((view,checked) -> { prefs.edit().putBoolean("paused",checked).apply(); refresh(); });
        button(layout,"授权 Shizuku",view -> {
            try {
                if (!Shizuku.pingBinder()) { Toast.makeText(this,"请先安装并启动 Shizuku 管理器",Toast.LENGTH_LONG).show(); return; }
                if (Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) Shizuku.requestPermission(100);
                else Toast.makeText(this,"Shizuku 已授权",Toast.LENGTH_SHORT).show();
            } catch(Exception e) { Toast.makeText(this,e.toString(),Toast.LENGTH_LONG).show(); }
        });
        rootStatus = new TextView(this); rootStatus.setTextSize(14); rootStatus.setPadding(0,dp(12),0,dp(12)); layout.addView(rootStatus);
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
        EditText testInput = new EditText(this); testInput.setSingleLine(true); testInput.setHint("输入测试"); testInput.setContentDescription("MCP 输入测试"); layout.addView(testInput);
        addText(layout,"操作记录",20,Color.rgb(20,40,60));
        operationLog = new TextView(this); operationLog.setTextSize(14); operationLog.setText("等待操作记录"); layout.addView(operationLog);
        addText(layout,"中文输入会临时切换输入法并在完成后恢复。Shizuku 和 Root 授权由你在手机上确认。",14,Color.DKGRAY);
        Shizuku.addRequestPermissionResultListener(permissionListener);
        startForegroundService(new Intent(this,BridgeService.class)); refresh();
    }
    private void refresh() {
        boolean available = Shizuku.pingBinder(), granted = false;
        try { granted = available && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED; } catch(Exception ignored) {}
        status.setText("服务已启动 · " + (prefs.getBoolean("paused",false) ? "已暂停" : "等待 / 接受 Agent 连接") + "\nShizuku " + (granted ? "已授权" : available ? "等待授权" : "未启动"));
        try {
            JSONObject snapshot = BridgeService.snapshot();
            if(snapshot != null) {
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
