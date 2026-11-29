package app.pulso.treino;

import android.Manifest;
import android.app.Activity;
import android.content.ContentUris;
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
import android.view.ViewGroup;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;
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
    private static final String VIDEO_FOLDER = "Movies/Pulso/";
    private static final Uri VIDEOS = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
    private final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private volatile AudioDownload currentDownload;
    private final Map<String, AudioDownload> preparedAudio = new ConcurrentHashMap<>();
    private final VideoStore bridge = new VideoStore();

    private static final class AudioDownload {
        final String id = UUID.randomUUID().toString();
        final String mime;
        volatile String state = "pending";
        Uri file;
        long size;

        AudioDownload(String mime) { this.mime = mime; }
    }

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
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        web.addJavascriptInterface(bridge, "PulsoAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!local(url)) return null;
                if (url.getPath() != null && url.getPath().startsWith("/downloaded-audio/")) {
                    return downloadedAudio(url.getLastPathSegment(), request.getRequestHeaders());
                }
                if ("/android/res/drawable-nodpi/pulso_icon.png".equals(url.getPath())) {
                    int icon = getResources().getIdentifier("pulso_icon", "drawable", getPackageName());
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

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                Toast.makeText(MainActivity.this, "O Android reiniciou a tela do Pulso. Confira Minhas gravações.", Toast.LENGTH_LONG).show();
                recreate();
                return true;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (local(request.getUrl())) return request.isForMainFrame() && request.getUrl().getFragment() == null;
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

    @Override protected void onDestroy() {
        bridge.abort(bridgeToken);
        downloads.shutdown();
        super.onDestroy();
    }

    private static WebResourceResponse audioError(int code, String phrase, Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "UTF-8", code, phrase, headers,
            new java.io.ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse downloadedAudio(String id, Map<String, String> requestHeaders) {
        AudioDownload job = preparedAudio.get(id);
        if (job == null || !job.id.equals(id) || !"ready".equals(job.state)) {
            return audioError(404, "Not Found", java.util.Collections.emptyMap());
        }
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Accept-Ranges", "bytes");
        long start = 0;
        long end = job.size - 1;
        String range = null;
        for (Map.Entry<String, String> header : requestHeaders.entrySet()) {
            if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
        }
        if (range != null) {
            try {
                if (!range.matches("bytes=(?:[0-9]+-[0-9]*|-[0-9]+)")) throw new IllegalArgumentException();
                String[] bounds = range.substring(6).split("-", -1);
                if (bounds[0].isEmpty()) start = Math.max(0, job.size - Long.parseLong(bounds[1]));
                else {
                    start = Long.parseLong(bounds[0]);
                    if (!bounds[1].isEmpty()) end = Math.min(end, Long.parseLong(bounds[1]));
                }
                if (start > end) throw new IllegalArgumentException();
            } catch (IllegalArgumentException error) {
                headers.put("Content-Range", "bytes */" + job.size);
                return audioError(416, "Range Not Satisfiable", headers);
            }
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + job.size);
        }
        long count = end - start + 1;
        headers.put("Content-Length", Long.toString(count));
        try {
            ParcelFileDescriptor descriptor = getContentResolver().openFileDescriptor(job.file, "r");
            if (descriptor == null) throw new IOException();
            ParcelFileDescriptor.AutoCloseInputStream stream = new ParcelFileDescriptor.AutoCloseInputStream(descriptor);
            try { stream.getChannel().position(start); }
            catch (IOException | RuntimeException error) { stream.close(); throw error; }
            InputStream limited = new FilterInputStream(stream) {
                private long remaining = count;
                @Override public int read() throws IOException {
                    if (remaining == 0) return -1;
                    int value = in.read();
                    if (value >= 0) remaining--;
                    return value;
                }
                @Override public int read(byte[] bytes, int offset, int length) throws IOException {
                    if (length == 0) return 0;
                    if (remaining == 0) return -1;
                    int read = in.read(bytes, offset, (int) Math.min(length, remaining));
                    if (read > 0) remaining -= read;
                    return read;
                }
            };
            return new WebResourceResponse(job.mime, null, range == null ? 200 : 206,
                range == null ? "OK" : "Partial Content", headers, limited);
        } catch (IOException | RuntimeException error) {
            return audioError(404, "Not Found", java.util.Collections.emptyMap());
        }
    }

    private void saveAudio(AudioDownload job, String source, String extension) {
        HttpURLConnection connection = null;
        Uri pendingFile = null;
        try {
            URL address = new URL(source);
            for (int redirects = 0; ; redirects++) {
                if (!"https".equalsIgnoreCase(address.getProtocol()) || redirects > 6) throw new IOException("Redirecionamento inválido.");
                connection = (HttpURLConnection) address.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("Accept", "audio/*, application/octet-stream");
                int code = connection.getResponseCode();
                if (code >= 300 && code < 400) {
                    String location = connection.getHeaderField("Location");
                    connection.disconnect();
                    if (location == null) throw new IOException("O link não aponta para um arquivo.");
                    address = new URL(address, location);
                    continue;
                }
                if (code != 200) throw new IOException("O servidor respondeu com HTTP " + code + ".");
                break;
            }
            String responseType = connection.getContentType();
            if (responseType != null) {
                String type = responseType.toLowerCase(Locale.ROOT);
                if (type.startsWith("text/") || type.startsWith("application/json"))
                    throw new IOException("O endereço retornou uma página em vez de um arquivo de áudio.");
            }

            ContentValues metadata = new ContentValues();
            metadata.put(MediaStore.Downloads.DISPLAY_NAME, "Pulso-" + System.currentTimeMillis() + "." + extension);
            metadata.put(MediaStore.Downloads.MIME_TYPE, job.mime);
            metadata.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Pulso");
            metadata.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            pendingFile = getContentResolver().insert(collection, metadata);
            if (pendingFile == null) throw new IOException("Não foi possível criar um arquivo em Downloads.");
            long written = 0;
            try (InputStream from = connection.getInputStream(); OutputStream to = getContentResolver().openOutputStream(pendingFile)) {
                if (to == null) throw new IOException("Não foi possível gravar em Downloads.");
                byte[] buffer = new byte[32768];
                int read;
                while ((read = from.read(buffer)) != -1) {
                    to.write(buffer, 0, read);
                    written += read;
                }
            }
            if (written == 0) throw new IOException("O servidor retornou um arquivo vazio.");
            ContentValues complete = new ContentValues();
            complete.put(MediaStore.Downloads.IS_PENDING, 0);
            if (getContentResolver().update(pendingFile, complete, null, null) != 1)
                throw new IOException("Não foi possível finalizar o download.");
            job.file = pendingFile;
            job.size = written;
            pendingFile = null;
            preparedAudio.put(job.id, job);
            job.state = "ready";
        } catch (IOException | RuntimeException error) {
            String message = error.getMessage();
            job.state = "error:" + (message == null ? "Não foi possível baixar o arquivo." : message);
        } finally {
            if (connection != null) connection.disconnect();
            if (pendingFile != null) try { getContentResolver().delete(pendingFile, null, null); } catch (RuntimeException ignored) {}
        }
    }

    public final class VideoStore {
        private Uri entry;
        private OutputStream output;

        @JavascriptInterface public synchronized String downloadAudio(String token, String source) {
            if (!bridgeToken.equals(token)) return "";
            Uri uri = Uri.parse(source);
            String name = uri.getLastPathSegment();
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || name == null) return "";
            String lower = name.toLowerCase(Locale.ROOT);
            int dot = lower.lastIndexOf('.');
            if (dot < 0) return "";
            String extension = lower.substring(dot + 1);
            String mime;
            switch (extension) {
                case "mp3": mime = "audio/mpeg"; break;
                case "ogg": mime = "audio/ogg"; break;
                case "wav": mime = "audio/wav"; break;
                case "m4a": mime = "audio/mp4"; break;
                case "aac": mime = "audio/aac"; break;
                case "flac": mime = "audio/flac"; break;
                default: return "";
            }
            if (currentDownload != null && "pending".equals(currentDownload.state)) return "";
            AudioDownload job = new AudioDownload(mime);
            currentDownload = job;
            downloads.execute(() -> saveAudio(job, source, extension));
            return job.id;
        }

        @JavascriptInterface public String audioDownloadState(String token, String id) {
            AudioDownload job = currentDownload;
            if (!bridgeToken.equals(token)) return "error:Download não autorizado.";
            if (job != null && job.id.equals(id)) return job.state;
            return preparedAudio.containsKey(id) ? "ready" : "error:Download não encontrado.";
        }

        @JavascriptInterface public synchronized boolean begin(String token, boolean mp4) {
            if (!bridgeToken.equals(token)) return false;
            clear();
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Video.Media.DISPLAY_NAME, "Pulso-" + System.currentTimeMillis() + (mp4 ? ".mp4" : ".webm"));
                values.put(MediaStore.Video.Media.MIME_TYPE, mp4 ? "video/mp4" : "video/webm");
                values.put(MediaStore.Video.Media.RELATIVE_PATH, VIDEO_FOLDER);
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

        private boolean playRecording(Uri uri) {
            if (uri == null) return false;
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

        @JavascriptInterface public boolean openRecording(String token) {
            return hasRecording(token) && playRecording(lastRecording());
        }

        @JavascriptInterface public String recordings(String token) {
            if (!bridgeToken.equals(token)) return "";
            String[] columns = {MediaStore.Video.Media._ID, MediaStore.Video.Media.DISPLAY_NAME, MediaStore.Video.Media.DATE_ADDED};
            String selection = MediaStore.Video.Media.RELATIVE_PATH + "=? AND " + MediaStore.Video.Media.IS_PENDING + "=0";
            JSONArray result = new JSONArray();
            try (Cursor rows = getContentResolver().query(VIDEOS, columns, selection, new String[]{VIDEO_FOLDER},
                    MediaStore.Video.Media.DATE_ADDED + " DESC, " + MediaStore.Video.Media._ID + " DESC")) {
                if (rows == null) return "";
                while (rows.moveToNext()) {
                    result.put(new JSONObject().put("id", rows.getString(0)).put("name", rows.getString(1)).put("date", rows.getLong(2)));
                }
                return result.toString();
            } catch (JSONException | RuntimeException error) {
                return "";
            }
        }

        @JavascriptInterface public boolean openSavedRecording(String token, String id) {
            if (!bridgeToken.equals(token)) return false;
            try {
                Uri uri = ContentUris.withAppendedId(VIDEOS, Long.parseLong(id));
                String selection = MediaStore.Video.Media.RELATIVE_PATH + "=? AND " + MediaStore.Video.Media.IS_PENDING + "=0";
                try (Cursor row = getContentResolver().query(uri, new String[]{MediaStore.Video.Media._ID},
                        selection, new String[]{VIDEO_FOLDER}, null)) {
                    return row != null && row.moveToFirst() && playRecording(uri);
                }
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











