package dev.androidmcp.helper;

import android.inputmethodservice.InputMethodService;
import android.view.inputmethod.InputConnection;

public final class AgentInputMethod extends InputMethodService {
    private static AgentInputMethod instance;
    @Override public void onCreate() { super.onCreate(); instance = this; }
    @Override public void onDestroy() { instance = null; super.onDestroy(); }
    public static boolean commit(String text) {
        InputConnection connection = instance == null ? null : instance.getCurrentInputConnection();
        return connection != null && connection.commitText(text, 1);
    }
}
