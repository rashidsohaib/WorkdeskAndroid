package com.workdesk.android;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Enumeration;
import java.util.Map;

/**
 * Owns the WorkDesk engine process (so it keeps running when the screen is off or the app is minimised)
 * and, when background sync is on, checks the mailboxes every few minutes and posts new-mail notifications.
 */
public class SyncService extends Service {
    static final String PREFS = "wd_bg";
    static final String ACT_SYNC = "com.workdesk.android.SYNC";
    static volatile Process engine;
    static volatile String url;
    static volatile boolean visible;
    private static volatile boolean starting;
    private static volatile boolean stopping;
    private static String resolverToken;
    private static int resolverPort;
    private static ServerSocket resolverSock;
    private static volatile boolean cycling;

    // ------------------------------------------------------------ public helpers (used by MainActivity)
    static void boot(Context c) {
        Intent i = new Intent(c, SyncService.class);
        c.startService(i);
    }

    static int notifId(String account) { return 100 + Math.abs(account.toLowerCase().hashCode() % 1000); }

    static void clearNotif(Context c, String account) {
        if (account == null || account.length() == 0) return;
        try { ((NotificationManager) c.getSystemService(NOTIFICATION_SERVICE)).cancel(notifId(account)); } catch (Exception e) { }
    }

    static SharedPreferences sp(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE); }

    static boolean enabled(Context c) { return sp(c).getBoolean("enabled", true); }

    // ------------------------------------------------------------ lifecycle
    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent in, int flags, int startId) {
        stopping = false;
        ensureEngine();
        applyForeground();
        if (enabled(this)) {
            if (in != null && ACT_SYNC.equals(in.getAction())) runCycle(); else schedule(60 * 1000L);
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        stopping = true;
        cancelAlarm();
        killEngine();
        super.onDestroy();
    }

    /** Called by the Activity when it closes and background sync is off. */
    static void shutdown(Context c) {
        c.stopService(new Intent(c, SyncService.class));
    }

    private static void killEngine() {
        try { if (engine != null) { engine.getOutputStream().close(); engine.destroy(); } } catch (Exception e) { }
        engine = null; url = null; starting = false;
        try { if (resolverSock != null) resolverSock.close(); } catch (Exception e) { }
        resolverSock = null;
    }

    // ------------------------------------------------------------ foreground notification + channels
    private void channel(String id, String name, int importance) {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> cc = Class.forName("android.app.NotificationChannel");
            Object ch = cc.getConstructor(String.class, CharSequence.class, int.class).newInstance(id, name, importance);
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            NotificationManager.class.getMethod("createNotificationChannel", cc).invoke(nm, ch);
        } catch (Exception e) { }
    }

    private Notification.Builder builder(String ch) {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) return Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, ch);
        } catch (Exception e) { }
        return new Notification.Builder(this);
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    }

    private void applyForeground() {
        if (enabled(this)) {
            channel("sync", "Background sync", 2);
            Notification n = builder("sync").setSmallIcon(R.drawable.ic_stat_mail).setContentTitle("WorkDesk Android")
                    .setContentText("Keeping your mail up to date").setContentIntent(openApp()).setOngoing(true).build();
            try { startForeground(1, n); } catch (Exception e) { }
        } else {
            try { stopForeground(true); } catch (Exception e) { }
        }
    }

    // ------------------------------------------------------------ scheduling
    private PendingIntent alarmIntent() {
        Intent i = new Intent(this, SyncService.class).setAction(ACT_SYNC);
        return PendingIntent.getService(this, 7, i, PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    }

    private void schedule(long ms) {
        try {
            AlarmManager am = (AlarmManager) getSystemService(ALARM_SERVICE);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + ms, alarmIntent());
        } catch (Exception e) { }
    }

    private void cancelAlarm() {
        try { ((AlarmManager) getSystemService(ALARM_SERVICE)).cancel(alarmIntent()); } catch (Exception e) { }
    }

    private void runCycle() {
        if (cycling) return;
        cycling = true;
        new Thread(new Runnable() {
            public void run() {
                PowerManager.WakeLock wl = null;
                try {
                    wl = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "workdesk:sync");
                    wl.acquire(4 * 60 * 1000L);
                    for (int w = 0; w < 40 && url == null; w++) Thread.sleep(500);
                    if (url != null) syncAll();
                } catch (Exception e) { }
                finally {
                    cycling = false;
                    try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception e) { }
                    if (!stopping && enabled(SyncService.this)) schedule(Math.max(5, sp(SyncService.this).getInt("interval", 15)) * 60 * 1000L);
                }
            }
        }).start();
    }

    // ------------------------------------------------------------ engine RPC + sync
    private String rpc(String cmd, JSONObject args) throws Exception {
        String u = url;
        if (u == null) throw new Exception("engine not ready");
        URL base = new URL(u);
        String tok = u.substring(u.indexOf("t=") + 2);
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + base.getPort() + "/rpc/" + cmd).openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(5000);
        c.setReadTimeout(120000);
        c.setRequestProperty("X-WD", "1");
        c.setRequestProperty("Cookie", "wd=" + tok);
        c.setRequestProperty("Content-Type", "application/json");
        OutputStream o = c.getOutputStream();
        o.write(args.toString().getBytes("UTF-8"));
        o.close();
        BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) sb.append(line);
        r.close();
        return sb.toString();
    }

    private void syncAll() {
        SharedPreferences p = sp(this);
        JSONArray accs;
        try { accs = new JSONArray(p.getString("accounts", "[]")); } catch (Exception e) { return; }
        for (int i = 0; i < accs.length(); i++) {
            String a = accs.optString(i);
            if (a.length() == 0 || stopping) continue;
            try {
                JSONObject args = new JSONObject().put("username", a).put("folder", "INBOX");
                JSONObject res = new JSONObject(rpc("sync_folder_now", args));
                JSONObject ok = res.optJSONObject("ok");
                if (ok == null) continue;
                int added = ok.optInt("added", 0);
                boolean primed = p.getBoolean("primed_" + a, false);
                p.edit().putBoolean("primed_" + a, true).putLong("last", System.currentTimeMillis()).apply();
                try { rpc("warm_inbox", new JSONObject().put("username", a)); } catch (Exception e) { }
                if (added > 0 && primed && added <= 50 && !visible && p.getBoolean("notify", true)) notifyNew(a, added);
            } catch (Exception e) { }
        }
    }

    private void notifyNew(String account, int added) {
        try {
            JSONObject args = new JSONObject().put("username", account).put("folder", "INBOX").put("grouped", false)
                    .put("sort", "date").put("desc", true).put("page", 1).put("page_size", Math.min(added, 5));
            JSONObject res = new JSONObject(rpc("list_page", args));
            JSONArray items = res.getJSONObject("ok").getJSONArray("items");
            channel("mail", "New mail", 4);
            Notification.InboxStyle st = new Notification.InboxStyle();
            String first = "";
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.getJSONObject(i);
                String line = it.optString("from") + " — " + it.optString("subject");
                if (i == 0) first = line;
                st.addLine(line);
            }
            String title = added == 1 ? "New email" : added + " new emails";
            Notification.Builder b = builder("mail").setSmallIcon(R.drawable.ic_stat_mail).setContentTitle(title)
                    .setContentText(added == 1 ? first : account).setContentIntent(openApp()).setAutoCancel(true).setWhen(System.currentTimeMillis());
            if (items.length() > 1) { st.setSummaryText(account); b.setStyle(st); }
            else if (items.length() == 1) b.setSubText(account);
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(notifId(account), b.build());
        } catch (Exception e) { }
    }

    // ------------------------------------------------------------ engine process + DNS helper
    private synchronized void ensureEngine() {
        if (starting) return;
        if (engine != null) {
            boolean alive = true;
            try { engine.exitValue(); alive = false; } catch (IllegalThreadStateException e) { }
            if (alive && url != null) return;
            if (alive) return;
            killEngine();
        }
        starting = true;
        startResolver();
        new Thread(new Runnable() {
            public void run() {
                try {
                    File home = getFilesDir();
                    new File(home, "Downloads").mkdirs();
                    File bin = new File(getApplicationInfo().nativeLibraryDir, "libworkdesk.so");
                    ProcessBuilder pb = new ProcessBuilder(bin.getAbsolutePath());
                    Map<String, String> e = pb.environment();
                    e.put("HOME", home.getAbsolutePath());
                    e.put("XDG_DATA_HOME", new File(home, "data").getAbsolutePath());
                    e.put("XDG_CONFIG_HOME", new File(home, "config").getAbsolutePath());
                    e.put("XDG_CACHE_HOME", getCacheDir().getAbsolutePath());
                    e.put("WORKDESK_SHELL", "electron");
                    e.put("WD_RESOLVER", String.valueOf(resolverPort));
                    e.put("WD_RESOLVER_TOKEN", resolverToken);
                    try { e.put("SSL_CERT_FILE", caBundle().getAbsolutePath()); } catch (Exception ex) { e.put("SSL_CERT_DIR", "/system/etc/security/cacerts"); }
                    engine = pb.start();
                    BufferedReader r = new BufferedReader(new InputStreamReader(engine.getInputStream()));
                    String line;
                    while ((line = r.readLine()) != null) {
                        if (line.startsWith("WD_READY ")) { url = new JSONObject(line.substring(9)).getString("url"); break; }
                    }
                } catch (Exception ex) { }
                starting = false;
            }
        }).start();
    }

    private File caBundle() throws Exception {
        File f = new File(getFilesDir(), "cacert.pem");
        KeyStore ks = KeyStore.getInstance("AndroidCAStore");
        ks.load(null, null);
        StringBuilder sb = new StringBuilder();
        Enumeration<String> en = ks.aliases();
        while (en.hasMoreElements()) {
            Certificate c = ks.getCertificate(en.nextElement());
            if (!(c instanceof X509Certificate)) continue;
            sb.append("-----BEGIN CERTIFICATE-----\n");
            sb.append(android.util.Base64.encodeToString(c.getEncoded(), android.util.Base64.NO_WRAP).replaceAll("(.{64})", "$1\n").trim());
            sb.append("\n-----END CERTIFICATE-----\n");
        }
        FileOutputStream o = new FileOutputStream(f);
        o.write(sb.toString().getBytes("US-ASCII"));
        o.close();
        return f;
    }

    /** Android has no resolv.conf: the engine asks us (127.0.0.1) to resolve host names. */
    private void startResolver() {
        resolverToken = Long.toHexString(Double.doubleToLongBits(Math.random())) + Long.toHexString(System.nanoTime());
        try {
            final ServerSocket ss = new ServerSocket(0, 20, InetAddress.getByName("127.0.0.1"));
            resolverSock = ss;
            resolverPort = ss.getLocalPort();
            Thread t = new Thread(new Runnable() {
                public void run() {
                    while (!stopping) {
                        try {
                            final Socket c = ss.accept();
                            new Thread(new Runnable() { public void run() { answer(c); } }).start();
                        } catch (Exception e) { return; }
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        } catch (Exception e) { resolverPort = 0; }
    }

    private void answer(Socket c) {
        try {
            c.setSoTimeout(10000);
            String line = new BufferedReader(new InputStreamReader(c.getInputStream())).readLine();
            StringBuilder out = new StringBuilder();
            if (line != null && line.startsWith(resolverToken + " ")) {
                String h = line.substring(resolverToken.length() + 1).trim();
                if (h.matches("[A-Za-z0-9._-]{1,253}")) {
                    for (InetAddress a : InetAddress.getAllByName(h)) out.append(a.getHostAddress()).append(' ');
                }
            }
            out.append('\n');
            OutputStream o = c.getOutputStream();
            o.write(out.toString().getBytes("UTF-8"));
            o.flush();
        } catch (Exception e) { /* empty answer */ }
        try { c.close(); } catch (Exception e) { }
    }
}
