package com.sanakaprix.sanaka;

import android.content.*;
import android.content.res.Configuration;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.util.Log;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import org.json.*;

/** Only packaged resources can reach the workspace bridge. Each load owns its callbacks. */
final class WebShell {
    private static final String PAGE="https://sanaka.invalid/android.html";
    private static final String TAG="SanakaUI";
    private final MainActivity activity;
    private final FrameLayout root;
    private final SharedPreferences store;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private volatile int generation;
    private WebView web;
    private LinearLayout cover;
    private boolean software,ready;
    private String provider="未检测到 WebView";

    WebShell(MainActivity activity,FrameLayout root,SharedPreferences store){
        this.activity=activity;this.root=root;this.store=store;
    }
    int width(){return web.getWidth();}
    void back(){if(!ready)activity.moveTaskToBack(true);else call("sanakaBack","");}
    void event(String name,String value){call("sanakaEvent",JSONObject.quote(name)+","+JSONObject.quote(value));}
    void reply(JSONObject req,String value,String error){
        if(req.optInt("pageId")==generation)call("sanakaReply",req.optInt("seq")+","+JSONObject.quote(value)+","+JSONObject.quote(error));
    }
    private void call(String method,String args){
        if(web!=null)web.evaluateJavascript("window."+method+" && window."+method+"("+args+")",null);
    }
    private final class Bridge {
        final int page=generation;
        @JavascriptInterface public String mac(String id){return MainActivity.mac(id);}
        @JavascriptInterface public String read(String key){return activity.read(key);}
        @JavascriptInterface public boolean write(String key,String value){
            return page==generation && !"snapshot".equals(key) && store.edit().putString(key,value).commit();
        }
        @JavascriptInterface public void post(String json){
            try{
                JSONObject req=new JSONObject(json).put("pageId",page);
                activity.runOnUiThread(()->{if(page==generation)activity.handle(req);});
            }catch(JSONException e){Log.w(TAG,"Invalid message");}
        }
        @JavascriptInterface public void ready(){activity.runOnUiThread(()->{
            if(page!=generation||ready)return;
            web.postVisualStateCallback(page,new WebView.VisualStateCallback(){
                @Override public void onComplete(long id){if(page==generation)show(page);}
            });
        });}
        @JavascriptInterface public void failed(){activity.runOnUiThread(()->fail(page,"JS"));}
    }
    private WebResourceResponse serve(WebResourceRequest request){
        Uri uri=request.getUrl();String path=uri.getPath();
        if("GET".equals(request.getMethod())&&"https".equals(uri.getScheme())&&"sanaka.invalid".equals(uri.getAuthority())
            &&path!=null&&("/android.html".equals(path)||path.matches("/assets/[a-zA-Z0-9_.-]+"))&&!path.contains("..")){
            String type=path.endsWith(".html")?"text/html":path.endsWith(".js")?"application/javascript":
                path.endsWith(".css")?"text/css":path.endsWith(".svg")?"image/svg+xml":path.endsWith(".ttf")?"font/ttf":path.endsWith(".webp")?"image/webp":"image/png";
            try{return new WebResourceResponse(type,type.startsWith("image/")||type.equals("font/ttf")?null:"UTF-8",
                activity.getAssets().open("web"+path));}catch(IOException ignored){}
        }
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",null,new ByteArrayInputStream(new byte[0]));
    }
    void start(boolean retry){
        if(web!=null)activity.closeWorkspace();
        close();software=retry;
        int page=generation;
        panel(null);
        try{
            android.content.pm.PackageInfo info=WebView.getCurrentWebViewPackage();
            if(info!=null)provider="WebView "+info.versionName;
            Log.i(TAG,"Android "+Build.VERSION.RELEASE+" "+provider+" software="+retry);
            web=new WebView(activity);
            if(retry)web.setLayerType(View.LAYER_TYPE_SOFTWARE,null);
            web.setBackgroundColor(Color.TRANSPARENT);
            web.setOverScrollMode(View.OVER_SCROLL_NEVER);
            web.setVerticalScrollBarEnabled(false);web.setHorizontalScrollBarEnabled(false);
            WebSettings options=web.getSettings();
            options.setJavaScriptEnabled(true);options.setDomStorageEnabled(true);
            options.setAllowFileAccess(false);options.setAllowContentAccess(false);
            options.setCacheMode(WebSettings.LOAD_NO_CACHE);
            web.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                    String url=req.getUrl().toString();return !PAGE.equals(url)&&!url.startsWith(PAGE+"#");
                }
                @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req){return serve(req);}
                @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError error){
                    if(req.isForMainFrame())timer.post(()->fail(page,"LOAD-"+error.getErrorCode()));
                }
                @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail details){
                    fail(page,details.didCrash()?"CRASH":"KILLED");return true;
                }
            });
            web.setWebChromeClient(new WebChromeClient(){
                @Override public boolean onConsoleMessage(ConsoleMessage m){
                    if(m.messageLevel()==ConsoleMessage.MessageLevel.ERROR)Log.w(TAG,"JS error line "+m.lineNumber());
                    return true;
                }
            });
            web.addJavascriptInterface(new Bridge(),"SanakaNative");
            root.addView(web,0,new FrameLayout.LayoutParams(-1,-1));
            timer.postDelayed(()->{if(!ready)fail(page,"TIMEOUT");},12000);
            web.loadUrl(PAGE);
        }catch(RuntimeException|LinkageError e){fail(page,"WEBVIEW");}
    }
    private void show(int page){
        ready=true;timer.removeCallbacksAndMessages(null);
        root.removeView(cover);cover=null;
        Log.i(TAG,"Workspace rendered");
        timer.postDelayed(()->verifyFrame(page,0),650);
    }
    // A DOM commit alone cannot detect a blank GPU surface. Sample only this window,
    // downscaled in memory; never store pixels and skip when backgrounded.
    private void verifyFrame(int page,int attempt){
        if(page!=generation||!ready||!activity.hasWindowFocus()||web.getWidth()<64||web.getHeight()<64)return;
        int[] xy=new int[2];web.getLocationInWindow(xy);
        Rect area=new Rect(xy[0],xy[1],xy[0]+web.getWidth(),xy[1]+web.getHeight());
        area.inset(area.width()/30,area.height()/30);
        Bitmap bitmap=Bitmap.createBitmap(48,80,Bitmap.Config.ARGB_8888);
        try{
            PixelCopy.request(activity.getWindow(),area,bitmap,result->{
                try{
                    if(page!=generation||result!=PixelCopy.SUCCESS||!activity.hasWindowFocus())return;
                    int low=255,high=0;
                    for(int y=0;y<80;y++)for(int x=0;x<48;x++){
                        int c=Color.green(bitmap.getPixel(x,y));low=Math.min(low,c);high=Math.max(high,c);
                    }
                    if(high-low>8)return;
                    if(attempt==0)timer.postDelayed(()->verifyFrame(page,1),850);
                    else fail(page,"BLANK");
                }finally{bitmap.recycle();}
            },new Handler(Looper.getMainLooper()));
        }catch(IllegalArgumentException e){bitmap.recycle();}
    }
    private void fail(int page,String reason){
        if(page!=generation||activity.isDestroyed())return;
        Log.w(TAG,"Display failed "+reason);
        close();activity.detach();
        if(!software&&!reason.equals("WEBVIEW"))timer.post(()->start(true));
        else panel(reason);
    }
    private void panel(String error){
        boolean dark=(activity.getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        int bg=dark?0xff241c30:0xfffaf7fb;
        activity.applyWindow(false,dark,bg);
        cover=new LinearLayout(activity);cover.setOrientation(LinearLayout.VERTICAL);cover.setGravity(Gravity.CENTER);
        cover.setBackgroundColor(bg);cover.setClickable(true);
        int dp=Math.round(activity.getResources().getDisplayMetrics().density*24);
        cover.setPadding(dp,dp,dp,dp);
        ImageView logo=new ImageView(activity);logo.setImageResource(activity.getResources().getIdentifier("brand","drawable",activity.getPackageName()));
        cover.addView(logo,dp*4,dp*4);
        TextView title=new TextView(activity);title.setTextColor(dark?0xfff2e9fc:0xff35283f);title.setTextSize(16);title.setGravity(Gravity.CENTER);
        title.setPadding(0,dp,0,dp);
        title.setText(error==null?(software?"正在尝试兼容显示…":"Sanaka"):"无法显示 Sanaka 界面\n请检查或更新 Android System WebView 后重试。\n\nAndroid "+Build.VERSION.RELEASE+" · "+provider+"\n"+error);
        cover.addView(title);
        if(error!=null){Button retry=new Button(activity);retry.setText("重新加载");retry.setOnClickListener(v->start(false));cover.addView(retry);}
        root.addView(cover,new FrameLayout.LayoutParams(-1,-1));
    }
    void close(){
        generation++;ready=false;timer.removeCallbacksAndMessages(null);
        if(cover!=null){root.removeView(cover);cover=null;}
        if(web!=null){WebView old=web;web=null;root.removeView(old);old.destroy();}
    }
}
