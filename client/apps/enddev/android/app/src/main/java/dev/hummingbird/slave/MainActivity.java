package dev.hummingbird.slave;

import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(KeepAlivePlugin.class);
        registerPlugin(ShutterKeysPlugin.class);
        super.onCreate(savedInstanceState);

        // Keep the WebView renderer at foreground priority when the app is hidden or the screen is off, so the
        // bridge's sockets and Bluetooth traffic are not starved. Capacitor's KeepRunning (default true) keeps
        // JS timers running on pause; nothing here pauses the WebView.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
    }

    // Bluetooth shutter remotes send volume keys; while a viewfinder is open they take the photo instead.
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (ShutterKeysPlugin.handle(event)) return true;
        return super.dispatchKeyEvent(event);
    }
}
