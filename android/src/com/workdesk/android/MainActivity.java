package com.workdesk.android;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.CalendarContract;
import android.provider.ContactsContract;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TimeZone;

/** WorkDesk Android - Design by Rashid: hosts the WorkDesk mail engine (native process) and its interface (WebView). */
public class MainActivity extends Activity {
    private static final int REQ_PERM = 11, REQ_FILE = 12;
    private WebView web;
    private volatile boolean stopping;
    private ValueCallback<Uri[]> fileCb;
    private String url, host;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Window w = getWindow();
        w.setStatusBarColor(0xFFFFFFFF);
        w.setNavigationBarColor(0xFFFFFFFF);
        if (Build.VERSION.SDK_INT >= 23) w.getDecorView().setSystemUiVisibility(0x2000 | (Build.VERSION.SDK_INT >= 26 ? 0x10 : 0));
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String u) { return route(Uri.parse(u)); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, "Attach"), REQ_FILE); } catch (Exception e) { fileCb = null; return false; }
                return true;
            }
        });
        startEngine();
    }

    private boolean route(Uri u) {
        if (u.getHost() != null && u.getHost().equals("127.0.0.1")) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { toast("No app can open this link"); }
        return true;
    }

    private void toast(String m) { Toast.makeText(this, m, Toast.LENGTH_SHORT).show(); }

    // ---------------------------------------------------------------- engine (owned by SyncService)
    private void startEngine() {
        SyncService.boot(this);
        new Thread(new Runnable() {
            public void run() {
                for (int i = 0; i < 120 && !stopping && SyncService.url == null; i++) {
                    try { Thread.sleep(250); } catch (Exception e) { }
                    if (i == 40) SyncService.boot(MainActivity.this);
                }
                final String u = SyncService.url;
                if (u == null) { if (!stopping) fail("The WorkDesk engine did not start."); return; }
                url = u;
                runOnUiThread(new Runnable() { public void run() { web.loadUrl(u); } });
            }
        }).start();
    }

    private void fail(final String m) {
        runOnUiThread(new Runnable() {
            public void run() {
                web.loadData("<body style='font-family:sans-serif;padding:24px'><h3>WorkDesk Android could not start</h3><p>" + m.replace("<", "&lt;") + "</p></body>", "text/html", "utf-8");
            }
        });
    }

    @Override protected void onDestroy() {
        stopping = true;
        SyncService.visible = false;
        if (!SyncService.enabled(this)) SyncService.shutdown(this);
        super.onDestroy();
    }

    @Override protected void onResume() {
        super.onResume();
        SyncService.visible = true;
        String cur = SyncService.url;
        if (cur != null && url != null && !cur.equals(url)) { url = cur; web.loadUrl(cur); }
        if (web != null) web.evaluateJavascript("window.__resume&&window.__resume()", null);
    }

    @Override protected void onPause() {
        SyncService.visible = false;
        super.onPause();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(window.__back&&window.__back())?'1':'0'", new ValueCallback<String>() {
            public void onReceiveValue(String v) { if (!"\"1\"".equals(v) && !"1".equals(v)) moveTaskToBack(true); }
        });
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE && fileCb != null) {
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    out = new Uri[data.getClipData().getItemCount()];
                    for (int k = 0; k < out.length; k++) out[k] = data.getClipData().getItemAt(k).getUri();
                } else if (data.getData() != null) out = new Uri[] { data.getData() };
            }
            fileCb.onReceiveValue(out);
            fileCb = null;
        }
    }

    @Override public void onRequestPermissionsResult(int req, String[] p, int[] r) {
        web.evaluateJavascript("window.__perm&&window.__perm()", null);
    }

    // ---------------------------------------------------------------- bridge
    private boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }

    private String q(String s) { return s == null ? "" : s; }

    public class Bridge {
        @JavascriptInterface public String bgGet() {
            try {
                android.content.SharedPreferences p = SyncService.sp(MainActivity.this);
                JSONObject o = new JSONObject();
                o.put("enabled", p.getBoolean("enabled", true)).put("interval", p.getInt("interval", 15)).put("notify", p.getBoolean("notify", true));
                o.put("last", p.getLong("last", 0));
                o.put("notifPerm", Build.VERSION.SDK_INT < 33 || has("android.permission.POST_NOTIFICATIONS"));
                boolean bat = true;
                try { bat = ((android.os.PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName()); } catch (Exception e) { }
                o.put("battery", bat);
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /** {enabled, interval, notify, accounts:[...]} — only the keys present are changed. */
        @JavascriptInterface public void bgSet(String json) {
            try {
                JSONObject j = new JSONObject(json);
                android.content.SharedPreferences.Editor e = SyncService.sp(MainActivity.this).edit();
                if (j.has("enabled")) e.putBoolean("enabled", j.getBoolean("enabled"));
                if (j.has("interval")) e.putInt("interval", Math.max(5, j.getInt("interval")));
                if (j.has("notify")) e.putBoolean("notify", j.getBoolean("notify"));
                if (j.has("accounts")) e.putString("accounts", j.getJSONArray("accounts").toString());
                e.apply();
                if (j.has("enabled") || j.has("interval")) SyncService.boot(MainActivity.this);
            } catch (Exception ex) { }
        }

        /** The mail of this account was opened: drop its new-mail notification. */
        @JavascriptInterface public void bgClear(String account) {
            try { SyncService.clearNotif(MainActivity.this, account); } catch (Exception e) { }
        }

        @JavascriptInterface public void askNotif() {
            runOnUiThread(new Runnable() { public void run() {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, REQ_PERM);
            } });
        }

        @JavascriptInterface public void batterySettings() {
            try {
                Intent i = new Intent("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", Uri.parse("package:" + getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                try { startActivity(new Intent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception e2) { }
            }
        }

        @JavascriptInterface public boolean hasPerm(String kind) {
            if ("calendar".equals(kind)) return has(Manifest.permission.READ_CALENDAR) && has(Manifest.permission.WRITE_CALENDAR);
            return has(Manifest.permission.READ_CONTACTS) && has(Manifest.permission.WRITE_CONTACTS);
        }

        @JavascriptInterface public void askPerm(final String kind) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if ("calendar".equals(kind)) requestPermissions(new String[] { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR }, REQ_PERM);
                    else requestPermissions(new String[] { Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS }, REQ_PERM);
                }
            });
        }

        @JavascriptInterface public void openUrl(String u) {
            try {
                Uri uri = Uri.parse(u);
                String sc = uri.getScheme();
                if (sc == null || !(sc.equals("http") || sc.equals("https") || sc.equals("mailto") || sc.equals("tel"))) return;
                Intent i = new Intent(Intent.ACTION_VIEW, uri);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) { }
        }

        /** Move a file the engine saved in private storage into the public Downloads folder. */
        @JavascriptInterface public String exportFile(String path) {
            try {
                File src = new File(path);
                if (!src.getCanonicalPath().startsWith(getFilesDir().getCanonicalPath())) return path;
                String name = src.getName();
                String ext = name.lastIndexOf('.') >= 0 ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : "";
                String mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mime == null) mime = "application/octet-stream";
                OutputStream o;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put("_display_name", name);
                    v.put("mime_type", mime);
                    v.put("relative_path", "Download");
                    Uri u = getContentResolver().insert(Uri.parse("content://media/external/downloads"), v);
                    if (u == null) return path;
                    o = getContentResolver().openOutputStream(u);
                } else {
                    File d = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS);
                    d.mkdirs();
                    o = new FileOutputStream(new File(d, name));
                }
                InputStream in = new FileInputStream(src);
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                in.close();
                o.close();
                src.delete();
                return "Downloads/" + name;
            } catch (Exception e) { return path; }
        }

        // ------------------------------------------------------------ Google Calendar (through the phone's synced accounts)
        @JavascriptInterface public String calCalendars() {
            JSONArray a = new JSONArray();
            try {
                Cursor c = getContentResolver().query(CalendarContract.Calendars.CONTENT_URI,
                        new String[] { CalendarContract.Calendars._ID, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, CalendarContract.Calendars.ACCOUNT_NAME, CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.Calendars.VISIBLE, CalendarContract.Calendars.CALENDAR_COLOR },
                        null, null, CalendarContract.Calendars.ACCOUNT_NAME + ", " + CalendarContract.Calendars.CALENDAR_DISPLAY_NAME);
                if (c != null) {
                    while (c.moveToNext()) {
                        JSONObject o = new JSONObject();
                        o.put("id", c.getLong(0));
                        o.put("name", c.getString(1));
                        o.put("account", c.getString(2));
                        o.put("writable", c.getInt(3) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR);
                        o.put("google", "com.google".equals(c.getString(4)));
                        o.put("color", String.format("#%06X", 0xFFFFFF & c.getInt(6)));
                        a.put(o);
                    }
                    c.close();
                }
            } catch (Exception e) { }
            return a.toString();
        }

        @JavascriptInterface public String calEvents(long from, long to) {
            JSONArray a = new JSONArray();
            try {
                Uri.Builder b = CalendarContract.Instances.CONTENT_URI.buildUpon();
                ContentUris.appendId(b, from);
                ContentUris.appendId(b, to);
                Cursor c = getContentResolver().query(b.build(),
                        new String[] { CalendarContract.Instances.EVENT_ID, CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.ALL_DAY, CalendarContract.Instances.EVENT_LOCATION, CalendarContract.Instances.CALENDAR_DISPLAY_NAME, CalendarContract.Instances.DISPLAY_COLOR, CalendarContract.Instances.DESCRIPTION, CalendarContract.Instances.CALENDAR_ID },
                        null, null, CalendarContract.Instances.BEGIN + " ASC");
                if (c != null) {
                    while (c.moveToNext() && a.length() < 2000) {
                        JSONObject o = new JSONObject();
                        o.put("id", c.getLong(0));
                        o.put("title", q(c.getString(1)));
                        o.put("start", c.getLong(2));
                        o.put("end", c.getLong(3));
                        o.put("allDay", c.getInt(4) == 1);
                        o.put("loc", q(c.getString(5)));
                        o.put("cal", q(c.getString(6)));
                        o.put("color", String.format("#%06X", 0xFFFFFF & c.getInt(7)));
                        o.put("desc", q(c.getString(8)));
                        o.put("calId", c.getLong(9));
                        a.put(o);
                    }
                    c.close();
                }
            } catch (Exception e) { }
            return a.toString();
        }

        @JavascriptInterface public String calAdd(String json) {
            try {
                JSONObject j = new JSONObject(json);
                ContentValues v = new ContentValues();
                boolean all = j.optBoolean("allDay");
                v.put(CalendarContract.Events.CALENDAR_ID, j.getLong("calendarId"));
                v.put(CalendarContract.Events.TITLE, j.getString("title"));
                v.put(CalendarContract.Events.DTSTART, j.getLong("start"));
                v.put(CalendarContract.Events.DTEND, j.getLong("end"));
                v.put(CalendarContract.Events.ALL_DAY, all ? 1 : 0);
                v.put(CalendarContract.Events.EVENT_TIMEZONE, all ? "UTC" : TimeZone.getDefault().getID());
                if (j.optString("location").length() > 0) v.put(CalendarContract.Events.EVENT_LOCATION, j.getString("location"));
                if (j.optString("description").length() > 0) v.put(CalendarContract.Events.DESCRIPTION, j.getString("description"));
                Uri u = getContentResolver().insert(CalendarContract.Events.CONTENT_URI, v);
                return u == null ? "Could not save the event" : "ok";
            } catch (Exception e) { return "Could not save the event: " + e.getMessage(); }
        }

        @JavascriptInterface public String calDelete(long id) {
            try {
                int n = getContentResolver().delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id), null, null);
                return n > 0 ? "ok" : "Could not delete the event (the calendar may be read-only)";
            } catch (Exception e) { return "Could not delete: " + e.getMessage(); }
        }

        @JavascriptInterface public void calOpen(long id, long begin, long end) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id));
                i.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin);
                i.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) { toastUi("No calendar app found"); }
        }


        /** Ask Android to sync the phone's calendars now (what pull-to-refresh does). */
        @JavascriptInterface public void calSync() {
            try {
                JSONArray a = new JSONArray(calCalendars());
                java.util.HashSet<String> seen = new java.util.HashSet<String>();
                for (int i = 0; i < a.length(); i++) {
                    JSONObject o = a.getJSONObject(i);
                    if (!o.optBoolean("google")) continue;
                    String acc = o.optString("account");
                    if (acc.length() == 0 || !seen.add(acc)) continue;
                    android.os.Bundle b = new android.os.Bundle();
                    b.putBoolean("force", true); b.putBoolean("expedited", true);
                    ContentResolver.requestSync(new android.accounts.Account(acc, "com.google"), CalendarContract.AUTHORITY, b);
                }
            } catch (Exception e) { }
        }

        // ------------------------------------------------------------ calendar invitations (accept / maybe / decline)
        /** Every calendar copy of an invitation: {id, owned(1/0), isOrganizer(1/0), account(String via accs list)}.
         *  The same invitation usually exists once per Google account on the phone (organizer copy + guest copy). */
        private java.util.List<long[]> findAllInvites(String uid, long start, String title, java.util.List<String> accs) {
            ContentResolver cr = getContentResolver();
            String[] id = new String[] { CalendarContract.Events._ID };
            java.util.LinkedHashMap<Long, Integer> ids = new java.util.LinkedHashMap<Long, Integer>();
            try {
                Cursor c = cr.query(CalendarContract.Events.CONTENT_URI, id, "uid2445=? AND deleted=0", new String[] { uid }, null);
                if (c != null) { try { while (c.moveToNext()) ids.put(c.getLong(0), 0); } finally { c.close(); } }
            } catch (Exception e) { }
            try {
                Cursor c = cr.query(CalendarContract.Events.CONTENT_URI, id, CalendarContract.Events.CUSTOM_APP_URI + "=? AND " + CalendarContract.Events.CUSTOM_APP_PACKAGE + "=? AND deleted=0", new String[] { "workdesk-ics:" + uid, getPackageName() }, null);
                if (c != null) { try { while (c.moveToNext()) ids.put(c.getLong(0), 1); } finally { c.close(); } }
            } catch (Exception e) { }
            try {
                if (title.length() > 0) {
                    Cursor c = cr.query(CalendarContract.Events.CONTENT_URI, id, "title=? AND dtstart=? AND deleted=0", new String[] { title, String.valueOf(start) }, null);
                    if (c != null) { try { while (c.moveToNext()) { if (!ids.containsKey(c.getLong(0))) ids.put(c.getLong(0), 0); } } finally { c.close(); } }
                }
            } catch (Exception e) { }
            java.util.List<long[]> out = new java.util.ArrayList<long[]>();
            for (java.util.Map.Entry<Long, Integer> en : ids.entrySet()) {
                long org = 0; String acc = "";
                try {
                    Cursor c = cr.query(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, en.getKey()), new String[] { CalendarContract.Events.CALENDAR_ID, CalendarContract.Events.IS_ORGANIZER }, null, null, null);
                    if (c != null) {
                        try {
                            if (c.moveToFirst()) {
                                org = c.getInt(1) == 1 ? 1 : 0;
                                Cursor cc = cr.query(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, c.getLong(0)), new String[] { CalendarContract.Calendars.ACCOUNT_NAME }, null, null, null);
                                if (cc != null) { try { if (cc.moveToFirst()) acc = q(cc.getString(0)).toLowerCase(); } finally { cc.close(); } }
                            }
                        } finally { c.close(); }
                    }
                } catch (Exception e) { }
                out.add(new long[] { en.getKey(), en.getValue(), org, accs.size() });
                accs.add(acc);
            }
            return out;
        }

        /** The copies that carry MY answer: guest copies (not the organizer's), in the calendar of the address that received the invite when possible. */
        private java.util.List<long[]> myCopies(String uid, long start, String title, String self, java.util.List<String> accOut) {
            java.util.List<String> accs = new java.util.ArrayList<String>();
            java.util.List<long[]> all = findAllInvites(uid, start, title, accs);
            java.util.List<long[]> mine = new java.util.ArrayList<long[]>(), anyGuest = new java.util.ArrayList<long[]>();
            java.util.List<String> mineA = new java.util.ArrayList<String>(), anyA = new java.util.ArrayList<String>();
            for (long[] f : all) {
                String acc = accs.get((int) f[3]);
                if (f[2] == 1 && f[1] == 0) continue; // organizer's own copy (someone else's calendar on this phone)
                anyGuest.add(f); anyA.add(acc);
                if (self.length() > 0 && acc.equals(self)) { mine.add(f); mineA.add(acc); }
                else if (self.length() > 0 && f[1] == 0 && !hasAttendee(f[0], self)) { anyGuest.remove(anyGuest.size() - 1); anyA.remove(anyA.size() - 1); }
            }
            if (!mine.isEmpty()) { accOut.addAll(mineA); return mine; }
            accOut.addAll(anyA); return anyGuest;
        }

        @JavascriptInterface public String calStatus(String uid, long start, String title) { return calStatus2(uid, start, title, ""); }

        @JavascriptInterface public String calStatus2(String uid, long start, String title, String self) {
            try {
                java.util.List<String> accs = new java.util.ArrayList<String>();
                java.util.List<long[]> t = myCopies(uid, start, title, self == null ? "" : self.toLowerCase(), accs);
                if (t.isEmpty()) return "notfound";
                int v = eventStatus(t.get(0)[0], accs.get(0), self == null ? "" : self.toLowerCase());
                return v == 1 ? "accepted" : v == 2 ? "declined" : v == 4 ? "tentative" : v == 3 ? "invited" : "none";
            } catch (Exception e) { }
            return "none";
        }

        private boolean hasAttendee(long eventId, String email) {
            try {
                Cursor c = getContentResolver().query(CalendarContract.Attendees.CONTENT_URI, new String[] { CalendarContract.Attendees.ATTENDEE_EMAIL }, CalendarContract.Attendees.EVENT_ID + "=?", new String[] { String.valueOf(eventId) }, null);
                if (c != null) { try { while (c.moveToNext()) if (q(c.getString(0)).toLowerCase().equals(email)) return true; } finally { c.close(); } }
            } catch (Exception e) { }
            return false;
        }

        /** Attendee status of me for one event: reads my attendee row (self or calendar owner), falling back to SELF_ATTENDEE_STATUS. */
        private int eventStatus(long eventId, String owner, String self) {
            ContentResolver cr = getContentResolver();
            try {
                Cursor c = cr.query(CalendarContract.Attendees.CONTENT_URI, new String[] { CalendarContract.Attendees.ATTENDEE_EMAIL, CalendarContract.Attendees.ATTENDEE_STATUS }, CalendarContract.Attendees.EVENT_ID + "=?", new String[] { String.valueOf(eventId) }, null);
                if (c != null) {
                    try {
                        while (c.moveToNext()) {
                            String em = q(c.getString(0)).toLowerCase();
                            if (em.length() > 0 && (em.equals(self) || em.equals(owner))) { return c.getInt(1); }
                        }
                    } finally { c.close(); }
                }
            } catch (Exception e) { }
            try {
                Cursor c = cr.query(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId), new String[] { CalendarContract.Events.SELF_ATTENDEE_STATUS }, null, null, null);
                if (c != null) { try { if (c.moveToFirst()) return c.getInt(0); } finally { c.close(); } }
            } catch (Exception e) { }
            return -1;
        }

        private int attendeeCode(String st) { return "accepted".equals(st) ? 1 : "declined".equals(st) ? 2 : "tentative".equals(st) ? 4 : 3; }

        @JavascriptInterface public String calInvite(String json) {
            JSONObject out = new JSONObject();
            try {
                JSONObject j = new JSONObject(json);
                String uid = j.getString("uid"), status = j.getString("status"), self = j.optString("selfEmail").toLowerCase();
                ContentResolver cr = getContentResolver();
                boolean cancel = "cancel".equals(status), declined = "declined".equals(status);
                java.util.List<String> accs = new java.util.ArrayList<String>();
                java.util.List<long[]> targets = myCopies(uid, j.optLong("start"), j.optString("title"), self, accs);
                if (!targets.isEmpty()) {
                    int code = attendeeCode(status), okN = 0; String why = "", where = "";
                    boolean anyForeign = false;
                    for (int ti = 0; ti < targets.size(); ti++) {
                        long[] f = targets.get(ti); String owner = accs.get(ti);
                        Uri ev = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, f[0]);
                        if (cancel || (declined && f[1] == 1)) { cr.delete(ev, null, null); okN++; where = owner; continue; }
                        // 1) the documented way to answer an invitation
                        try { ContentValues v = new ContentValues(); v.put(CalendarContract.Events.SELF_ATTENDEE_STATUS, code); cr.update(ev, v, null, null); } catch (Exception e) { why = String.valueOf(e.getMessage()); }
                        // 2) also set the attendee row(s) of this address and of the calendar owner directly
                        try {
                            Cursor c = cr.query(CalendarContract.Attendees.CONTENT_URI, new String[] { CalendarContract.Attendees._ID, CalendarContract.Attendees.ATTENDEE_EMAIL }, CalendarContract.Attendees.EVENT_ID + "=?", new String[] { String.valueOf(f[0]) }, null);
                            if (c != null) {
                                try {
                                    while (c.moveToNext()) {
                                        String em = q(c.getString(1)).toLowerCase();
                                        if (em.length() > 0 && (em.equals(self) || em.equals(owner))) {
                                            ContentValues v = new ContentValues();
                                            v.put(CalendarContract.Attendees.ATTENDEE_STATUS, code);
                                            cr.update(ContentUris.withAppendedId(CalendarContract.Attendees.CONTENT_URI, c.getLong(0)), v, null, null);
                                        }
                                    }
                                } finally { c.close(); }
                            }
                        } catch (Exception e) { if (why.length() == 0) why = String.valueOf(e.getMessage()); }
                        // read back: only count it when this very copy now carries the new answer
                        int now = eventStatus(f[0], owner, self);
                        if (now == code || f[1] == 1) { okN++; where = owner; if (!owner.equals(self)) anyForeign = true; }
                    }
                    if (okN == 0) { out.put("result", "error"); out.put("msg", "Android did not accept the change on " + (accs.isEmpty() ? "the calendar" : accs.get(0)) + "." + (why.length() > 0 ? " " + why : "")); return out.toString(); }
                    out.put("result", cancel || (declined && targets.get(0)[1] == 1) ? "removed" : "updated");
                    out.put("found", true);
                    out.put("where", where);
                    try { calSync(); } catch (Exception e) { }
                    return out.toString();
                }
                out.put("found", false);
                if (cancel || declined) { out.put("result", "none"); return out.toString(); }
                // not in any calendar yet: add it
                long calId = j.optLong("calendarId", -1);
                if (calId < 0) {
                    JSONArray cals = new JSONArray(calCalendars());
                    for (int i = 0; i < cals.length() && calId < 0; i++) { JSONObject o = cals.getJSONObject(i); if (o.optBoolean("writable") && o.optString("account").toLowerCase().equals(self)) calId = o.getLong("id"); }
                    if (calId < 0) {
                        // none of the calendars belongs to the address that received the invitation: let the user choose, never guess
                        JSONArray opts = new JSONArray();
                        for (int i = 0; i < cals.length(); i++) { JSONObject o = cals.getJSONObject(i); if (o.optBoolean("writable")) opts.put(o); }
                        if (opts.length() == 0) { out.put("result", "error"); out.put("msg", "No writable calendar found. Add your Google account in Android Settings > Accounts and turn on Calendar sync."); return out.toString(); }
                        out.put("result", "choose"); out.put("calendars", opts); out.put("self", self);
                        return out.toString();
                    }
                }
                if (calId < 0) { out.put("result", "error"); out.put("msg", "No writable calendar found. Add your Google account in Android Settings > Accounts and turn on Calendar sync."); return out.toString(); }
                boolean all = j.optBoolean("allDay");
                long st = j.getLong("start"), en = j.optLong("end", 0); if (en <= st) en = all ? st + 86400000L : st + 3600000L;
                String rrule = j.optString("rrule");
                ContentValues v = new ContentValues();
                v.put(CalendarContract.Events.CALENDAR_ID, calId);
                v.put(CalendarContract.Events.TITLE, j.optString("title"));
                v.put(CalendarContract.Events.DTSTART, st);
                if (rrule.length() > 0) {
                    v.put(CalendarContract.Events.RRULE, rrule);
                    long secs = Math.max(60, (en - st) / 1000);
                    v.put(CalendarContract.Events.DURATION, all ? "P" + Math.max(1, secs / 86400) + "D" : "P" + secs + "S");
                } else v.put(CalendarContract.Events.DTEND, en);
                v.put(CalendarContract.Events.ALL_DAY, all ? 1 : 0);
                String tz = j.optString("tz");
                if (all) tz = "UTC";
                else if (tz.length() == 0 || java.util.Arrays.asList(TimeZone.getAvailableIDs()).indexOf(tz) < 0) tz = TimeZone.getDefault().getID();
                v.put(CalendarContract.Events.EVENT_TIMEZONE, tz);
                if (j.optString("location").length() > 0) v.put(CalendarContract.Events.EVENT_LOCATION, j.getString("location"));
                if (j.optString("description").length() > 0) v.put(CalendarContract.Events.DESCRIPTION, j.getString("description"));
                v.put(CalendarContract.Events.STATUS, "tentative".equals(status) ? CalendarContract.Events.STATUS_TENTATIVE : CalendarContract.Events.STATUS_CONFIRMED);
                v.put(CalendarContract.Events.CUSTOM_APP_PACKAGE, getPackageName());
                v.put(CalendarContract.Events.CUSTOM_APP_URI, "workdesk-ics:" + uid);
                Uri u = cr.insert(CalendarContract.Events.CONTENT_URI, v);
                if (u == null) { out.put("result", "error"); out.put("msg", "Could not add the event to the calendar."); return out.toString(); }
                String chk = calStatus(uid, st, j.optString("title"));
                if ("notfound".equals(chk)) { out.put("result", "error"); out.put("msg", "The calendar did not keep the event."); return out.toString(); }
                if (!"accepted".equals(status)) { try { ContentValues sv = new ContentValues(); sv.put(CalendarContract.Events.SELF_ATTENDEE_STATUS, attendeeCode(status)); cr.update(u, sv, null, null); } catch (Exception e) { } }
                out.put("result", "added");
                return out.toString();
            } catch (Exception e) {
                try { out.put("result", "error"); out.put("msg", "Calendar error: " + e.getMessage()); } catch (Exception x) { }
                return out.toString();
            }
        }

        // ------------------------------------------------------------ Google Contacts
        @JavascriptInterface public String contacts() {
            JSONArray a = new JSONArray();
            try {
                ContentResolver cr = getContentResolver();
                LinkedHashMap<Long, JSONObject> map = new LinkedHashMap<Long, JSONObject>();
                Cursor c = cr.query(ContactsContract.Contacts.CONTENT_URI,
                        new String[] { ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME_PRIMARY, ContactsContract.Contacts.LOOKUP_KEY },
                        null, null, ContactsContract.Contacts.SORT_KEY_PRIMARY + " COLLATE LOCALIZED ASC");
                if (c != null) {
                    while (c.moveToNext()) {
                        JSONObject o = new JSONObject();
                        o.put("id", c.getLong(0));
                        o.put("name", q(c.getString(1)));
                        o.put("lookup", q(c.getString(2)));
                        o.put("emails", new JSONArray());
                        o.put("phones", new JSONArray());
                        map.put(c.getLong(0), o);
                    }
                    c.close();
                }
                Cursor e = cr.query(ContactsContract.CommonDataKinds.Email.CONTENT_URI, new String[] { ContactsContract.CommonDataKinds.Email.CONTACT_ID, ContactsContract.CommonDataKinds.Email.ADDRESS }, null, null, null);
                if (e != null) {
                    while (e.moveToNext()) {
                        JSONObject o = map.get(e.getLong(0));
                        String ad = e.getString(1);
                        if (o != null && ad != null && !contains(o.getJSONArray("emails"), ad)) o.getJSONArray("emails").put(ad);
                    }
                    e.close();
                }
                Cursor p = cr.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, new String[] { ContactsContract.CommonDataKinds.Phone.CONTACT_ID, ContactsContract.CommonDataKinds.Phone.NUMBER }, null, null, null);
                if (p != null) {
                    while (p.moveToNext()) {
                        JSONObject o = map.get(p.getLong(0));
                        String ph = p.getString(1);
                        if (o != null && ph != null && !contains(o.getJSONArray("phones"), ph)) o.getJSONArray("phones").put(ph);
                    }
                    p.close();
                }
                for (JSONObject o : map.values()) if (o.getString("name").length() > 0 || o.getJSONArray("emails").length() > 0 || o.getJSONArray("phones").length() > 0) a.put(o);
            } catch (Exception e) { }
            return a.toString();
        }

        private boolean contains(JSONArray a, String s) throws Exception {
            for (int i = 0; i < a.length(); i++) if (a.getString(i).equals(s)) return true;
            return false;
        }

        private String[] googleAccount() {
            try {
                Cursor c = getContentResolver().query(ContactsContract.RawContacts.CONTENT_URI, new String[] { ContactsContract.RawContacts.ACCOUNT_NAME, ContactsContract.RawContacts.ACCOUNT_TYPE }, ContactsContract.RawContacts.ACCOUNT_TYPE + "=?", new String[] { "com.google" }, null);
                if (c != null) {
                    try { if (c.moveToFirst()) return new String[] { c.getString(0), c.getString(1) }; } finally { c.close(); }
                }
            } catch (Exception e) { }
            return null;
        }

        @JavascriptInterface public String contactAccount() {
            String[] a = googleAccount();
            return a == null ? "" : a[0];
        }

        @JavascriptInterface public String contactAdd(String name, String email, String phone) {
            try {
                String[] acc = googleAccount();
                ArrayList<android.content.ContentProviderOperation> ops = new ArrayList<android.content.ContentProviderOperation>();
                ops.add(android.content.ContentProviderOperation.newInsert(ContactsContract.RawContacts.CONTENT_URI)
                        .withValue(ContactsContract.RawContacts.ACCOUNT_TYPE, acc == null ? null : acc[1])
                        .withValue(ContactsContract.RawContacts.ACCOUNT_NAME, acc == null ? null : acc[0]).build());
                if (name.length() > 0) ops.add(android.content.ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                        .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, name).build());
                if (email.length() > 0) ops.add(android.content.ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                        .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.Email.ADDRESS, email)
                        .withValue(ContactsContract.CommonDataKinds.Email.TYPE, ContactsContract.CommonDataKinds.Email.TYPE_HOME).build());
                if (phone.length() > 0) ops.add(android.content.ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                        .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, phone)
                        .withValue(ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE).build());
                getContentResolver().applyBatch(ContactsContract.AUTHORITY, ops);
                return "ok";
            } catch (Exception e) { return "Could not save the contact: " + e.getMessage(); }
        }

        @JavascriptInterface public void contactOpen(long id, String lookup) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, ContactsContract.Contacts.getLookupUri(id, lookup));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) { toastUi("No contacts app found"); }
        }

        @JavascriptInterface public void dial(String number) {
            try {
                Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number)));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) { }
        }

        private void toastUi(final String m) { runOnUiThread(new Runnable() { public void run() { toast(m); } }); }
    }
}
