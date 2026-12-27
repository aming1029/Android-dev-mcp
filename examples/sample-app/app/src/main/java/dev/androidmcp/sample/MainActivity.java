package dev.androidmcp.sample;
import android.app.Activity;
import android.os.Bundle;
import android.content.pm.ApplicationInfo;
import android.text.Editable;
import android.text.TextWatcher;
import android.widget.*;
import dev.androidmcp.debug.DebugSdk;
import org.json.JSONObject;
import org.json.JSONException;
import java.io.IOException;
public final class MainActivity extends Activity {
    private int count;
    private int inputLength;
    private DebugSdk debug;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            try {
                debug = DebugSdk.start(getApplicationContext());
                debug.setRoute("sample/main");
                publishDebugState("screen_opened");
            } catch (IOException | IllegalStateException ignored) { debug = null; }
        }
        LinearLayout layout = new LinearLayout(this); layout.setOrientation(1); layout.setPadding(48,80,48,48);
        TextView title = new TextView(this); title.setText("MCP 开发测试"); title.setTextSize(28); layout.addView(title);
        TextView counter = new TextView(this); counter.setText("计数 0"); counter.setTextSize(22); layout.addView(counter);
        Button button = new Button(this); button.setText("增加计数"); button.setContentDescription("增加计数"); layout.addView(button);
        button.setOnClickListener(v -> {
            counter.setText("计数 " + (++count));
            publishDebugState("counter_incremented");
        });
        EditText input = new EditText(this); input.setHint("测试输入"); input.setContentDescription("测试输入"); layout.addView(input);
        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence text, int start, int before, int count) {
                inputLength = text.length();
                publishDebugState("input_length_changed");
            }
            @Override public void afterTextChanged(Editable text) { }
        });
        setContentView(layout);
    }

    private void publishDebugState(String event) {
        if (debug == null) return;
        try {
            JSONObject values = new JSONObject().put("counter", count).put("inputLength", inputLength);
            debug.setState(values);
            debug.recordEvent(event, values);
        } catch (JSONException | IllegalStateException ignored) { }
    }
}
