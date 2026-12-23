package com.sanakaprix.sanaka;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.*;
import java.util.function.Consumer;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Keep network I/O off both the UI thread and the VM disk worker. */
final class AppUpdates {
    static final int SAVE = 904;
    interface Reply { void send(JSONObject request, String value, String error); }
    private final Activity activity;
    private final Reply reply;
    private final Consumer<String> progress;
    private final ExecutorService worker = Executors.newFixedThreadPool(2);
    private JSONObject pending;
    private File verified;
    AppUpdates(Activity activity, Reply reply, Consumer<String> progress) {
        this.activity = activity; this.reply = reply; this.progress = progress;
    }
    private HttpsURLConnection connect(String url, boolean api) throws IOException {
        HttpsURLConnection http = (HttpsURLConnection)new URL(url).openConnection();
        http.setConnectTimeout(8000); http.setReadTimeout(api ? 10000 : 30000);
        http.setUseCaches(false); http.setRequestProperty("User-Agent", "Sanaka-Android");
        if (api) http.setRequestProperty("Accept", "application/vnd.github.raw+json");
        try {
            if (http.getResponseCode() != 200) throw new IOException("Update source unavailable");
            return http;
        } catch (IOException e) { http.disconnect(); throw e; }
    }
    private String manifest(JSONObject req) throws Exception {
        String channel = req.getString("channel");
        if (!channel.matches("beta|release")) throw new IOException();
        boolean api = "api".equals(req.optString("source"));
        String path = api ? "https://api.github.com/repos/steve372a/sanaka/contents/updates/" :
            "https://raw.githubusercontent.com/steve372a/sanaka/main/updates/";
        HttpsURLConnection http = connect(path + channel + ".toml" + (api ? "?ref=main" : ""), api);
        try (InputStream in = http.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192]; int n;
            while ((n=in.read(buf)) != -1) {
                if (out.size()+n > 524288 || Thread.interrupted()) throw new IOException();
                out.write(buf,0,n);
            }
            return out.toString("UTF-8");
        } finally { http.disconnect(); }
    }
    void start(JSONObject req) throws Exception {
        boolean download = "downloadUpdate".equals(req.getString("action"));
        if (download) {
            if (pending != null) throw new IOException("Download in progress");
            pending = req;
        }
        worker.execute(() -> {
            try {
                if (!download) {
                    String text = manifest(req);
                    activity.runOnUiThread(() -> reply.send(req,text,""));
                    return;
                }
                File apk = download(req);
                activity.runOnUiThread(() -> {
                    if (activity.isDestroyed() || activity.isFinishing()) { apk.delete(); return; }
                    verified = apk;
                    try {
                        activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType("application/vnd.android.package-archive")
                            .putExtra(Intent.EXTRA_TITLE,req.optString("fileName")),SAVE);
                    } catch (RuntimeException e) { finish(req,"","Save unavailable"); }
                });
            } catch (Exception e) { activity.runOnUiThread(() -> finish(req,"","Update unavailable")); }
        });
    }
    private File download(JSONObject req) throws Exception {
        String name=req.getString("fileName"), version=req.getString("version");
        String url="https://github.com/steve372a/sanaka/releases/download/v"+version+"/"+name;
        long size=req.getLong("size");
        if (!name.matches("[A-Za-z0-9_.-]+\\.apk") || !version.matches("[0-9a-zA-Z.-]+") ||
            !url.equals(req.getString("url")) || size<=0 || size>2147483648L) throw new IOException();
        File file = File.createTempFile("sanaka-update-",".apk",activity.getCacheDir());
        boolean ok=false;
        try {
            HttpsURLConnection http = connect(url,false);
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            long count=0, last=-1;
            try (InputStream in=http.getInputStream(); OutputStream out=new FileOutputStream(file)) {
                byte[] buf=new byte[131072]; int n;
                while ((n=in.read(buf))!=-1) {
                    count+=n;
                    if (count>size || Thread.interrupted()) throw new IOException();
                    out.write(buf,0,n); hash.update(buf,0,n);
                    long percent=count*99/size;
                    if (percent!=last) {
                        progress.accept(new JSONObject().put("fileName",name).put("version",version).put("status","downloading")
                            .put("receivedBytes",count).put("totalBytes",size).put("percent",percent).toString());
                        last=percent;
                    }
                }
            } finally { http.disconnect(); }
            String digest=String.format(java.util.Locale.ROOT,"%064x",new java.math.BigInteger(1,hash.digest()));
            if (count!=size || !digest.equals(req.getString("sha256"))) throw new IOException();
            android.content.pm.PackageManager pm=activity.getPackageManager();
            android.content.pm.PackageInfo apk=pm.getPackageArchiveInfo(file.getPath(),android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
            android.content.pm.PackageInfo local=pm.getPackageInfo(activity.getPackageName(),android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
            if (apk==null || !local.packageName.equals(apk.packageName) || !version.equals(apk.versionName)
                || apk.getLongVersionCode()<local.getLongVersionCode() || apk.signingInfo==null ||
                !java.util.Arrays.equals(local.signingInfo.getApkContentsSigners(),apk.signingInfo.getApkContentsSigners())) throw new IOException();
            ok=true; return file;
        } finally { if (!ok) file.delete(); }
    }
    void save(Uri uri) {
        final JSONObject req=pending; final File file=verified;
        if (req==null || file==null) return;
        if (uri==null) { finish(req,"",""); return; }
        worker.execute(() -> {
            try {
                try (InputStream in=new FileInputStream(file); OutputStream out=activity.getContentResolver().openOutputStream(uri,"w")) {
                    byte[] buf=new byte[131072]; int n;
                    while ((n=in.read(buf))!=-1) out.write(buf,0,n);
                }
                String name=req.optString("fileName");
                try (Cursor cursor=activity.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                    if(cursor!=null && cursor.moveToFirst()) name=cursor.getString(0);
                } catch (RuntimeException ignored) { }
                String saved=name;
                activity.runOnUiThread(() -> finish(req,saved,""));
            } catch (Exception e) { activity.runOnUiThread(() -> finish(req,"","Save failed")); }
        });
    }
    private void finish(JSONObject req,String value,String error) {
        if (pending==req) { if (verified!=null) verified.delete(); verified=null; pending=null; }
        reply.send(req,value,error);
    }
    void close() { worker.shutdownNow(); if (verified!=null) verified.delete(); }
}
