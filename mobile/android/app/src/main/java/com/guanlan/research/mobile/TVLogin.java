package com.guanlan.research.mobile;

import android.app.Activity;
import android.app.Dialog;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.ProfileStore;
import androidx.webkit.Profile;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;

/** Separate short-lived profile; no native bridge, credentials, or app data exposed to web pages. */
final class TVLogin {
    private static final String PROFILE = "guanlan-tv-login";
    private final Activity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Dialog dialog;
    private WebView web;
    private CookieManager cookies;
    private Profile profile;
    private boolean clearing;
    private String id = "", state = "cancelled", cookie = "";
    private final Runnable expire = () -> finish(false);
    TVLogin(Activity activity) { this.activity = activity; cleanProfile(); }
    private void cleanProfile() {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            ProfileStore store = ProfileStore.getInstance();
            if (store.getAllProfileNames().contains(PROFILE)) {
                try { store.deleteProfile(PROFILE); }
                catch (IllegalStateException loaded) { clearData(store.getProfile(PROFILE)); }
            }
        }
    }
    private void clearData(Profile value) {
        if (value == null) return;
        clearing = true;
        value.getWebStorage().deleteAllData();
        CookieManager manager = value.getCookieManager();
        manager.removeAllCookies(removed -> { manager.flush(); clearing = false; });
    }
    void open(String value, String language) {
        boolean zh = language.startsWith("zh");
        java.util.UUID.fromString(value);
        if (clearing) throw new IllegalStateException("登录资料正在清理，请稍后重试");
        if (web != null) throw new IllegalStateException("Login window already open");
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) throw new IllegalStateException("请更新 Android System WebView 后登录 TradingView");
        id = value; state = "open"; cookie = "";
        web = new WebView(activity); WebViewCompat.setProfile(web, PROFILE);
        profile = WebViewCompat.getProfile(web); cookies = profile.getCookieManager();
        web.getSettings().setJavaScriptEnabled(true); web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false); web.getSettings().setAllowContentAccess(false);
        web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl(); String host = url.getHost();
                return !"https".equals(url.getScheme()) || request.isForMainFrame() && !("tradingview.com".equals(host) || host != null && host.endsWith(".tradingview.com"));
            }
        });
        LinearLayout content = new LinearLayout(activity); content.setOrientation(LinearLayout.VERTICAL);
        LinearLayout toolbar = new LinearLayout(activity);
        Button cancel = new Button(activity); cancel.setText(zh ? "取消" : "Cancel"); cancel.setOnClickListener(v -> finish(false));
        TextView title = new TextView(activity); title.setText(zh ? "TradingView 官方登录" : "TradingView sign-in");
        Button done = new Button(activity); done.setText(zh ? "完成" : "Done"); done.setOnClickListener(v -> finish(true));
        toolbar.addView(cancel); toolbar.addView(title, new LinearLayout.LayoutParams(0, -2, 1)); toolbar.addView(done);
        content.addView(toolbar); content.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        dialog = new Dialog(activity); dialog.setContentView(content); dialog.setOnCancelListener(d -> finish(false));
        dialog.show(); dialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        web.loadUrl("https://www.tradingview.com/accounts/signin/"); handler.postDelayed(expire, 300000);
    }
    private void finish(boolean complete) {
        if (web == null) return;
        handler.removeCallbacks(expire);
        cookie = complete ? cookies.getCookie("https://www.tradingview.com/") : "";
        if (cookie == null) cookie = "";
        state = complete ? "complete" : "cancelled";
        web.stopLoading(); web.clearCache(true); web.clearHistory(); clearData(profile); profile = null; web.setWebViewClient(null); ((ViewGroup)web.getParent()).removeView(web); web.destroy(); web = null; cookies = null;
        if (dialog != null) { dialog.setOnCancelListener(null); dialog.dismiss(); dialog = null; }
        // Android forbids deleteProfile once getProfile loaded it in this process.
        // Clear cookies/storage now; remove the unused directory on the next launch.
    }
    JSObject state(String value) {
        if (!id.equals(value)) throw new IllegalArgumentException("Login request expired");
        JSObject result = new JSObject(); result.put("state", state); result.put("cookie", cookie);
        if (!state.equals("open")) { cookie = ""; state = "cancelled"; }
        return result;
    }
    void close(String value) { if (id.equals(value)) { finish(false); id = ""; cookie = ""; } }
    void destroy() { finish(false); cookie = ""; handler.removeCallbacksAndMessages(null); }
}
