package dev.androidmcp.sample;
import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
public final class MainActivity extends Activity {
    private int count;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout = new LinearLayout(this); layout.setOrientation(1); layout.setPadding(48,80,48,48);
        TextView title = new TextView(this); title.setText("MCP 开发测试"); title.setTextSize(28); layout.addView(title);
        TextView counter = new TextView(this); counter.setText("计数 0"); counter.setTextSize(22); layout.addView(counter);
        Button button = new Button(this); button.setText("增加计数"); button.setContentDescription("增加计数"); layout.addView(button);
        button.setOnClickListener(v -> counter.setText("计数 " + (++count)));
        EditText input = new EditText(this); input.setHint("测试输入"); input.setContentDescription("测试输入"); layout.addView(input);
        setContentView(layout);
    }
}
