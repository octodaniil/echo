package io.github.octodaniil.echo;

import android.Manifest;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** JS side: src/renderer/src/platform/callService.ts. Starts / stops {@link CallService}. */
@CapacitorPlugin(
    name = "EchoCall",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class EchoCallPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        // Android 13+: the call notification (and chat notifications) need this permission.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "afterNotificationPermission");
            return;
        }
        startService(call);
    }

    @PermissionCallback
    private void afterNotificationPermission(PluginCall call) {
        // The service runs either way; without the permission its notification is just hidden.
        startService(call);
    }

    private void startService(PluginCall call) {
        try {
            CallService.start(getContext(), call.getString("channel", ""));
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось запустить звонок в фоне: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        CallService.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("model", Build.MANUFACTURER + " " + Build.MODEL);
        call.resolve(r);
    }
}
