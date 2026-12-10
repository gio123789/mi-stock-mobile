package com.mistock.mobile;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.webkit.JavascriptInterface;

import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ProtocolException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Objeto que la interfaz web ve como window.MiStockNative.
 *
 * - Las peticiones HTTP se hacen aquí (no con fetch) para no depender de CORS y para que el
 *   token nunca salga hacia otro servidor: solo se agrega a la URL de la API configurada.
 * - El token se guarda cifrado (SecureStore) y se envía al reloj (WearSync).
 * - Los métodos asíncronos responden con window.__nativeResolve(id, ok, json).
 */
final class NativeBridge {
    interface Resolver {
        void resolve(String callId, boolean ok, String json);
    }

    private static final String PREFS = "mistock_prefs";
    private static final String PREF_API_URL = "api_base_url";
    private static final int TIMEOUT_MS = 60000; // Render gratis tarda hasta ~50 s en despertar

    private final Activity activity;
    private final Context appContext;
    private final Resolver resolver;
    private final SecureStore secure;
    private final SharedPreferences prefs;
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private volatile String insetsJson = "{\"top\":0,\"bottom\":0}";

    NativeBridge(Activity activity, Resolver resolver) {
        this.activity = activity;
        this.appContext = activity.getApplicationContext();
        this.resolver = resolver;
        this.secure = new SecureStore(appContext);
        this.prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    void shutdown() {
        executor.shutdownNow();
    }

    void setInsets(String json) {
        insetsJson = json;
    }

    // ------------------------------------------------------------------ configuración

    private String apiBaseUrl() {
        return apiBaseUrl(appContext);
    }

    /** URL de la API: la elegida en la app ("Servidor") o la de la compilación. */
    static String apiBaseUrl(Context context) {
        String custom = context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(PREF_API_URL, null);
        String url = custom != null && !custom.isEmpty() ? custom : BuildConfig.API_BASE_URL;
        return url.replaceAll("/+$", "");
    }

    @JavascriptInterface
    public String getConfig() {
        try {
            return new JSONObject()
                    .put("apiBaseUrl", apiBaseUrl())
                    .put("defaultApiBaseUrl", BuildConfig.API_BASE_URL.replaceAll("/+$", ""))
                    .put("version", BuildConfig.VERSION_NAME)
                    .put("platform", "android")
                    .toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String getInsets() {
        return insetsJson;
    }

    /** Cambia la URL de la API. Vacío = volver a la URL con la que se compiló la app. */
    @JavascriptInterface
    public boolean setApiBaseUrl(String url) {
        String value = url == null ? "" : url.trim();
        if (value.isEmpty()) {
            prefs.edit().remove(PREF_API_URL).apply();
            return true;
        }
        Uri uri = Uri.parse(value);
        String scheme = uri.getScheme();
        if (uri.getHost() == null || !("http".equals(scheme) || "https".equals(scheme))) return false;
        prefs.edit().putString(PREF_API_URL, value.replaceAll("/+$", "")).apply();
        return true;
    }

    // ------------------------------------------------------------------ sesión

    @JavascriptInterface
    public String getSession() {
        try {
            String user = secure.get(SecureStore.USER);
            String branch = secure.get(SecureStore.BRANCH);
            return new JSONObject()
                    .put("hasToken", secure.get(SecureStore.TOKEN) != null)
                    .put("user", user == null ? JSONObject.NULL : new JSONObject(user))
                    .put("branch", branch == null ? JSONObject.NULL : new JSONObject(branch))
                    .toString();
        } catch (Exception e) {
            return "{\"hasToken\":false,\"user\":null,\"branch\":null}";
        }
    }

    @JavascriptInterface
    public void saveSession(String token, String userJson) {
        secure.put(SecureStore.TOKEN, token);
        secure.put(SecureStore.USER, userJson);
    }

    @JavascriptInterface
    public void saveBranch(String branchJson) {
        secure.put(SecureStore.BRANCH, branchJson);
        if (branchJson != null && !branchJson.isEmpty()) AlertJobService.schedule(appContext);
    }

    /** Borra la sesión del teléfono y del reloj, y sus notificaciones. */
    @JavascriptInterface
    public void clearSession() {
        secure.remove(SecureStore.TOKEN, SecureStore.USER, SecureStore.BRANCH);
        AlertJobService.cancel(appContext);
        AlertNotifier.cancelAll(appContext);
        executor.execute(() -> {
            try {
                WearSync.clearSession(appContext);
            } catch (Exception ignored) {
                // Sin Play Services o sin reloj: no hay nada que borrar.
            }
        });
    }

    // ------------------------------------------------------------------ notificaciones

    /** Android 13+: pide permiso para mostrar notificaciones (solo pregunta una vez). */
    @JavascriptInterface
    public void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && appContext.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread(() -> activity.requestPermissions(
                    new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, MainActivity.REQUEST_NOTIFICATIONS));
        }
    }

    /** Revisa ya las alertas no leídas y notifica las nuevas (también llega al reloj). */
    @JavascriptInterface
    public void checkAlerts() {
        executor.execute(() -> {
            try {
                if (AlertNotifier.run(appContext) >= 0) AlertJobService.schedule(appContext);
            } catch (Exception ignored) {
                // Sin red: se intenta en la siguiente revisión.
            }
        });
    }

    @JavascriptInterface
    public void cancelAlertNotification(String alertId) {
        AlertNotifier.cancel(appContext, alertId);
    }

    private volatile boolean openAlertsPending = false;

    void setOpenAlertsPending(boolean pending) {
        openAlertsPending = pending;
    }

    /** "alerts" si la app se abrió tocando una notificación (solo se entrega una vez). */
    @JavascriptInterface
    public String consumeLaunchAction() {
        if (!openAlertsPending) return "";
        openAlertsPending = false;
        return "alerts";
    }

    // ------------------------------------------------------------------ utilidades

    @JavascriptInterface
    public void vibrate(int millis) {
        long ms = Math.max(10, Math.min(millis, 1000));
        Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager manager = (VibratorManager) appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= 26) {
            vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
        } else {
            vibrator.vibrate(ms);
        }
    }

    @JavascriptInterface
    public void exitApp() {
        activity.runOnUiThread(activity::finish);
    }

    // ------------------------------------------------------------------ llamadas asíncronas

    @JavascriptInterface
    public void call(String callId, String method, String argsJson) {
        JSONObject args;
        try {
            args = argsJson == null || argsJson.isEmpty() ? new JSONObject() : new JSONObject(argsJson);
        } catch (Exception e) {
            fail(callId, "BAD_ARGS", "Argumentos inválidos");
            return;
        }
        switch (method) {
            case "request":
                executor.execute(() -> request(callId, args));
                break;
            case "scan":
                activity.runOnUiThread(() -> scan(callId));
                break;
            case "watchSync":
                executor.execute(() -> watchSync(callId));
                break;
            case "watchNodes":
                executor.execute(() -> watchNodes(callId));
                break;
            default:
                fail(callId, "UNKNOWN_METHOD", "Método nativo desconocido: " + method);
        }
    }

    private void request(String callId, JSONObject args) {
        String path = args.optString("path", "");
        if (!path.startsWith("/") || path.startsWith("//")) {
            fail(callId, "BAD_ARGS", "Ruta inválida");
            return;
        }
        HttpURLConnection connection = null;
        try {
            StringBuilder url = new StringBuilder(apiBaseUrl()).append(path);
            JSONObject query = args.optJSONObject("query");
            if (query != null && query.length() > 0) {
                Uri.Builder builder = new Uri.Builder();
                Iterator<String> keys = query.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    builder.appendQueryParameter(key, query.optString(key));
                }
                url.append(path.contains("?") ? "&" : "?").append(builder.build().getEncodedQuery());
            }

            connection = (HttpURLConnection) new URL(url.toString()).openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            String method = args.optString("method", "GET").toUpperCase();
            try {
                connection.setRequestMethod(method);
            } catch (ProtocolException e) {
                connection.setRequestMethod("POST");
                connection.setRequestProperty("X-HTTP-Method-Override", method);
            }
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Content-Type", "application/json");

            String token = secure.get(SecureStore.TOKEN);
            if (args.optBoolean("auth", true) && token != null) {
                connection.setRequestProperty("Authorization", "Bearer " + token);
            }
            JSONObject headers = args.optJSONObject("headers");
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    if (!"authorization".equalsIgnoreCase(key)) connection.setRequestProperty(key, headers.optString(key));
                }
            }

            String body = args.isNull("body") ? null : args.optString("body", null);
            if (body != null) {
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }

            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String responseBody = stream == null ? "" : readAll(stream);
            ok(callId, new JSONObject().put("status", status).put("body", responseBody));
        } catch (Exception e) {
            fail(callId, "NETWORK_ERROR", e.getClass().getSimpleName() + ": " + e.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void scan(String callId) {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_ALL_FORMATS)
                .enableAutoZoom()
                .build();
        GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(activity, options);
        scanner.startScan()
                .addOnSuccessListener(barcode -> {
                    try {
                        ok(callId, new JSONObject()
                                .put("value", barcode.getRawValue() == null ? "" : barcode.getRawValue())
                                .put("format", barcode.getFormat()));
                    } catch (Exception e) {
                        fail(callId, "SCAN_ERROR", e.getMessage());
                    }
                })
                .addOnCanceledListener(() -> {
                    try {
                        ok(callId, new JSONObject().put("cancelled", true));
                    } catch (Exception ignored) {
                        // no ocurre
                    }
                })
                .addOnFailureListener(e -> fail(callId, "SCAN_ERROR",
                        "No se pudo abrir el escáner. Revisa que Google Play services esté actualizado. (" + e.getMessage() + ")"));
    }

    private void watchSync(String callId) {
        try {
            String token = secure.get(SecureStore.TOKEN);
            String userRaw = secure.get(SecureStore.USER);
            String branchRaw = secure.get(SecureStore.BRANCH);
            if (token == null || branchRaw == null) {
                fail(callId, "NO_SESSION", "Inicia sesión y elige sucursal para enviar la sesión al reloj.");
                return;
            }
            JSONObject user = userRaw == null ? new JSONObject() : new JSONObject(userRaw);
            JSONObject branch = new JSONObject(branchRaw);
            WearSync.syncSession(appContext, token, apiBaseUrl(), branch.optString("id"),
                    branch.optString("name"), user.optString("name"), user.optString("email"));
            ok(callId, new JSONObject().put("nodes", WearSync.connectedNodes(appContext)));
        } catch (Exception e) {
            fail(callId, "WEAR_ERROR", wearMessage(e));
        }
    }

    private void watchNodes(String callId) {
        try {
            ok(callId, new JSONObject().put("nodes", WearSync.connectedNodes(appContext)));
        } catch (Exception e) {
            fail(callId, "WEAR_ERROR", wearMessage(e));
        }
    }

    private static String wearMessage(Exception e) {
        String message = e.getMessage();
        if (message != null && (message.contains("API_UNAVAILABLE") || message.contains("17:"))) {
            // Galaxy Watch (Watch4 en adelante) usa la app Galaxy Wearable; otros relojes, la app Wear OS.
            return "No hay conexión con relojes: instala y empareja el reloj con Galaxy Wearable (Samsung) o Wear OS by Google.";
        }
        return message == null ? "No se pudo comunicar con el reloj." : message;
    }

    // ------------------------------------------------------------------ helpers

    private void ok(String callId, JSONObject payload) {
        resolver.resolve(callId, true, payload.toString());
    }

    private void fail(String callId, String type, String message) {
        String json;
        try {
            json = new JSONObject().put("type", type).put("message", message == null ? "" : message).toString();
        } catch (Exception e) {
            json = "{\"type\":\"" + type + "\"}";
        }
        resolver.resolve(callId, false, json);
    }

    private static String readAll(InputStream stream) throws Exception {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }
}
