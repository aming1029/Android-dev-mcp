package dev.androidmcp.helper;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public final class AgentAccessibility extends AccessibilityService {
    private static volatile AgentAccessibility instance;
    private final Handler main=new Handler(Looper.getMainLooper());
    static boolean available() { return instance!=null; }
    @Override protected void onServiceConnected() { instance=this; }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) {}
    @Override public void onInterrupt() {}
    @Override public void onDestroy() { if(instance==this)instance=null; super.onDestroy(); }
    static JSONObject perform(JSONObject request) throws Exception {
        AgentAccessibility service=instance;
        if(service==null)throw new IllegalStateException("请在辅助 APK 设置中启用无障碍控制");
        CountDownLatch done=new CountDownLatch(1); JSONObject[] result={null}; Exception[] error={null};
        Runnable action=() -> {
            try {
                if(service.getSharedPreferences("bridge",MODE_PRIVATE).getBoolean("paused",false))throw new IllegalStateException("手机端已暂停 Agent 操作");
                String type=request.getString("action");
                if(request.optBoolean("wireless",false) && (!service.getSharedPreferences("bridge",MODE_PRIVATE).getBoolean("lanEnabled",false) || !service.getSharedPreferences("bridge",MODE_PRIVATE).getBoolean(type.equals("tree")?"lanRead":"lanControl",true)))throw new IllegalStateException("无线权限已关闭");
                if(type.equals("tree")) { result[0]=service.tree(request.optInt("maxNodes",300)); done.countDown(); return; }
                if(type.equals("tap") || type.equals("swipe") || type.equals("long_press")) {
                    float x=(float)request.getDouble("x"),y=(float)request.getDouble("y");
                    if(x<0 || y<0)throw new IllegalArgumentException("Invalid coordinates");
                    Path path=new Path(); path.moveTo(x,y);
                    if(type.equals("swipe"))path.lineTo((float)request.getDouble("endX"),(float)request.getDouble("endY"));
                    int duration=Math.max(1,Math.min(5000,request.optInt("durationMs",type.equals("tap")?60:500)));
                    boolean accepted=service.dispatchGesture(new GestureDescription.Builder().addStroke(new GestureDescription.StrokeDescription(path,0,duration)).build(),new GestureResultCallback() {
                        @Override public void onCompleted(GestureDescription gesture) { result[0]=new JSONObject(); done.countDown(); }
                        @Override public void onCancelled(GestureDescription gesture) { error[0]=new IllegalStateException("Gesture cancelled. Do not retry automatically."); done.countDown(); }
                    },service.main);
                    if(!accepted)throw new IllegalStateException("Gesture rejected");
                    return;
                }
                boolean success;
                if(type.equals("key")) {
                    String key=request.getString("key").replace("KEYCODE_",""); int global;
                    if(key.equals("BACK")||key.equals("4"))global=GLOBAL_ACTION_BACK;
                    else if(key.equals("HOME")||key.equals("3"))global=GLOBAL_ACTION_HOME;
                    else if(key.equals("APP_SWITCH")||key.equals("187"))global=GLOBAL_ACTION_RECENTS;
                    else if(key.equals("NOTIFICATIONS"))global=GLOBAL_ACTION_NOTIFICATIONS;
                    else throw new IllegalArgumentException("无障碍支持 HOME、BACK、APP_SWITCH、NOTIFICATIONS。其他按键请选 Shizuku 或 Root。");
                    success=service.performGlobalAction(global);
                } else if(type.equals("text")) {
                    AccessibilityNodeInfo node=service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                    if(node==null)throw new IllegalStateException("请先聚焦输入框");
                    try {
                        Bundle args=new Bundle(); args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,request.getString("text"));
                        success=node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args);
                    } finally { node.recycle(); }
                } else throw new IllegalArgumentException("Unknown accessibility action");
                if(!success)throw new IllegalStateException("UI action rejected"); result[0]=new JSONObject();
            } catch(Exception e) { error[0]=e; }
            done.countDown();
        };
        service.main.post(action);
        if(!done.await(8,TimeUnit.SECONDS)) { service.main.removeCallbacks(action); throw new IllegalStateException("UI result is unknown. Do not retry automatically."); }
        if(error[0]!=null)throw error[0]; return result[0];
    }
    private JSONObject tree(int maximum) throws Exception {
        AccessibilityNodeInfo root=getRootInActiveWindow();
        if(root==null)throw new IllegalStateException("没有可读取的前台窗口");
        JSONArray nodes=new JSONArray(); boolean[] truncated={false}; int[] visited={0};
        try {
            visit(root,nodes,Math.max(1,Math.min(1000,maximum)),0,truncated,visited);
            return new JSONObject().put("packageName",root.getPackageName()).put("nodes",nodes).put("truncated",truncated[0]);
        } finally { root.recycle(); }
    }
    private void visit(AccessibilityNodeInfo node,JSONArray nodes,int maximum,int depth,boolean[] truncated,int[] visited) throws Exception {
        if(nodes.length()>=maximum || depth>50 || ++visited[0]>4000) { truncated[0]=true; return; }
        if(node.isVisibleToUser()) {
            Rect rect=new Rect(); node.getBoundsInScreen(rect);
            nodes.put(new JSONObject().put("text",node.isPassword()?"":node.getText()).put("description",node.isPassword()?"":node.getContentDescription())
                .put("resourceId",node.getViewIdResourceName()).put("className",node.getClassName()).put("clickable",node.isClickable()).put("editable",node.isEditable())
                .put("bounds",new JSONObject().put("left",rect.left).put("top",rect.top).put("right",rect.right).put("bottom",rect.bottom)));
        }
        for(int i=0;i<node.getChildCount();i++) {
            if(nodes.length()>=maximum || visited[0]>=4000) { truncated[0]=true; break; }
            AccessibilityNodeInfo child=node.getChild(i);
            if(child!=null)try { visit(child,nodes,maximum,depth+1,truncated,visited); } finally { child.recycle(); }
        }
    }
}
