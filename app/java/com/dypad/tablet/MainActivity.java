package com.dypad.tablet;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewCompat;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 抖音平板版 —— WebView 容器，加载抖音网页版，内置「抖音优化」油猴脚本运行时。
 *
 * 注入方式：androidx.webkit 的 addDocumentStartJavaScript 在页面任何脚本运行之前，
 * 把 GM 运行时 + 油猴脚本注入页面主世界；老 WebView 不支持时退回 evaluateJavascript。
 */
public class MainActivity extends Activity {

    private static final String HOME_URL = "https://www.douyin.com/";
    private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                    + "Chrome/131.0.0.0 Safari/537.36";
    private static final int REQ_FILE_CHOOSER = 1001;

    private FrameLayout rootLayout;
    private FrameLayout contentFrame;
    private WebView webView;
    private FrameLayout loadingOverlay;
    private SplashView splashView;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    private PadBridge bridge;
    private String injectedBundle;
    private String injectionMode = "document-start";
    private boolean hasLoadedOnce;
    private boolean debuggableApp;
    private long lastBackPressed;
    private ValueCallback<Uri[]> filePathCallback;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService ioPool = Executors.newCachedThreadPool();

    /** 页面内是否有视频正在播放（含直播）；WebView 播放视频不会自动持有唤醒锁 */
    private static final String PLAYING_CHECK_JS =
            "(function(){try{var vs=document.querySelectorAll('video');"
                    + "for(var i=0;i<vs.length;i++){var v=vs[i];"
                    + "if(!v.paused&&!v.ended&&v.readyState>2&&v.videoWidth>0)return '1';}"
                    + "return '0';}catch(e){return '0';}})()";

    private volatile boolean keepScreenPollActive;
    private boolean keepScreenOn;

    /** 统一入口：Window 级 FLAG_KEEP_SCREEN_ON + WebView keepScreenOn 双保险 */
    private void setKeepAwake(boolean on) {
        if (on == keepScreenOn) return;
        keepScreenOn = on;
        if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (webView != null) webView.setKeepScreenOn(true);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (webView != null) webView.setKeepScreenOn(false);
        }
    }

    private final Runnable keepScreenPoll = new Runnable() {
        @Override
        public void run() {
            if (!keepScreenPollActive || webView == null) {
                keepScreenPollActive = false;
                return;
            }
            // 全屏播放时 WebView 已被隐藏，无需再进渲染进程执行 JS
            if (customView != null) {
                setKeepAwake(true);
                mainHandler.postDelayed(this, 5000L);
                return;
            }
            webView.evaluateJavascript(PLAYING_CHECK_JS, value -> {
                if (!keepScreenPollActive) return;
                boolean playing = "\"1\"".equals(value) || customView != null;
                setKeepAwake(playing);
                // 降频到 5s：页面内看门狗已事件驱动，原生只做兜底，
                // 避免频繁进入渲染进程主线程抢占视频帧时间
                mainHandler.postDelayed(this, 5000L);
            });
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#161823"));
        window.setNavigationBarColor(Color.parseColor("#161823"));

        debuggableApp = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        bridge = new PadBridge();
        injectedBundle = readAsset("pad_bundle.js");

        buildUi();
        setupWebView();
        loadHome();
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            Toast.makeText(this, "内置脚本包缺失：" + e.getMessage(), Toast.LENGTH_LONG).show();
            return "";
        }
    }

    private void buildUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#161823"));
        setContentView(rootLayout);

        // 内容避让状态栏 / 刘海 / 底部手势条，避免与网页内容重叠
        rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bar = insets.getInsets(
                        WindowInsets.Type.statusBars()
                                | WindowInsets.Type.displayCutout()
                                | WindowInsets.Type.navigationBars());
                v.setPadding(0, bar.top, 0, bar.bottom);
                return WindowInsets.CONSUMED;
            }
            android.graphics.Insets sys = insets.getSystemWindowInsets();
            v.setPadding(0, sys.top, 0, sys.bottom);
            return insets.consumeSystemWindowInsets();
        });

        contentFrame = new FrameLayout(this);
        rootLayout.addView(contentFrame, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        loadingOverlay = buildSplashOverlay();
        rootLayout.addView(loadingOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** 品牌风启动页：双影故障图标 + 标题 + 加载点动画 */
    private FrameLayout buildSplashOverlay() {
        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(Color.parseColor("#161823"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);

        SplashView splash = new SplashView(this);
        splashView = splash;
        box.addView(splash, new LinearLayout.LayoutParams(dp(132), dp(132)));

        TextView title = new TextView(this);
        title.setText("抖音平板版");
        title.setTextColor(0xFFFFFFFF);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTypeface(android.graphics.Typeface.create("sans-serif-medium",
                android.graphics.Typeface.NORMAL));
        title.setLetterSpacing(0.12f);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        titleLp.topMargin = dp(30);
        box.addView(title, titleLp);

        TextView loading = new TextView(this);
        loading.setText("正在加载");
        loading.setTextColor(0x8CFFFFFF);
        loading.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        loading.setLetterSpacing(0.25f);
        LinearLayout.LayoutParams loadingLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        loadingLp.topMargin = dp(10);
        box.addView(loading, loadingLp);

        TextView author = new TextView(this);
        author.setText("GitHub · @wxdsb998");
        author.setTextColor(0x59FFFFFF);
        author.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        author.setLetterSpacing(0.08f);
        LinearLayout.LayoutParams authorLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        authorLp.topMargin = dp(28);
        box.addView(author, authorLp);

        FrameLayout.LayoutParams boxLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        boxLp.gravity = Gravity.CENTER;
        overlay.addView(box, boxLp);
        return overlay;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void setupWebView() {
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#161823"));
        // 仅调试包开启 adb 调试通道：release 下关闭可去掉 WebView 的调试开销
        WebView.setWebContentsDebuggingEnabled(debuggableApp);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        contentFrame.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = webView.getSettings();
        s.setUserAgentString(DESKTOP_UA);
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setGeolocationEnabled(false);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(bridge, "DouyinPadBridge");

        // document-start 注入：在任何页面脚本运行之前注入主世界
        try {
            Set<String> origins = new HashSet<>(Arrays.asList(
                    "https://*.douyin.com", "https://*.iesdouyin.com"));
            WebViewCompat.addDocumentStartJavaScript(webView, injectedBundle, origins);
        } catch (Exception e) {
            injectionMode = "evaluateJavascript-fallback";
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if (scheme.equals("http") || scheme.equals("https")) return false;
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                scheduleInjectionCheck();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                scheduleInjectionCheck();
                pageLoadingFinished();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this,
                            "页面加载失败：" + error.getDescription(), Toast.LENGTH_SHORT).show();
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view,
                                               android.webkit.RenderProcessGoneDetail detail) {
                // 渲染进程被杀：重建 WebView，避免整块黑屏
                recreateWebView();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 80) pageLoadingFinished();
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                // release 包不逐条写 logcat：高频日志会占用主线程 I/O
                if (debuggableApp) {
                    android.util.Log.w("DouyinPadJS", "[" + message.messageLevel() + "] "
                            + message.message() + " @" + message.sourceId()
                            + ":" + message.lineNumber());
                }
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                webView.setVisibility(View.GONE);
                if (loadingOverlay != null) loadingOverlay.setVisibility(View.GONE);
                // 全屏视频铺满整屏：临时清掉系统栏避让内边距
                rootLayout.setPadding(0, 0, 0, 0);
                // 全屏播放期间保持屏幕常亮（轮询有 2s 延迟，这里立即生效）
                setKeepAwake(true);
                rootLayout.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                enterImmersive();
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                rootLayout.removeView(customView);
                customView = null;
                if (customViewCallback != null) {
                    try {
                        customViewCallback.onCustomViewHidden();
                    } catch (Exception ignored) {
                    }
                    customViewCallback = null;
                }
                webView.setVisibility(View.VISIBLE);
                exitImmersive();
                rootLayout.requestApplyInsets();
                setKeepAwake(false);
            }

            @Override
            public boolean onShowFileChooser(WebView view,
                                             ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin,
                                                           GeolocationPermissions.Callback callback) {
                callback.invoke(origin, false, false);
            }
        });
    }

    private void recreateWebView() {
        if (webView != null) {
            contentFrame.removeView(webView);
            try {
                webView.stopLoading();
                webView.destroy();
            } catch (Exception ignored) {
            }
            webView = null;
        }
        mainWorldReset();
        hasLoadedOnce = false;
        setupWebView();
        loadHome();
    }

    private void mainWorldReset() {
        evaluateFallbackCount = 0;
    }

    private void loadHome() {
        webView.loadUrl(HOME_URL);
    }

    /** 轮询确认脚本进入页面主世界；缺失则用 evaluateJavascript 补注入（有次数上限）。 */
    private int evaluateFallbackCount = 0;

    private void scheduleInjectionCheck() {
        mainHandler.postDelayed(this::verifyInjection, 1500);
    }

    private void verifyInjection() {
        if (webView == null || TextUtils.isEmpty(injectedBundle)) return;
        webView.evaluateJavascript("(window.__DP_GM_READY__===true)?'1':'0'", value -> {
            if (webView == null) return;
            if ("\"1\"".equals(value)) return; // 注入正常
            String url = webView.getUrl();
            if (url == null || url.startsWith("about:") || url.isEmpty()) return;
            if (evaluateFallbackCount >= 6) return;
            evaluateFallbackCount++;
            injectionMode = "document-start+evaluateRetry" + evaluateFallbackCount;
            webView.evaluateJavascript(injectedBundle, null);
        });
    }

    private void pageLoadingFinished() {
        if (!hasLoadedOnce) {
            hasLoadedOnce = true;
            final FrameLayout overlay = loadingOverlay;
            if (overlay == null) return;
            loadingOverlay = null;
            overlay.animate().alpha(0f).setDuration(220L).withEndAction(() -> {
                // 启动页必须彻底移除：SplashView 的无限动画与位图否则会一直占用
                // UI 线程 vsync 与内存，间接拖慢视频播放
                if (overlay.getParent() instanceof ViewGroup) {
                    ((ViewGroup) overlay.getParent()).removeView(overlay);
                }
                if (splashView != null) {
                    splashView.release();
                    splashView = null;
                }
            }).start();
        }
    }

    private void handleBack() {
        if (customView != null) {
            onHideCustomViewBridge();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressed < 2000L) {
            finish();
        } else {
            lastBackPressed = now;
            Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show();
        }
    }

    private void onHideCustomViewBridge() {
        webView.evaluateJavascript(
                "document.exitFullscreen&&document.exitFullscreen().catch(function(){});", null);
    }

    @Override
    public void onBackPressed() {
        handleBack();
    }

    private void enterImmersive() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    private void exitImmersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        getWindow().setStatusBarColor(Color.parseColor("#161823"));
        getWindow().setNavigationBarColor(Color.parseColor("#161823"));
    }

    /* ------------------------------------------------------------------ *
     * 平板控制（由页面注入的设置菜单通过 padAction 调用）
     * ------------------------------------------------------------------ */

    private void onPadAction(String action) {
        runOnUiThread(() -> {
            if (action == null) return;
            switch (action) {
                case "back":
                    handleBack();
                    break;
                case "home":
                    if (webView != null) webView.loadUrl(HOME_URL);
                    break;
                case "reload":
                    if (webView != null) webView.reload();
                    break;
                case "scriptsmenu":
                    showScriptMenu();
                    break;
                case "diag":
                    showDiagnostics();
                    break;
                default:
                    break;
            }
        });
    }

    private void showScriptMenu() {
        JSONArray menus;
        try {
            menus = new JSONArray(bridge.menuJson);
        } catch (Exception e) {
            menus = new JSONArray();
        }
        if (menus.length() == 0) {
            Toast.makeText(this, "脚本菜单尚未注册，请等待页面加载完成", Toast.LENGTH_SHORT).show();
            return;
        }
        final String[] names = new String[menus.length()];
        final String[] ids = new String[menus.length()];
        for (int i = 0; i < menus.length(); i++) {
            JSONObject item = menus.optJSONObject(i);
            if (item == null) {
                names[i] = "菜单 " + (i + 1);
                ids[i] = "";
            } else {
                names[i] = item.optString("name", "菜单 " + (i + 1));
                ids[i] = item.optString("id", "");
            }
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("油猴脚本菜单")
                .setItems(names, (dialog, which) -> {
                    if (webView == null || ids[which].isEmpty()) return;
                    webView.evaluateJavascript(
                            "window.__DP_runMenu&&window.__DP_runMenu("
                                    + JSONObject.quote(ids[which]) + ")", null);
                })
                .setNegativeButton("关闭", null)
                .show();
    }

    private void showDiagnostics() {
        final String nativeInfo = buildNativeInfo();
        if (webView == null) return;
        webView.evaluateJavascript(
                "(function(){try{return window.__DP_diag?window.__DP_diag():'{\"injected\":false}';}"
                        + "catch(e){return JSON.stringify({error:String(e)});}})()",
                value -> {
                    String jsText;
                    try {
                        Object parsed = new JSONTokener(value).nextValue();
                        jsText = parsed instanceof String ? (String) parsed : String.valueOf(parsed);
                    } catch (Exception e) {
                        jsText = String.valueOf(value);
                    }
                    String pretty = jsText;
                    try {
                        pretty = new JSONObject(jsText).toString(2);
                    } catch (Exception ignored) {
                    }
                    showTextDialog("平板适配诊断", nativeInfo
                            + "\n\n—— 页面内注入状态 ——\n" + pretty
                            + "\n\n诊断数据仅保存在本机，不会上传。");
                });
    }

    private String buildNativeInfo() {
        StringBuilder info = new StringBuilder();
        info.append("抖音平板版 ").append(appVersion()).append('\n');
        info.append("包名：").append(getPackageName()).append('\n');
        info.append("设备：").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n');
        info.append("系统：Android ").append(Build.VERSION.RELEASE)
                .append(" (API ").append(Build.VERSION.SDK_INT).append(")\n");
        info.append("系统增量：").append(Build.VERSION.INCREMENTAL).append('\n');
        try {
            PackageInfo webViewPackage = WebViewCompat.getCurrentWebViewPackage(this);
            if (webViewPackage != null) {
                info.append("WebView：").append(webViewPackage.packageName)
                        .append(' ').append(webViewPackage.versionName).append('\n');
            }
        } catch (Exception ignored) {
        }
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        info.append("屏幕：").append(metrics.widthPixels).append('x').append(metrics.heightPixels)
                .append(" px / ").append(metrics.densityDpi).append(" dpi\n");
        try {
            android.view.Display display = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? getDisplay() : getWindowManager().getDefaultDisplay();
            if (display != null) {
                android.view.Display.Mode mode = display.getMode();
                info.append("刷新率：").append(mode.getRefreshRate()).append(" Hz (mode ")
                        .append(mode.getModeId()).append(")\n");
            }
        } catch (Exception ignored) {
        }
        Configuration configuration = getResources().getConfiguration();
        info.append("smallestWidth：").append(configuration.smallestScreenWidthDp).append("dp\n");
        info.append("窗口：").append(isInMultiWindowMode() ? "多窗口" : "全屏").append('\n');
        if (webView != null) {
            info.append("WebView 区域：").append(webView.getWidth()).append('x')
                    .append(webView.getHeight()).append(" px\n");
            info.append("UA：").append(webView.getSettings().getUserAgentString()).append('\n');
        }
        info.append("注入模式：").append(injectionMode).append('\n');
        info.append("屏幕常亮：").append(keepScreenOn ? "视频播放中" : "否").append('\n');
        info.append("脚本状态：").append(bridge.scriptState);
        if (!TextUtils.isEmpty(bridge.scriptDetail)) {
            info.append("（").append(bridge.scriptDetail).append("）");
        }
        info.append('\n');
        try {
            info.append("已注册菜单：").append(new JSONArray(bridge.menuJson).length()).append(" 项\n");
        } catch (Exception ignored) {
        }
        Runtime runtime = Runtime.getRuntime();
        info.append("内存：已用 ").append((runtime.totalMemory() - runtime.freeMemory()) / 1024 / 1024)
                .append("MB / 上限 ").append(runtime.maxMemory() / 1024 / 1024).append("MB\n");
        return info.toString();
    }

    private String appVersion() {
        try {
            PackageInfo packageInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            return packageInfo.versionName + " (" + packageInfo.versionCode + ")";
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    private void showTextDialog(String title, String text) {
        TextView textView = new TextView(this);
        textView.setText(text);
        textView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        textView.setTypeface(android.graphics.Typeface.MONOSPACE);
        textView.setTextIsSelectable(true);
        textView.setTextColor(0xFFE8E8E8);
        int padding = dp(16);
        textView.setPadding(padding, dp(8), padding, dp(8));
        ScrollView scrollView = new ScrollView(this);
        scrollView.addView(textView);
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(title)
                .setView(scrollView)
                .setPositiveButton("复制", (dialog, which) -> copyToClipboard(text))
                .setNegativeButton("关闭", null)
                .show();
    }

    private void copyToClipboard(String text) {
        ClipboardManager manager = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (manager != null) {
            manager.setPrimaryClip(ClipData.newPlainText("抖音平板版诊断", text));
            Toast.makeText(this, "诊断信息已复制", Toast.LENGTH_SHORT).show();
        }
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clipData = data.getClipData();
                if (clipData != null) {
                    results = new Uri[clipData.getItemCount()];
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        results[i] = clipData.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (contentFrame != null && webView != null) {
            contentFrame.requestLayout();
            webView.requestLayout();
            mainHandler.postDelayed(() -> {
                if (contentFrame != null && webView != null) {
                    contentFrame.requestLayout();
                    webView.requestLayout();
                }
            }, 120);
        }
    }

    @Override
    protected void onPause() {
        keepScreenPollActive = false;
        mainHandler.removeCallbacks(keepScreenPoll);
        if (webView != null) webView.setKeepScreenOn(false);
        keepScreenOn = false;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (!keepScreenPollActive) {
            keepScreenPollActive = true;
            mainHandler.post(keepScreenPoll);
        }
    }

    @Override
    protected void onDestroy() {
        keepScreenPollActive = false;
        mainHandler.removeCallbacksAndMessages(null);
        if (customView != null && customView.getParent() instanceof ViewGroup) {
            ((ViewGroup) customView.getParent()).removeView(customView);
            customView = null;
        }
        customViewCallback = null;
        if (loadingOverlay != null && rootLayout != null) {
            rootLayout.removeView(loadingOverlay);
            loadingOverlay = null;
        }
        if (splashView != null) {
            splashView.release();
            splashView = null;
        }
        if (webView != null) {
            contentFrame.removeView(webView);
            // 先释放媒体/页面资源再销毁，避免渲染进程残留解码器
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.clearHistory();
            webView.removeAllViews();
            webView.destroy();
            webView = null;
        }
        ioPool.shutdownNow();
        super.onDestroy();
    }

    /* ================================================================== *
     * PadBridge：GM_* 运行时的原生后端
     * ================================================================== */

    private class PadBridge {

        volatile String menuJson = "[]";
        volatile String scriptState = "bootstrap";
        volatile String scriptDetail = "";
        private final SharedPreferences gmPrefs =
                getSharedPreferences("gm_store", Context.MODE_PRIVATE);

        /* ---- 屏幕常亮（JS 看门狗事件驱动） ---- */

        @JavascriptInterface
        public void setKeepScreenOn(boolean on) {
            runOnUiThread(() -> setKeepAwake(on));
        }

        /* ---- GM 存储 ---- */

        @JavascriptInterface
        public String gmGetValue(String key) {
            if (TextUtils.isEmpty(key)) return null;
            return gmPrefs.getString("k_" + key, null);
        }

        @JavascriptInterface
        public void gmSetValue(String key, String value) {
            if (TextUtils.isEmpty(key)) return;
            gmPrefs.edit().putString("k_" + key, value == null ? "" : value).apply();
        }

        @JavascriptInterface
        public void gmDeleteValue(String key) {
            if (TextUtils.isEmpty(key)) return;
            gmPrefs.edit().remove("k_" + key).apply();
        }

        @JavascriptInterface
        public String gmListValues() {
            JSONArray arr = new JSONArray();
            for (String k : gmPrefs.getAll().keySet()) {
                if (k.startsWith("k_")) arr.put(k.substring(2));
            }
            return arr.toString();
        }

        /* ---- 状态与菜单 ---- */

        @JavascriptInterface
        public void gmReady(String json) {
            try {
                JSONObject obj = new JSONObject(json);
                scriptState = obj.optString("state", "ready");
                scriptDetail = obj.optString("detail", "");
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void gmMenuChanged(String json) {
            menuJson = json == null || json.isEmpty() ? "[]" : json;
        }

        @JavascriptInterface
        public void padAction(String action) {
            onPadAction(action);
        }

        /* ---- GM_xmlhttpRequest ---- */

        @JavascriptInterface
        public void gmXhr(String id, String payloadJson) {
            ioPool.execute(() -> doXhr(id, payloadJson));
        }

        @JavascriptInterface
        public void gmXhrAbort(String id) {
            // HttpURLConnection 无法强制中断，交由读超时结束
        }

        private void doXhr(String id, String payloadJson) {
            String resultB64;
            try {
                JSONObject p = new JSONObject(payloadJson);
                String method = p.optString("method", "GET").toUpperCase();
                String url = p.getString("url");
                JSONObject headers = p.optJSONObject("headers");
                String data = p.isNull("data") ? null : p.optString("data");
                int timeout = p.optInt("timeout", 30000);
                String responseType = p.optString("responseType", "text");

                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(Math.max(timeout, 5000));
                conn.setReadTimeout(Math.max(timeout, 5000));
                conn.setInstanceFollowRedirects(true);
                if (headers != null) {
                    java.util.Iterator<String> it = headers.keys();
                    while (it.hasNext()) {
                        String h = it.next();
                        conn.setRequestProperty(h, headers.optString(h));
                    }
                }
                CookieManager cm = CookieManager.getInstance();
                String cookie = cm.getCookie(url);
                if (!TextUtils.isEmpty(cookie)) conn.setRequestProperty("Cookie", cookie);

                if (data != null && !"GET".equals(method) && !"HEAD".equals(method)) {
                    conn.setDoOutput(true);
                    byte[] body = data.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body);
                    }
                }

                int status = conn.getResponseCode();
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                ByteArrayOutputStream bodyOut = new ByteArrayOutputStream();
                if (in != null) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) bodyOut.write(buf, 0, n);
                    in.close();
                }
                boolean binary = "arraybuffer".equals(responseType)
                        || "blob".equals(responseType);
                String bodyText;
                String bodyB64 = "";
                if (binary) {
                    bodyB64 = Base64.encodeToString(bodyOut.toByteArray(), Base64.NO_WRAP);
                    bodyText = "";
                } else {
                    bodyText = new String(bodyOut.toByteArray(), StandardCharsets.UTF_8);
                }
                StringBuilder headerStr = new StringBuilder();
                for (java.util.Map.Entry<String, java.util.List<String>> e
                        : conn.getHeaderFields().entrySet()) {
                    if (e.getKey() == null) continue;
                    headerStr.append(e.getKey()).append(": ")
                            .append(TextUtils.join(", ", e.getValue())).append("\r\n");
                }
                JSONObject result = new JSONObject();
                result.put("status", status);
                result.put("statusText", conn.getResponseMessage() == null
                        ? "" : conn.getResponseMessage());
                result.put("finalUrl", conn.getURL().toString());
                result.put("headers", headerStr.toString());
                if (binary) {
                    result.put("responseType", responseType);
                    result.put("bodyB64", bodyB64);
                } else {
                    result.put("text", bodyText);
                }
                resultB64 = Base64.encodeToString(result.toString().getBytes(StandardCharsets.UTF_8),
                        Base64.NO_WRAP);
            } catch (Exception e) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("error", String.valueOf(e.getMessage() == null ? e : e.getMessage()));
                    resultB64 = Base64.encodeToString(err.toString().getBytes(StandardCharsets.UTF_8),
                            Base64.NO_WRAP);
                } catch (Exception e2) {
                    resultB64 = Base64.encodeToString("{\"error\":\"request failed\"}"
                            .getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                }
            }
            final String b64 = resultB64;
            mainHandler.post(() -> {
                if (webView == null) return;
                webView.evaluateJavascript("window.__DP_xhrCallback&&window.__DP_xhrCallback("
                        + JSONObject.quote(id) + "," + JSONObject.quote(b64) + ")", null);
            });
        }

        /* ---- GM_download ---- */

        @JavascriptInterface
        public void gmDownload(String id, String payloadJson) {
            ioPool.execute(() -> doDownload(id, payloadJson));
        }

        @JavascriptInterface
        public void gmDownloadAbort(String id) {
        }

        private void doDownload(String id, String payloadJson) {
            String resultB64;
            try {
                JSONObject p = new JSONObject(payloadJson);
                String url = p.getString("url");
                String name = p.optString("name", "");
                if (TextUtils.isEmpty(name)) name = "douyinpad_" + System.currentTimeMillis();
                String safeName = name.replaceAll("[\\\\/:*?\"<>|]", "_");

                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(60000);
                String cookie = CookieManager.getInstance().getCookie(url);
                if (!TextUtils.isEmpty(cookie)) conn.setRequestProperty("Cookie", cookie);

                InputStream in;
                int status = conn.getResponseCode();
                if (status >= 400) throw new Exception("HTTP " + status);
                in = conn.getInputStream();
                ByteArrayOutputStream bodyOut = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bodyOut.write(buf, 0, n);
                in.close();

                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE,
                        conn.getContentType() == null ? "application/octet-stream"
                                : conn.getContentType());
                values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS);
                Uri saved = getContentResolver().insert(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (saved == null) throw new Exception("无法写入下载目录");
                try (OutputStream os = getContentResolver().openOutputStream(saved)) {
                    os.write(bodyOut.toByteArray());
                }

                JSONObject result = new JSONObject();
                result.put("ok", true);
                result.put("finalUrl", url);
                result.put("name", safeName);
                resultB64 = Base64.encodeToString(result.toString().getBytes(StandardCharsets.UTF_8),
                        Base64.NO_WRAP);
            } catch (Exception e) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("ok", false);
                    err.put("error", String.valueOf(e.getMessage() == null ? e : e.getMessage()));
                    resultB64 = Base64.encodeToString(err.toString().getBytes(StandardCharsets.UTF_8),
                            Base64.NO_WRAP);
                } catch (Exception e2) {
                    resultB64 = Base64.encodeToString(
                            "{\"ok\":false,\"error\":\"download failed\"}"
                                    .getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                }
            }
            final String b64 = resultB64;
            mainHandler.post(() -> {
                if (webView == null) return;
                webView.evaluateJavascript("window.__DP_downloadDone&&window.__DP_downloadDone("
                        + JSONObject.quote(id) + "," + JSONObject.quote(b64) + ")", null);
            });
        }
    }
}
