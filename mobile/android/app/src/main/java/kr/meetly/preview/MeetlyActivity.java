package kr.meetly.preview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.view.WindowInsets;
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
                if (trusted(Uri.parse(url)) && onMeetly()) web.evaluateJavascript(pickerScript, null);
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
        if (request != PICK_PHONE || pending == null) return;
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
