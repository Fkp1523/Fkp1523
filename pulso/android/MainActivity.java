package app.pulso.treino;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.*;
import android.view.WindowManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String HOST = "app.pulso.treino";
    private static final String ORIGIN = "https://" + HOST;
    private final String bridgeToken = UUID.randomUUID().toString();
    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private PermissionRequest pending;
    private volatile long audioDownloadId;

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) && uri.getPort() == -1;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        web.addJavascriptInterface(new VideoStore(), "PulsoAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!local(url)) return null;
                if (url.getPath() != null && url.getPath().startsWith("/downloaded-audio/")) {
                    return downloadedAudio(url.getLastPathSegment());
                }
                if ("/android/res/drawable-nodpi/pulso_icon.png".equals(url.getPath())) {
                    int icon = getApplicationInfo().icon;
                    return new WebResourceResponse("image/png", null, getResources().openRawResource(icon));
                }
                String file = url.getLastPathSegment();
                List<String> files = Arrays.asList("index.html", "style.css", "app.js", "fundo.jpg");
                List<String> types = Arrays.asList("text/html", "text/css", "application/javascript", "image/jpeg");
                int index = files.indexOf(file);
                if (index <= 0) return new WebResourceResponse("text/plain", "UTF-8", null);
                try { return new WebResourceResponse(types.get(index), index == 3 ? null : "UTF-8", getAssets().open("web/" + file)); }
                catch (IOException error) { return null; }
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (local(request.getUrl())) return request.isForMainFrame();
                if (!request.isForMainFrame()) return !"https".equals(request.getUrl().getScheme());
                if (request.isForMainFrame() && request.hasGesture() &&
                    Arrays.asList("http", "https").contains(request.getUrl().getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); }
                    catch (android.content.ActivityNotFoundException ignored) {}
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    if (!local(request.getOrigin()) || pending != null) { request.deny(); return; }
                    List<String> needed = new ArrayList<>();
                    for (String resource : request.getResources()) {
                        String permission;
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) permission = Manifest.permission.CAMERA;
                        else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) permission = Manifest.permission.RECORD_AUDIO;
                        else { request.deny(); return; }
                        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) needed.add(permission);
                    }
                    if (needed.isEmpty()) request.grant(request.getResources());
                    else {
                        pending = request;
                        requestPermissions(needed.toArray(new String[0]), 1);
                    }
                });
            }

            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pending == request) pending = null;
            }

            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                try { startActivityForResult(params.createIntent(), 2); }
                catch (android.content.ActivityNotFoundException error) {
                    chooser.onReceiveValue(null);
                    chooser = null;
                }
                return true;
            }
        });
        try (InputStream input = getAssets().open("web/index.html")) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int count;
            while ((count = input.read(chunk)) != -1) buffer.write(chunk, 0, count);
            String html = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
            html = html.replace("<head>", "<head><meta name=\"pulso-bridge\" content=\"" + bridgeToken + "\">");
            web.loadDataWithBaseURL(ORIGIN + "/index.html", html, "text/html", "UTF-8", null);
        } catch (IOException error) {
            web.loadData("Não foi possível abrir o Pulso.", "text/plain", "UTF-8");
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != 1 || pending == null) return;
        PermissionRequest request = pending;
        pending = null;
        if (results.length == 0) { request.deny(); return; }
        for (int result : results) if (result != PackageManager.PERMISSION_GRANTED) { request.deny(); return; }
        request.grant(request.getResources());
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == 2 && chooser != null) {
            chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            chooser = null;
        }
    }

    private WebResourceResponse downloadedAudio(String id) {
        try {
            long job = Long.parseLong(id);
            DownloadManager manager = getSystemService(DownloadManager.class);
            if (job > 0 && job == audioDownloadId && manager != null) {
                String mime = manager.getMimeTypeForDownloadedFile(job);
                if (mime == null) mime = "application/octet-stream";
                return new WebResourceResponse(mime, null,
                    new ParcelFileDescriptor.AutoCloseInputStream(manager.openDownloadedFile(job)));
            }
        } catch (IOException | RuntimeException ignored) {}
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
    }

    public final class VideoStore {
        private Uri entry;
        private OutputStream output;

        @JavascriptInterface public String downloadAudio(String token, String source) {
            if (!bridgeToken.equals(token)) return "";
            Uri uri = Uri.parse(source);
            String filename = uri.getLastPathSegment();
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || filename == null) return "";
            String lower = filename.toLowerCase(Locale.ROOT);
            int dot = lower.lastIndexOf('.');
            if (dot < 0 || !Arrays.asList("mp3", "ogg", "wav", "m4a", "aac", "flac").contains(lower.substring(dot + 1))) return "";
            String destination = "Pulso-" + System.currentTimeMillis() + lower.substring(dot);
            try {
                DownloadManager manager = getSystemService(DownloadManager.class);
                if (manager == null) return "";
                DownloadManager.Request request = new DownloadManager.Request(uri)
                    .setTitle(destination)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, destination);
                audioDownloadId = manager.enqueue(request);
                return Long.toString(audioDownloadId);
            } catch (RuntimeException error) {
                return "";
            }
        }

        @JavascriptInterface public String audioDownloadState(String token, String id) {
            if (!bridgeToken.equals(token)) return "failed";
            try {
                long job = Long.parseLong(id);
                DownloadManager manager = getSystemService(DownloadManager.class);
                if (job <= 0 || job != audioDownloadId || manager == null) return "failed";
                try (Cursor result = manager.query(new DownloadManager.Query().setFilterById(job))) {
                    if (result == null || !result.moveToFirst()) return "failed";
                    int state = result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    if (state == DownloadManager.STATUS_SUCCESSFUL) return "ready";
                    if (state == DownloadManager.STATUS_FAILED) return "failed";
                    return "pending";
                }
            } catch (RuntimeException error) {
                return "failed";
            }
        }

        @JavascriptInterface public synchronized boolean begin(String token, boolean mp4) {
            if (!bridgeToken.equals(token)) return false;
            clear();
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Video.Media.DISPLAY_NAME, "Pulso-" + System.currentTimeMillis() + (mp4 ? ".mp4" : ".webm"));
                values.put(MediaStore.Video.Media.MIME_TYPE, mp4 ? "video/mp4" : "video/webm");
                values.put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/Pulso");
                values.put(MediaStore.Video.Media.IS_PENDING, 1);
                entry = getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values);
                if (entry == null) return false;
                output = getContentResolver().openOutputStream(entry);
                if (output != null) return true;
            } catch (IOException | RuntimeException ignored) {}
            clear();
            return false;
        }

        @JavascriptInterface public synchronized boolean append(String token, String data) {
            if (!bridgeToken.equals(token)) return false;
            if (output == null) return false;
            try { output.write(Base64.decode(data, Base64.DEFAULT)); return true; }
            catch (IOException | RuntimeException error) { clear(); return false; }
        }

        private Uri lastRecording() {
            String uri = getPreferences(MODE_PRIVATE).getString("lastRecording", "");
            return uri.isEmpty() ? null : Uri.parse(uri);
        }

        @JavascriptInterface public boolean hasRecording(String token) {
            if (!bridgeToken.equals(token)) return false;
            Uri uri = lastRecording();
            if (uri == null) return false;
            try (ParcelFileDescriptor file = getContentResolver().openFileDescriptor(uri, "r")) {
                return file != null;
            } catch (IOException | RuntimeException error) {
                return false;
            }
        }

        @JavascriptInterface public boolean openRecording(String token) {
            if (!hasRecording(token)) return false;
            Uri uri = lastRecording();
            try {
                String mime = getContentResolver().getType(uri);
                Intent player = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, mime == null ? "video/*" : mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(player);
                return true;
            } catch (RuntimeException error) {
                return false;
            }
        }

        @JavascriptInterface public synchronized boolean finish(String token) {
            if (!bridgeToken.equals(token)) return false;
            if (output == null) return false;
            try {
                output.close();
                output = null;
                ContentValues values = new ContentValues();
                values.put(MediaStore.Video.Media.IS_PENDING, 0);
                if (getContentResolver().update(entry, values, null, null) < 1) { clear(); return false; }
                Uri saved = entry;
                entry = null;
                getPreferences(MODE_PRIVATE).edit().putString("lastRecording", saved.toString()).apply();
                return true;
            } catch (IOException | RuntimeException error) { clear(); return false; }
        }

        @JavascriptInterface public synchronized void abort(String token) {
            if (bridgeToken.equals(token)) clear();
        }

        private void clear() {
            if (output != null) try { output.close(); } catch (IOException ignored) {}
            output = null;
            if (entry != null) try { getContentResolver().delete(entry, null, null); } catch (RuntimeException ignored) {}
            entry = null;
        }
    }
}







