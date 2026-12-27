package kr.meetly.preview;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.pm.PackageManager;
import android.util.Base64;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.OutputStream;
import java.util.Collections;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.IOException;
import java.io.InputStream;
import java.util.Scanner;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class MeetlyActivity extends Activity {
    private static final String HOME = "https://meetly.r-e.kr/";
    private static final int PICK_PHONE = 1;
    private static final int SAVE_XLSX = 2, PUSH_PERMISSION = 3, OPEN_XLSX = 4;
    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private ValueCallback<Uri[]> fileReply;
    private JavaScriptReplyProxy saveReply, pushReply;
    private String saveRequestId, pushRequestId;
    private byte[] workbook;
    private WebView web;
    private String pickerScript;
    private String pending;
    private JSONArray selected;

    private static boolean trusted(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) &&
                "meetly.r-e.kr".equals(uri.getEncodedAuthority());
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        try (InputStream file = getAssets().open("contact-picker.js");
             Scanner reader = new Scanner(file, "UTF-8")) {
            pickerScript = reader.useDelimiter("\\A").next();
        } catch (IOException error) {
            throw new IllegalStateException("Missing contact picker", error);
        }
        FrameLayout frame = new FrameLayout(this);
        web = new WebView(this);
        frame.addView(web);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "MeetlyDevice", Collections.singleton("https://meetly.r-e.kr"),
                (view, message, origin, mainFrame, reply) -> {
                    if (!mainFrame || !onMeetly()) return;
                    String body = message.getData();
                    String requestId = null;
                    if (body != null) {
                        int separator = body.indexOf('|');
                        if (separator > 0 && body.substring(0, separator).matches("[0-9]+")) {
                            requestId = body.substring(0, separator);
                            body = body.substring(separator + 1);
                        }
                    }
                    web.evaluateJavascript("if(window.MeetlyDevice) window.MeetlyDevice.requestIdsSupported=true;", null);
                    if ("push".equals(body) || "refresh".equals(body)) {
                        requestPush(reply, "push".equals(body), requestId);
                    } else if (body != null && body.startsWith("xlsx:")) {
                        saveWorkbook(body.substring(5), reply, requestId);
                    }
                });
        }
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                if (!onMeetly() || fileReply != null || params.getMode() != FileChooserParams.MODE_OPEN) return false;
                boolean spreadsheet = false;
                for (String type : params.getAcceptTypes()) {
                    if (XLSX.equals(type) || ".xlsx".equalsIgnoreCase(type)) spreadsheet = true;
                }
                if (!spreadsheet) return false;
                fileReply = callback;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType(XLSX), OPEN_XLSX);
                } catch (ActivityNotFoundException e) {
                    fileReply = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri dest = request.getUrl();
                if (trusted(dest)) return false;
                if (!request.isForMainFrame() || !request.hasGesture() || !onMeetly()) return true;
                if ("meetly-app".equals(dest.getScheme()) && "contacts".equals(dest.getAuthority())) {
                    pickPhone(dest.getLastPathSegment());
                } else if ("tel".equals(dest.getScheme()) || "mailto".equals(dest.getScheme())) {
                    Intent intent = new Intent("tel".equals(dest.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_SENDTO, dest);
                    try { startActivity(intent); } catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (trusted(Uri.parse(url)) && onMeetly()) {
                    web.evaluateJavascript(pickerScript, null);
                    web.evaluateJavascript("if(window.MeetlyDevice) window.MeetlyDevice.requestIdsSupported=true;", null);
                }
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && trusted(request.getUrl()) && !isFinishing()) {
                    new AlertDialog.Builder(MeetlyActivity.this).setMessage("Meetly에 연결할 수 없습니다.")
                        .setPositiveButton("다시 연결", (dialog, which) -> web.loadUrl(HOME))
                        .setNegativeButton("닫기", (dialog, which) -> finish()).show();
                }
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private void postReply(JavaScriptReplyProxy reply, String requestId, String response) {
        reply.postMessage(requestId == null ? response : requestId + "|" + response);
    }

    private void requestPush(JavaScriptReplyProxy reply, boolean prompt, String requestId) {
        if (FirebaseApp.getApps(this).isEmpty()) { postReply(reply, requestId, "unconfigured"); return; }
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (!prompt || pushReply != null) { postReply(reply, requestId, "denied"); return; }
            pushReply = reply;
            pushRequestId = requestId;
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, PUSH_PERMISSION);
            return;
        }
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            postReply(reply, requestId, "denied");
            return;
        }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, result ->
            postReply(reply, requestId, result.isSuccessful() ? "token:" + result.getResult() : "unavailable"));
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == PUSH_PERMISSION && pushReply != null) {
            JavaScriptReplyProxy reply = pushReply;
            pushReply = null;
            String requestId = pushRequestId;
            pushRequestId = null;
            requestPush(reply, false, requestId);
        }
    }

    private void saveWorkbook(String encoded, JavaScriptReplyProxy reply, String requestId) {
        if (saveReply != null || encoded.length() > 16000000) { postReply(reply, requestId, "failed"); return; }
        try {
            workbook = Base64.decode(encoded, Base64.NO_WRAP);
            saveReply = reply;
            saveRequestId = requestId;
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(XLSX)
                .putExtra(Intent.EXTRA_TITLE, "Meetly-고객명단.xlsx"), SAVE_XLSX);
        } catch (ActivityNotFoundException | IllegalArgumentException e) {
            workbook = null;
            saveReply = null;
            saveRequestId = null;
            postReply(reply, requestId, "failed");
        }
    }

    private boolean onMeetly() {
        return web.getUrl() != null && trusted(Uri.parse(web.getUrl()));
    }

    private void pickPhone(String id) {
        if (pending != null || id == null) return;
        try { UUID.fromString(id); } catch (IllegalArgumentException invalid) { return; }
        pending = id;
        selected = new JSONArray();
        openPicker();
    }

    private void openPicker() {
        try {
            startActivityForResult(new Intent(Intent.ACTION_PICK).setType(Phone.CONTENT_TYPE), PICK_PHONE);
        } catch (ActivityNotFoundException ignored) { deliver(null); }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == OPEN_XLSX && fileReply != null) {
            ValueCallback<Uri[]> reply = fileReply;
            fileReply = null;
            Uri uri = data == null ? null : data.getData();
            boolean allowed = result == RESULT_OK && onMeetly() && uri != null &&
                "content".equals(uri.getScheme()) && android.provider.DocumentsContract.isDocumentUri(this, uri) &&
                checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED;
            reply.onReceiveValue(allowed ? new Uri[]{uri} : null);
            return;
        }
        if (request == SAVE_XLSX && saveReply != null) {
            JavaScriptReplyProxy reply = saveReply;
            String requestId = saveRequestId;
            byte[] bytes = workbook;
            workbook = null;
            saveReply = null;
            saveRequestId = null;
            Uri uri = data == null ? null : data.getData();
            if (result != RESULT_OK || uri == null || !"content".equals(uri.getScheme())) {
                postReply(reply, requestId, "cancelled");
                return;
            }
            new Thread(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) throw new IOException();
                    out.write(bytes);
                } catch (IOException | SecurityException e) {
                    runOnUiThread(() -> postReply(reply, requestId, "failed"));
                    return;
                }
                runOnUiThread(() -> postReply(reply, requestId, "saved"));
            }).start();
            return;
        }
        if (request != PICK_PHONE || pending == null) return;
        // Leaving "더 선택" keeps the contacts already chosen. Cancelling the confirmation below still drops them all.
        if (result == RESULT_CANCELED && selected.length() > 0) {
            deliver(selected);
            return;
        }
        Uri contact = data == null ? null : data.getData();
        if (result != RESULT_OK || contact == null || !"content".equals(contact.getScheme()) ||
                !ContactsContract.AUTHORITY.equals(contact.getAuthority())) {
            deliver(null);
            return;
        }
        try (Cursor row = getContentResolver().query(contact, new String[]{Phone.DISPLAY_NAME, Phone.NUMBER}, null, null, null)) {
            if (row != null && row.moveToFirst()) {
                selected.put(new JSONObject().put("name", new JSONArray().put(row.getString(0)))
                    .put("tel", new JSONArray().put(row.getString(1))));
            }
        } catch (SecurityException | IllegalArgumentException | JSONException error) { deliver(null); return; }
        if (selected.length() == 0 || selected.length() >= 200) {
            deliver(selected);
            return;
        }
        new AlertDialog.Builder(this).setMessage("선택한 연락처 " + selected.length() + "개")
            .setPositiveButton("선택 완료", (dialog, which) -> deliver(selected))
            .setNegativeButton("더 선택", (dialog, which) -> openPicker())
            .setOnCancelListener(dialog -> deliver(null)).show();
    }

    private void deliver(JSONArray records) {
        String id = pending;
        pending = null;
        selected = null;
        if (onMeetly()) web.evaluateJavascript("if (location.origin === 'https://meetly.r-e.kr') window.meetlyContactResult?.(" +
                JSONObject.quote(id) + "," + (records == null ? "null" : records.toString()) + ")", null);
    }
    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }
}
