package com.sanakaprix.sanaka;

import android.app.Activity;
import android.content.*;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.util.Log;
import android.view.*;
import android.widget.*;
import java.io.*;
import org.json.*;

public final class MainActivity extends Activity {
    private WebShell shell;
    private PhysicalUsb usb;
    private final DiskWorkspace workspace=new DiskWorkspace();
    private boolean menuOpen,guestGesture;
    private final android.graphics.RectF overlay=new android.graphics.RectF();
    private RemoteClient remote;
    private RemoteHost remoteHost;
    private String remoteGuest;
    private FrameLayout root;
    private GuestView guest;
    private SharedPreferences store;
    private JSONObject transfer;
    private final AppUpdates appUpdates = new AppUpdates(this, this::reply, value -> event("updateProgress",value));
    private boolean starting;
    private GpuCheck gpuCheck;
    private boolean immersive, imeVisible;
    private boolean edgeToEdgeGuest;
    private final BroadcastReceiver receiver=new BroadcastReceiver(){
        @Override public void onReceive(Context c,Intent i){
            if(Intent.ACTION_SCREEN_OFF.equals(i.getAction()) || Intent.ACTION_SCREEN_ON.equals(i.getAction())){
                if(guest!=null)guest.screenChanged();
                CoreAllocation.visibilityChanged();
                return;
            }
            if(i.hasExtra("bios")){event("bios",i.getStringExtra("bios"));return;}
            if(i.hasExtra("bootFailure")){event("bootFailure",i.getStringExtra("bootFailure"));return;}
            starting=false;
            event("runtime",VmService.busy?"":VmService.message);
            if(!VmService.busy && remoteGuest==null) detach();
        }
    };

    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        store=getSharedPreferences("workspace",0);
        remote=new RemoteClient(this);
        root=new FrameLayout(this);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener(this::applyInsets);
        }
        if(Build.VERSION.SDK_INT>=29){
            getWindow().setNavigationBarContrastEnforced(false);
            getWindow().setStatusBarContrastEnforced(false);
        }
        if(Build.VERSION.SDK_INT<30)root.getViewTreeObserver().addOnGlobalLayoutListener(()->{
            android.graphics.Rect visible=new android.graphics.Rect();
            root.getWindowVisibleDisplayFrame(visible);
            int height=root.getRootView().getHeight();
            updateIme(height-visible.bottom>height/5);
        });
        setContentView(root);
        IntentFilter filter=new IntentFilter(VmService.UPDATE);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        if(Build.VERSION.SDK_INT>=33) registerReceiver(receiver,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(receiver,filter);
        shell=new WebShell(this,root,store);
        usb=new PhysicalUsb(this,()->event("usbChanged",""));
        shell.start(false);
    }
    void applyWindow(boolean console,boolean dark,int color){
        Window window=getWindow();
        root.setBackgroundColor(color);
        window.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(color));
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        boolean changed=immersive!=console;
        immersive=console;
        int orientation=console ? ActivityInfo.SCREEN_ORIENTATION_FULL_USER : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
        if(getRequestedOrientation()!=orientation)setRequestedOrientation(orientation);
        if(changed){
            WindowManager.LayoutParams attrs=window.getAttributes();
            attrs.layoutInDisplayCutoutMode=console ? (Build.VERSION.SDK_INT>=30 ?
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES)
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            window.setAttributes(attrs);
            if(Build.VERSION.SDK_INT<30)root.setPadding(0,0,0,0);
            root.requestApplyInsets();
        }
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController bars=window.getInsetsController();
            if(bars==null)return;
            int light=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            bars.setSystemBarsAppearance(dark?0:light,light);
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if(!imeVisible)bars.hide(WindowInsets.Type.systemBars());
        }else{
            int flags=dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            flags|=View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            window.getDecorView().setSystemUiVisibility(flags);
            if(Build.VERSION.SDK_INT==29)root.setOnApplyWindowInsetsListener((v,i)->{
                v.setPadding(0,0,0,immersive && !imeVisible ? gestureGap(i.getMandatorySystemGestureInsets().bottom) : 0);
                return i;
            });
        }
    }

    private int gestureGap(int bottom){
        if(edgeToEdgeGuest)return 0;
        float dp=getResources().getDisplayMetrics().density;
        return bottom>0 && bottom<40*dp ? bottom : 0;
    }
    private WindowInsets applyInsets(View v,WindowInsets insets){
        android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.displayCutout()|WindowInsets.Type.captionBar());
        int side=Math.max(safe.left,safe.right);
        boolean visible=insets.isVisible(WindowInsets.Type.ime());
        // In landscape a three-button navigation bar can return beside the IME.
        android.graphics.Insets occupied=insets.getInsets(WindowInsets.Type.ime() |
            (visible ? WindowInsets.Type.navigationBars() : 0));
        int bottom=Math.max(safe.bottom,occupied.bottom);
        if(immersive && !visible){
            int gesture=insets.getInsetsIgnoringVisibility(WindowInsets.Type.mandatorySystemGestures()).bottom;
            int nav=insets.getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom;
            bottom=Math.max(bottom,gestureGap(Math.max(gesture,nav)));
        }
        v.setPadding(Math.max(side,occupied.left),safe.top,Math.max(side,occupied.right),bottom);
        updateIme(visible);
        return WindowInsets.CONSUMED;
    }
    private void updateIme(boolean visible){
        if(imeVisible==visible)return;
        imeVisible=visible;
        event("ime",visible?"open":"closed");
        if(!visible)root.post(this::restoreFullscreen);
    }
    private void restoreFullscreen(){
        if(imeVisible || !hasWindowFocus())return;
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController bars=getWindow().getInsetsController();
            if(bars!=null)bars.hide(WindowInsets.Type.systemBars());
        }else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    static String mac(String id){
            try{
                byte[] d=java.security.MessageDigest.getInstance("SHA-256").digest(id.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                return String.format(java.util.Locale.ROOT,"52:54:00:%02x:%02x:%02x",d[0],d[1],d[2]);
            }catch(java.security.NoSuchAlgorithmException ex){throw new IllegalStateException(ex);}
        }
    String read(String key){
            if(key.equals("bootFailure-"+VmService.machineId)){
                VmSnapshots.Session session=VmService.snapshots;
                return session==null?"":session.bootFailure;
            }
            if(key.equals("biosMenu")){
                VmSnapshots.Session session=VmService.snapshots;
                return session!=null && session.canReset ? VmService.machineId : "";
            }
            if(!key.equals("snapshot"))return store.getString(key,"");
            Engine old=new Engine(MainActivity.this,"mobile");
            SharedPreferences p=old.prefs;
            try{return new JSONObject().put("running",VmService.busy?VmService.machineId:"")
                .put("arch",Build.SUPPORTED_ABIS[0]).put("vmvga",old.hasVmvga())
                .put("cpu",p.getString("cpu","core2duo")).put("cores",p.getString("cores","2"))
                .put("ram",p.getString("ram","2048")).put("bus",p.getString("bus","SATA"))
                .put("disk",old.disk().isFile()?old.disk().getName()+"/"+p.getString("diskName","Sanaka.qcow2"):"")
                .put("iso",old.iso().isFile() && p.getBoolean("mount",true)?old.iso().getName()+"/"+p.getString("isoName","安装光盘"):"").toString();}
            catch(JSONException e){throw new IllegalStateException(e);}
        }
    private void event(String name,String value){
        runOnUiThread(()->{if(shell!=null&&!isDestroyed())shell.event(name,value);});
    }
    private void reply(JSONObject req,String value,String error){
        if(!isDestroyed())shell.reply(req,value,error);
    }
    private boolean openingHost;
    private void openRemoteHost(JSONObject data,String password)throws IOException{
        if(openingHost||remoteHost!=null)throw new IOException("请先关闭当前共享");
        openingHost=true;
        RemoteHost next=new RemoteHost(this,q->event("remoteHost",q.toString()));
        files.execute(()->{
            try{
                String state=next.start(password).toString();
                runOnUiThread(()->{
                    openingHost=false;
                    if(isDestroyed()||isFinishing()){next.close();return;}
                    remoteHost=next;reply(data,state,"");
                });
            }catch(Exception e){
                next.close();Log.w("Sanaka","Remote host startup failed",e);
                String reason=e instanceof java.net.BindException?"端口 37937 已被占用":
                    e.getClass()==IOException.class?e.getMessage():"无法开启共享，请检查局域网及系统密钥服务";
                runOnUiThread(()->{openingHost=false;reply(data,"",reason);});
            }
        });
    }
    private void stopRemoteHost(){
        RemoteHost current=remoteHost;remoteHost=null;
        if(current!=null)current.close();
    }

    private void start(JSONObject data,Engine engine,String id)throws Exception{
        String arch=data.optString("arch");
        java.util.ArrayList<String> args=engine.validate(arch,data.getJSONArray("args"));
        startForegroundService(new Intent(this,VmService.class).putExtra("machineId",id).putExtra("arch",arch).putStringArrayListExtra("args",args)
            .putExtra("openGL",data.optBoolean("openGL",false))
            .putExtra("autoRenderer",data.optBoolean("autoRenderer",false))
            .putExtra("vnc",data.optString("vnc",""))
            .putExtra("clipboard",data.optBoolean("clipboard")?mac(id):""));
        starting=true;
    }

    void handle(JSONObject data){
        try{
            String action=data.getString("action"),id=data.optString("id");
            if(data.has("hostRequest")&&(remoteHost==null||!remoteHost.pending(data.getString("hostRequest"))))
                throw new IOException("远程请求已结束");
            switch(action){
                case "updateManifest":case "downloadUpdate":
                    if(data.has("hostRequest"))throw new IOException("Local updates only");
                    appUpdates.start(data);return;
                case "physicalUsb":usb.request(data,(value,error)->runOnUiThread(()->reply(data,value,error)));return;
                case "sealVnc":reply(data,VncListener.seal(id,data),"");return;
                case "theme":applyWindow(data.optBoolean("consoleOpen"),data.optBoolean("dark"),Color.parseColor(data.getString("color")));break;
                case "exit":moveTaskToBack(true);break;
                case "detach":detach();break;
                case "viewport":place(data);break;
                case "displayStats":reply(data,guest==null?"[0,0,0]":guest.displayStats(),"");return;
                case "deviceStats":
                    CoreAllocation.worker.execute(()->{
                        try{String stats=DeviceStats.sample(this).toString();runOnUiThread(()->reply(data,stats,""));}
                        catch(Exception e){runOnUiThread(()->reply(data,"","Statistics unavailable"));}
                    });return;
                case "batterySettings":
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package",getPackageName(),null)));
                    } catch(ActivityNotFoundException|SecurityException ex){
                        throw new IOException("请在系统设置中打开 Sanaka 的应用信息，查看电池设置");
                    }
                    reply(data,"ok","");return;
                case "coreAllocation":
                    CoreAllocation.worker.execute(()->{
                        try{String value=CoreAllocation.request(this,data);runOnUiThread(()->reply(data,value,""));}
                        catch(Exception ex){runOnUiThread(()->reply(data,"",ex instanceof IOException?ex.getMessage():"无法读取设备核心信息"));}
                    });return;
                case "remote":
                    JSONObject q=data.getJSONObject("request");
                    if("host".equals(q.optString("action"))){
                        try{openRemoteHost(data,q.getString("password"));}catch(Exception e){reply(data,"",e.getMessage());}return;
                    }
                    if("status".equals(q.optString("action"))){reply(data,remoteHost==null?"null":remoteHost.state().toString(),"");return;}
                    if("stopHost".equals(q.optString("action"))){stopRemoteHost();reply(data,"true","");return;}
                    if(q.optString("action").startsWith("share")){
                        files.execute(()->{
                            try{String response=SharedDirectory.request(this,q,()->event("shareUnmounted",q.optString("id")));runOnUiThread(()->reply(data,response,""));}
                            catch(Exception e){runOnUiThread(()->reply(data,"",e instanceof IOException?e.getMessage():"无法连接共享 U 盘"));}
                        });return;
                    }
                    remote.request(data.getJSONObject("request"),(value,error)->runOnUiThread(()->reply(data,value,error)));return;
                case "gpuCancel":
                    if(gpuCheck!=null)gpuCheck.cancel();
                    break;
                case "hostReply":
                    if(remoteHost!=null)remoteHost.reply(data);
                    reply(data,"true","");return;
                case "gpuCheck":
                    if(gpuCheck!=null)throw new IOException("兼容性测试正在进行");
                    GpuCheck test=new GpuCheck(this);
                    gpuCheck=test;
                    files.execute(()->{
                        String result="";
                        try{result=test.run(stage->event("gpuProgress",stage));}
                        catch(Exception e){Log.w("SanakaUI","GPU test interrupted",e);}
                        String report=result;
                        runOnUiThread(()->{
                            gpuCheck=null;
                            reply(data,report,report.isEmpty()?"测试未完成，请检查 3D 运行组件后重试":"");
                        });
                    });
                    return;
                case "listSharedFolders":
                    files.execute(()->{
                        try{String list=SharedDocuments.children(this,data.optString("sub"));runOnUiThread(()->reply(data,list,""));}
                        catch(IOException e){runOnUiThread(()->reply(data,"",e.getMessage()));}
                    });return;
                case "openSharedFiles":
                    SharedDocuments.open(this,data.optString("sub"));
                    break;
                case "copySharedLocation":
                    getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Sanaka",SharedDocuments.location(data.optString("sub"))));
                    break;
                case "addSharedFiles":
                    if(transfer!=null)throw new IOException("请等待文件操作完成");
                    Intent addFiles=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
                    startActivityForResult(addFiles,SharedDocuments.IMPORT);
                    transfer=data;return;
                case "open":
                    Uri target=Uri.parse(data.optString("url"));
                    if("https".equals(target.getScheme()))startActivity(new Intent(Intent.ACTION_VIEW,target));
                    break;
                case "template":
                    if(transfer!=null)throw new IOException("请等待文件操作完成");
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),Media.TEMPLATE);
                    transfer=data;return;
                case "closeWorkspace":files.execute(workspace::close);break;
                case "workspace":{
                    if(starting||VmService.busy||transfer!=null)throw new IOException("请关闭虚拟机并等待文件操作完成");
                    Engine storage=new Engine(this,id);
                    File source=storage.media(data.getString("disk"),Engine.DISK);
                    JSONObject request=data.getJSONObject("request");
                    String op=request.getString("op");
                    if(op.matches("export|exportImage|import")){
                        boolean saveFile=!op.equals("import");
                        Intent pick=new Intent(saveFile?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                        if(saveFile)pick.putExtra(Intent.EXTRA_TITLE,op.equals("exportImage")?storage.prefs.getString(source.getName(),source.getName()):request.getString("name"));
                        startActivityForResult(pick,saveFile?Media.EXPORT:Media.DISK);transfer=data;return;
                    }
                    transfer=data;processFile(data,0,null,false);return;
                }
                case "info":case "images":
                    if(starting||VmService.busy||transfer!=null)throw new IOException("请先等待正在进行的操作结束");
                    new Engine(this,id);
                    processFile(data,0,null,true);return;
                case "clone":case "resize":case "convert":case "reclaim":case "firmware":
                case "start":case "iso":case "disk":case "create":case "export":
                    if(starting||VmService.busy||transfer!=null)throw new IOException("请先关闭运行中的虚拟机或等待文件操作完成");
                    Engine engine=new Engine(this,id);
                    if(action.equals("start")){start(data,engine,id);break;}
                    if(action.matches("create|clone|resize|convert|reclaim")){
                        transfer=data;processFile(data,0,null,false);return;
                    }
                    boolean save=action.equals("export");
                    Intent picker=new Intent(save?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                    if(action.equals("disk")||action.equals("iso"))picker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|
                        (action.equals("disk")?Intent.FLAG_GRANT_WRITE_URI_PERMISSION:0));
                    if(save){
                        String name=engine.media(data.optString("disk"),Engine.DISK).getName();
                        picker.putExtra(Intent.EXTRA_TITLE,"Sanaka-backup"+name.substring(name.lastIndexOf('.')));
                    }
                    startActivityForResult(picker,save?Media.EXPORT:action.equals("iso")?Media.ISO:action.equals("firmware")?Media.FIRMWARE:Media.DISK);
                    transfer=data;return;
                default:
                    if(data.optBoolean("remote")){
                        if(guest==null||!id.equals(remoteGuest)||!action.matches("shortcut|clearModifiers|keys|esc|keyboard|scale"))
                            throw new IOException("远程画面已断开");
                    }else if(!VmService.busy||!VmService.machineId.equals(id))throw new IOException("虚拟机已关闭");
                    switch(action){
                        case "snapshot":
                            VmSnapshots.Session session=VmService.snapshots;
                            files.execute(()->{
                                String result=VmService.snapshot(id,session,data.optString("operation"),data.optString("tag"));
                                runOnUiThread(()->reply(data,result,""));
                            });
                            return;
                        case "bootMenu":
                            VmSnapshots.Session biosSession=VmService.snapshots;
                            files.execute(()->{
                                boolean ok=VmService.bootMenu(id,biosSession,data.optString("key"));
                                runOnUiThread(()->reply(data,"",ok?"":"未确认进入指定菜单，请检查虚拟机画面和固件设置"));
                            });
                            return;
                        case "shutdown":case "force":case "reset":
                            boolean sent=action.equals("reset")?VmService.monitor("system_reset"):VmService.power(action.equals("force"));
                            if(!sent)throw new IOException("虚拟机暂时忙，请稍后重试");
                            break;
                        case "changeDisc":case "ejectDisc":case "optical":
                            if(transfer!=null)throw new IOException("请等待文件操作完成");
                            VmSnapshots.Session live=VmService.snapshots;
                            if(live==null)throw new IOException("虚拟机正在启动，请稍后重试");
                            data.put("mediaToken",live.mediaToken);
                            String opticalOp=action.equals("optical")?data.optString("op"):action.equals("changeDisc")?"mount":"eject";
                            if(!opticalOp.equals("mount")){
                                files.execute(()->{
                                    try{
                                        String rows=VmService.optical(id,live.mediaToken,opticalOp,data.optString("slot","cd0"),null,"");
                                        runOnUiThread(()->reply(data,rows,""));
                                    }catch(IOException e){runOnUiThread(()->reply(data,"",e.getMessage()));}
                                });return;
                            }
                            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),Media.ISO);
                            transfer=data;return;
                        case "tools":
                            String image;
                            switch(data.optString("os")){
                                case "windows":image="sanaka-tools.iso";break;
                                case "linux":image="sanaka-tools-linux.iso";break;
                                default:throw new IOException("请选择虚拟机内的操作系统");
                            }
                            VmSnapshots.Session toolsSession=VmService.snapshots;
                            files.execute(()->{
                                boolean mounted=false;
                                try {
                                    Engine guestEngine=new Engine(this,id);
                                    guestEngine.prepareTools(image);
                                    if(toolsSession!=null){
                                        VmService.changeDisc(id,toolsSession.mediaToken,new File(guestEngine.firmware,image),false);
                                        mounted=true;
                                    }
                                }catch(IOException e){android.util.Log.w("Sanaka","Cannot prepare guest tools",e);}
                                boolean ok=mounted;
                                runOnUiThread(()->reply(data,ok?"ok":"",ok?"":"挂载请求失败，请稍后重试"));
                            });
                            return;
                        case "shortcut":guest.shortcut(data.getInt("sym"));break;
                        case "clearModifiers":guest.clearModifiers();break;
                        case "keys":guest.press(0xffe3,0xffe9,0xffff);break;
                        case "esc":guest.press(0xff1b);break;
                        case "keyboard":if(imeVisible)guest.hideKeyboard();else guest.openKeyboard();break;
                        case "scale":guest.displayMode(data.getInt("mode"));break;
                        default:throw new IOException("不支持此操作");
                    }
            }
            reply(data,"ok","");
        }catch(Exception e){reply(data,"",e instanceof IOException?e.getMessage():"操作未完成，请重试");}
    }
    @Override protected void onActivityResult(int code,int status,Intent data){
        super.onActivityResult(code,status,data);
        if(code==AppUpdates.SAVE){appUpdates.save(status==RESULT_OK && data!=null ? data.getData() : null);return;}
        if(transfer==null)return;
        if(code==SharedDocuments.IMPORT){
            JSONObject request=transfer;
            if(status!=RESULT_OK||data==null){finishFile(request,"","",false);return;}
            files.execute(()->{
                String result=SharedDocuments.addFiles(this,data,value->event("shareProgress",value),request.optString("sub"));
                runOnUiThread(()->{
                    transfer=null;
                    event("shareProgress","");
                    reply(request,result,"");
                });
            });
            return;
        }
        if(status!=RESULT_OK||data==null||data.getData()==null){reply(transfer,"","");transfer=null;return;}
        processFile(transfer,code,data.getData(),false);
    }
    private static final java.util.concurrent.ExecutorService files=java.util.concurrent.Executors.newSingleThreadExecutor();
    private void processFile(JSONObject req,int kind,Uri uri,boolean quiet){
        boolean diskTask="workspace".equals(req.optString("action"));
        if(!quiet&&!diskTask)event("progress",kind==Media.EXPORT?"正在导出…":uri==null?"正在处理磁盘…":kind==Media.ISO||kind==Media.DISK?"正在检查原镜像…":"正在导入…");
        files.execute(()->{
            Engine engine=new Engine(this,req.optString("id","mobile"));
            Media media=new Media(this,engine,s->{if(!diskTask)event("progress",s);});
            try{
                if(diskTask)media.result=workspace.run(this,engine,media,req,uri,(stage,percent)->event("diskProgress",stage+" "+percent));
                else if(uri==null)media.manage(this,req);
                else if(kind==Media.EXPORT)media.export(uri,engine.media(req.optString("disk"),Engine.DISK));
                else media.transfer(kind,uri,"changeDisc".equals(req.optString("action"))||"optical".equals(req.optString("action")));
                if("changeDisc".equals(req.optString("action"))||"optical".equals(req.optString("action"))){
                    File disc=engine.media(media.result,Engine.ISO);
                    try{
                        String rows=VmService.optical(req.getString("id"),req.getString("mediaToken"),"mount",req.optString("slot","cd0"),disc,
                            engine.prefs.getString(disc.getName(),disc.getName()));
                        if("optical".equals(req.optString("action")))media.result=rows;
                    }finally{engine.documents.forget(disc);}
                }
                runOnUiThread(()->finishFile(req,media.result,"",quiet));
            }catch(Exception e){
                Log.w("SanakaUI","Media operation failed",e);
                String msg=e.getMessage();
                runOnUiThread(()->finishFile(req,"",msg!=null && msg.matches("^[一-鿿].{1,64}$")?msg:"无法处理镜像，请检查格式和剩余空间",quiet));
            }
        });
    }
    @Override protected void onStart(){super.onStart();CoreAllocation.visibilityChanged();}
    @Override protected void onStop(){super.onStop();CoreAllocation.visibilityChanged();}

    private void finishFile(JSONObject req,String value,String error,boolean quiet){
        if(!quiet){transfer=null;event("progress","");}
        reply(req,value,error);
    }

    private void place(JSONObject data)throws JSONException{
        String target=data.optBoolean("remote")?data.getString("id"):null;
        if(target==null&&!VmService.busy&&!starting)return;
        if(!java.util.Objects.equals(remoteGuest,target))detach();
        if(guest==null){
            remoteGuest=target;
            guest=new GuestView(this,this::event);
            root.addView(guest,0);
            if(target!=null)remote.screen(target,guest);
            else guest.connect(new File(getFilesDir(),"screen.sock"));
        }
        guest.setKeepScreenOn(data.optBoolean("keepAwake",true));
        boolean full=data.optBoolean("edgeToEdgeGuest");
        if(full!=edgeToEdgeGuest){edgeToEdgeGuest=full;root.requestApplyInsets();}
        guest.cursorStyle(data.optString("cursorStyle","arrow"));
        guest.placeMode(data.optInt("mode",1));
        guest.mouseMode(!"touch".equals(data.optString("inputMode")));
        double unit=shell.width()/data.getDouble("screen");
        FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams((int)Math.round(unit*data.getDouble("w")),(int)Math.round(unit*data.getDouble("h")));
        lp.leftMargin=(int)Math.round(unit*data.getDouble("x"));
        lp.topMargin=(int)Math.round(unit*data.getDouble("y"));
        guest.setLayoutParams(lp);
        JSONArray bounds=data.optJSONArray("overlay");
        if(bounds==null)overlay.setEmpty();
        else overlay.set((float)(unit*bounds.getDouble(0)),(float)(unit*bounds.getDouble(1)),
            (float)(unit*bounds.getDouble(2)),(float)(unit*bounds.getDouble(3)));
        menuOpen=data.optBoolean("menu");
        if(menuOpen)clearInput();
        guest.setVisibility(data.optBoolean("hidden")?View.INVISIBLE:View.VISIBLE);
        updateClipboard();
    }
    @Override public boolean dispatchTouchEvent(MotionEvent ev){
        if(guest!=null&&guest.isShown()){
            int[] xy=new int[2];guest.getLocationInWindow(xy);
            float x=ev.getX()-xy[0],y=ev.getY()-xy[1];
            if(ev.getActionMasked()==MotionEvent.ACTION_DOWN)guestGesture=!menuOpen&&!overlay.contains(x,y)
                &&x>=0&&x<guest.getWidth()&&y>=0&&y<guest.getHeight();
            if(guestGesture){
                MotionEvent copy=MotionEvent.obtain(ev);
                copy.offsetLocation(-xy[0],-xy[1]);
                try{return guest.dispatchTouchEvent(copy);}finally{copy.recycle();}
            }
        }
        return super.dispatchTouchEvent(ev);
    }
    void clearInput(){if(guest!=null){guest.clearModifiers();guest.cancelBootKey();guest.hideKeyboard();}}
    private void updateClipboard(){VmService.consoleVisible=remoteGuest==null&&guest!=null&&guest.isShown()&&hasWindowFocus();}
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);updateClipboard();
        if(focused)restoreFullscreen();
        else if(guest!=null)guest.cancelBootKey();
    }
    void detach(){
        menuOpen=guestGesture=false;
        remoteGuest=null;
        VmService.consoleVisible=false;
        if(guest==null)return;
        guest.hideKeyboard();guest.close();
        if(guest.getParent() instanceof ViewGroup)((ViewGroup)guest.getParent()).removeView(guest);
        guest=null;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
    @Override public boolean dispatchKeyEvent(KeyEvent ev){
        int code=ev.getKeyCode();
        boolean bootKey=code==KeyEvent.KEYCODE_F2 || code==KeyEvent.KEYCODE_F12;
        if(!menuOpen && guest!=null && (guest.isShown() || bootKey) && ev.getAction()!=KeyEvent.ACTION_MULTIPLE){
            int sym=ev.getUnicodeChar(0);
            if(code>=KeyEvent.KEYCODE_F1 && code<=KeyEvent.KEYCODE_F12) sym=0xffbe+code-KeyEvent.KEYCODE_F1;
            else switch(code){
                case KeyEvent.KEYCODE_ENTER:sym=0xff0d;break;
                case KeyEvent.KEYCODE_TAB:sym=0xff09;break;
                case KeyEvent.KEYCODE_ESCAPE:sym=0xff1b;break;
                case KeyEvent.KEYCODE_DEL:sym=0xff08;break;
                case KeyEvent.KEYCODE_CTRL_LEFT:case KeyEvent.KEYCODE_CTRL_RIGHT:sym=0xffe3;break;
                case KeyEvent.KEYCODE_ALT_LEFT:case KeyEvent.KEYCODE_ALT_RIGHT:sym=0xffe9;break;
                case KeyEvent.KEYCODE_SHIFT_LEFT:case KeyEvent.KEYCODE_SHIFT_RIGHT:sym=0xffe1;break;
                case KeyEvent.KEYCODE_DPAD_UP:sym=0xff52;break;
                case KeyEvent.KEYCODE_DPAD_DOWN:sym=0xff54;break;
                case KeyEvent.KEYCODE_DPAD_LEFT:sym=0xff51;break;
                case KeyEvent.KEYCODE_DPAD_RIGHT:sym=0xff53;break;
                default:if(sym<32 || sym>126)return super.dispatchKeyEvent(ev);
            }
            guest.key(sym,ev.getAction()==KeyEvent.ACTION_DOWN);return true;
        }
        return super.dispatchKeyEvent(ev);
    }
    @Override public void onBackPressed(){shell.back();}
    void closeWorkspace(){files.execute(workspace::close);}
    @Override public void onDestroy(){
        appUpdates.close();
        if(usb!=null)usb.close();
        closeWorkspace();
        if(gpuCheck!=null)gpuCheck.cancel();
        stopRemoteHost();shell.close();remote.destroy();unregisterReceiver(receiver);detach();super.onDestroy();
    }
}
