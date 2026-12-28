package dev.androidmcp.helper;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import java.io.ByteArrayOutputStream;
import org.json.JSONObject;

/** Owns one projection session. Frames are drained even when nobody is requesting a screenshot. */
final class ScreenCapture implements AutoCloseable {
    private final Context context;
    private final HandlerThread thread = new HandlerThread("mcp-screen");
    private final Handler handler;
    private final Runnable stopped;
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private volatile Frame frame;
    private volatile boolean active;
    private int width, height;
    private long lastFrame;
    private static final class Frame {
        final byte[] bytes;
        final int width, height, displayWidth, displayHeight;
        final long at;
        Frame(byte[] bytes,int width,int height,int displayWidth,int displayHeight) {
            this.bytes=bytes; this.width=width; this.height=height;
            this.displayWidth=displayWidth; this.displayHeight=displayHeight; at=System.currentTimeMillis();
        }
    }
    ScreenCapture(Context context,Runnable stopped) {
        this.context=context; this.stopped=stopped; thread.start(); handler=new Handler(thread.getLooper());
    }
    boolean isActive() { return active; }
    void start(int code,Intent data) throws Exception {
        MediaProjectionManager manager=(MediaProjectionManager)context.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        projection=manager.getMediaProjection(code,data);
        if(projection==null)throw new IllegalStateException("Screen sharing was not granted");
        projection.registerCallback(new MediaProjection.Callback() {
            @Override public void onStop() { close(); stopped.run(); }
        },handler);
        DisplayMetrics metrics=metrics(); width=metrics.widthPixels; height=metrics.heightPixels;
        reader=newReader(width,height);
        display=projection.createVirtualDisplay("android-dev-mcp",width,height,metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,reader.getSurface(),null,handler);
        active=true;
    }
    private DisplayMetrics metrics() {
        DisplayMetrics result=new DisplayMetrics();
        ((WindowManager)context.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(result);
        return result;
    }
    private ImageReader newReader(int w,int h) {
        ImageReader next=ImageReader.newInstance(w,h,PixelFormat.RGBA_8888,2);
        next.setOnImageAvailableListener(this::readFrame,handler); return next;
    }
    private synchronized void readFrame(ImageReader source) {
        if(!active || source!=reader)return;
        try(Image image=source.acquireLatestImage()) {
            if(image==null)return;
            DisplayMetrics metrics=metrics();
            if(metrics.widthPixels!=width || metrics.heightPixels!=height) {
                // Reuse the virtual display. A projection consent token may create only one display.
                width=metrics.widthPixels; height=metrics.heightPixels; frame=null;
                ImageReader previous=reader; reader=newReader(width,height);
                display.resize(width,height,metrics.densityDpi); display.setSurface(reader.getSurface()); previous.close();
                return;
            }
            long now=SystemClock.elapsedRealtime(); if(now-lastFrame<200)return; lastFrame=now;
            Image.Plane plane=image.getPlanes()[0];
            int paddedWidth=plane.getRowStride()/plane.getPixelStride();
            Bitmap padded=Bitmap.createBitmap(paddedWidth,image.getHeight(),Bitmap.Config.ARGB_8888);
            Bitmap cropped=null,scaled=null;
            try {
                padded.copyPixelsFromBuffer(plane.getBuffer());
                cropped=Bitmap.createBitmap(padded,0,0,image.getWidth(),image.getHeight());
                double ratio=Math.min(1.0,1440.0/Math.max(cropped.getWidth(),cropped.getHeight()));
                scaled=Bitmap.createScaledBitmap(cropped,Math.max(1,(int)(cropped.getWidth()*ratio)),Math.max(1,(int)(cropped.getHeight()*ratio)),true);
                ByteArrayOutputStream bytes=new ByteArrayOutputStream(); scaled.compress(Bitmap.CompressFormat.JPEG,80,bytes);
                frame=new Frame(bytes.toByteArray(),scaled.getWidth(),scaled.getHeight(),width,height);
            } finally {
                if(scaled!=null && scaled!=cropped && scaled!=padded)scaled.recycle();
                if(cropped!=null && cropped!=padded)cropped.recycle(); padded.recycle();
            }
        } catch(Exception ignored) { frame=null; }
    }
    JSONObject screenshot() throws Exception {
        if(!active)throw new IllegalStateException("请先在辅助 APK 中启动屏幕共享");
        long deadline=SystemClock.elapsedRealtime()+3000;
        while(active && frame==null && SystemClock.elapsedRealtime()<deadline)Thread.sleep(30);
        Frame current=frame;
        if(!active || current==null)throw new IllegalStateException("屏幕共享已停止或尚未收到画面");
        return new JSONObject().put("data",android.util.Base64.encodeToString(current.bytes,android.util.Base64.NO_WRAP))
            .put("mimeType","image/jpeg").put("width",current.width).put("height",current.height)
            .put("displayWidth",current.displayWidth).put("displayHeight",current.displayHeight)
            .put("coordinateScaleX",(double)current.displayWidth/current.width)
            .put("coordinateScaleY",(double)current.displayHeight/current.height).put("capturedAt",current.at);
    }
    @Override public synchronized void close() {
        active=false; frame=null;
        if(display!=null) { display.release(); display=null; }
        if(reader!=null) { reader.close(); reader=null; }
        MediaProjection previous=projection; projection=null;
        if(previous!=null)previous.stop(); thread.quitSafely();
    }
}
