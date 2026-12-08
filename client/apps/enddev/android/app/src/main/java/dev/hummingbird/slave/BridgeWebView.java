package dev.hummingbird.slave;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * Capacitor's WebView, kept "visible" to Chromium while the keep-alive service runs.
 *
 * With the screen off the activity's window becomes invisible, Chromium marks the page hidden, and after a while it
 * stops running the page's tasks (WebSocket messages and plugin results stay queued until the screen comes back on),
 * even though the renderer process itself keeps foreground-service priority. The bridge lives in this page, so
 * while the service is running the window is reported as visible. Without the service, behaviour is unchanged.
 */
public class BridgeWebView extends CapacitorWebView {

    public BridgeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        boolean keep = visibility != View.VISIBLE && KeepAliveService.running;
        super.onWindowVisibilityChanged(keep ? View.VISIBLE : visibility);
    }
}
