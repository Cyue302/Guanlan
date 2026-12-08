package com.guanlan.research.mobile;

import android.content.res.Configuration;
import androidx.core.content.ContextCompat;
import androidx.core.util.Consumer;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import android.view.View;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DeviceProfile")
public class DeviceProfilePlugin extends Plugin {
    private final DurableStore durableStore = new DurableStore();
    private final OAuthCallback oauth = new OAuthCallback();
    private TVLogin tv;
    private final BoundedHttp requests = new BoundedHttp();
    private WindowInfoTrackerCallbackAdapter tracker;
    private boolean foldable;
    private boolean listening;
    private String lastProfile = "";
    private Insets safeInsets = Insets.NONE;
    private View insetView;
    private final Consumer<WindowLayoutInfo> listener = info -> {
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (feature instanceof FoldingFeature) foldable = true;
        }
        emitProfile();
    };

    @Override public void load() {
        getActivity().runOnUiThread(() -> {
            tv = new TVLogin(getActivity());
            insetView = getActivity().getWindow().getDecorView();
            // One inset owner on every WebView version: paint edge-to-edge,
            // report system geometry to CSS, and reserve only the keyboard natively.
            ViewCompat.setOnApplyWindowInsetsListener(insetView, (view, insets) -> {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime());
                safeInsets = Insets.of(bars.left, bars.top, bars.right, keyboard ? 0 : bars.bottom);
                view.setPadding(0, 0, 0, keyboard ? insets.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0);
                emitProfile();
                return new WindowInsetsCompat.Builder(insets)
                    .setInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(), Insets.NONE).build();
            });
            ViewCompat.requestApplyInsets(insetView);
        });
        tracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(getContext()));
        startListening();
    }
    private void startListening() {
        if (tracker != null && !listening) {
            listening = true;
            tracker.addWindowLayoutInfoListener(getActivity(), ContextCompat.getMainExecutor(getContext()), listener);
        }
    }
    private JSObject profile() {
        Configuration config = getContext().getResources().getConfiguration();
        int width = config.screenWidthDp, height = config.screenHeightDp;
        boolean large = Math.min(width, height) >= 600;
        JSObject result = new JSObject();
        result.put("platform", "android");
        result.put("width", width); result.put("height", height);
        result.put("foldable", foldable); result.put("expanded", foldable && large);
        result.put("tablet", !foldable && large); result.put("phone", !large);
        float density = getContext().getResources().getDisplayMetrics().density;
        JSObject safe = new JSObject();
        safe.put("top", safeInsets.top / density); safe.put("right", safeInsets.right / density);
        safe.put("bottom", safeInsets.bottom / density); safe.put("left", safeInsets.left / density);
        result.put("safeArea", safe);
        return result;
    }
    private void emitProfile() {
        JSObject value = profile();
        if (!value.toString().equals(lastProfile)) {
            lastProfile = value.toString();
            notifyListeners("profileChanged", value);
        }
    }
    @PluginMethod public void oauthListen(PluginCall call) { try { call.resolve(oauth.start(call.getString("state", ""))); } catch (Exception e) { call.reject("Could not open device OAuth callback"); } }
    @PluginMethod public void oauthState(PluginCall call) { try { call.resolve(oauth.status(call.getString("state", ""))); } catch (Exception e) { call.reject("OAuth attempt expired"); } }
    @PluginMethod public void oauthClose(PluginCall call) { oauth.close(); call.resolve(); }
    @PluginMethod public void openExternal(PluginCall call) {
        android.net.Uri url = android.net.Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme()) || !java.util.Arrays.asList("auth.openai.com", "chatgpt.com", "accounts.google.com").contains(url.getHost())) { call.reject("Unsupported authorization URL"); return; }
        getActivity().runOnUiThread(() -> { try { getActivity().startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, url)); call.resolve(); } catch (Exception e) { call.reject("Could not open official browser"); } });
    }
    @PluginMethod public void tvOpen(PluginCall call) { getActivity().runOnUiThread(() -> { try { tv.open(call.getString("id", ""), call.getString("language", "en")); call.resolve(); } catch (Exception e) { call.reject(e.getMessage()); } }); }
    @PluginMethod public void tvState(PluginCall call) { getActivity().runOnUiThread(() -> { try { call.resolve(tv.state(call.getString("id", ""))); } catch (Exception e) { call.reject(e.getMessage()); } }); }
    @PluginMethod public void tvClose(PluginCall call) { getActivity().runOnUiThread(() -> { tv.close(call.getString("id", "")); call.resolve(); }); }
    @PluginMethod public void request(PluginCall call) { requests.submit(call); }
    @PluginMethod public void cancelRequest(PluginCall call) { requests.cancel(call.getString("requestId", "")); call.resolve(); }
    @PluginMethod public void store(PluginCall call) { durableStore.submit(getContext(), call); }
    @PluginMethod public void getProfile(PluginCall call) { call.resolve(profile()); }
    @Override protected void handleOnConfigurationChanged(Configuration config) { emitProfile(); }
    @Override protected void handleOnStart() { startListening(); }
    @Override protected void handleOnStop() {
        if (tracker != null && listening) tracker.removeWindowLayoutInfoListener(listener);
        listening = false;
    }
    @Override protected void handleOnDestroy() { handleOnStop(); durableStore.close(); tracker = null; requests.close(); oauth.destroy(); getActivity().runOnUiThread(() -> { if (insetView != null) ViewCompat.setOnApplyWindowInsetsListener(insetView, null); insetView = null; if (tv != null) tv.destroy(); }); }
}
