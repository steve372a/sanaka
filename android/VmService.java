package com.sanakaprix.sanaka;

import android.app.*;
import android.content.*;
import android.os.*;
import java.lang.Process;
import android.util.Log;
import java.io.*;
import java.util.concurrent.*;

public final class VmService extends Service {
    static final String UPDATE = "com.sanakaprix.sanaka.UPDATE";
    static volatile boolean busy;
    static volatile boolean consoleVisible;
    static volatile String machineId="";
    static volatile String message = "";
    static volatile Process vm;
    static volatile VmSnapshots.Session snapshots;
    static volatile RemotePcm remoteAudio;
    private static boolean snapshotBusy;
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private PowerManager.WakeLock cpuLock;
    private volatile boolean destroyed;

    // Main thread only. A VM can outlive any Activity and has no fixed time limit.
    private void releaseCpu() {
        if(cpuLock!=null && cpuLock.isHeld())cpuLock.release();
        cpuLock=null;
    }

    void update(String text) {
        message = text;
        sendBroadcast(new Intent(UPDATE).setPackage(getPackageName()));
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent intent,int flags,int id) {
        if (busy || intent==null) return START_NOT_STICKY;
        machineId=intent.getStringExtra("machineId");
        busy=true;
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("vm","虚拟机运行状态",NotificationManager.IMPORTANCE_LOW));
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        startForeground(1,new Notification.Builder(this,"vm").setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Sanaka").setContentText("虚拟机正在运行 · 点按返回").setContentIntent(open).setOngoing(true).build());
        update("正在启动 QEMU…");
        try {
            cpuLock=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Sanaka:VirtualMachine");
            cpuLock.acquire();
        } catch(SecurityException ex) { Log.w("Sanaka","CPU wake lock unavailable",ex); }
        worker.execute(()->{
            String result="虚拟机运行异常";
            try { result=runMachine(intent); }
            finally {
                String status=result;
                new Handler(Looper.getMainLooper()).post(()->{
                    releaseCpu();
                    busy=false;
                    update(status);
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    stopSelf();
                });
            }
        });
        return START_NOT_STICKY;
    }

    private String runMachine(Intent intent) {
        Engine engine=null;
        GuestClipboard clipboard=null;
        Process listener=null;
        String result="虚拟机已关闭";
        try {
            engine=new Engine(this,machineId);
            clipboard=new GuestClipboard(this,intent.getStringExtra("clipboard"));
            listener=VncListener.start(engine,machineId,intent.getStringExtra("vnc"));
            boolean auto=intent.getBooleanExtra("autoRenderer",false);
            if(auto)update("正在检测 3D 渲染器…");
            Process child=engine.launch(intent.getStringExtra("arch"),intent.getStringArrayListExtra("args"),intent.getBooleanExtra("openGL",false),auto);
            if(auto)update("正在启动 QEMU…");
            synchronized(VmService.class){ remoteAudio=engine.remoteAudio(); snapshots=engine.snapshots; vm=child; }
            if(destroyed)child.destroy();
            engine.cores.start(child);
            String biosId=machineId;
            VmSnapshots.watchBios(engine.snapshots,child,value->{
                if(getSharedPreferences("workspace",0).edit().putString("bios-pending-"+biosId,String.valueOf(value)).commit())
                    sendBroadcast(new Intent(UPDATE).setPackage(getPackageName()).putExtra("bios",biosId));
            },()->sendBroadcast(new Intent(UPDATE).setPackage(getPackageName()).putExtra("bootFailure",biosId)));
            clipboard.start();
            update("正在连接显示器…");
            int code=child.waitFor();
            if(code!=0 && code!=143) throw new IOException("QEMU ("+code+")\n"+Engine.tail(engine.log));
        } catch(Exception ex) {
            Log.e("Sanaka","启动失败",ex);
            result=String.valueOf(ex.getMessage()).matches(".*(VNC|3D 渲染器).*") ? ex.getMessage() : Engine.usesVmvga(intent.getStringArrayListExtra("args"))
                ? "3D 虚拟机运行失败，请检查磁盘和显卡设置，或切换到标准 VGA 后重试"
                : "启动失败 · "+ex.getMessage();
        } finally {
            // Startup can fail after QEMU has launched, before waitFor completes.
            Process child=vm;
            if(child!=null && child.isAlive())child.destroy();
            if(listener!=null)listener.destroy();
            if(engine!=null){
                if(engine.cores!=null)engine.cores.stop();
                engine.closeAudio();
            }
            if(clipboard!=null)clipboard.close();
            synchronized(VmService.class){
                if(snapshots!=null && snapshots.request!=null)snapshots.request.finish("");
                vm=null; snapshots=null; remoteAudio=null;
            }
            String usbFailure=SharedDirectory.close();
            if(usbFailure!=null)result=usbFailure;
        }
        return result;
    }

    static synchronized VmSnapshots.Session beginUSB(String id)throws IOException{
        if(vm==null||snapshots==null||!id.equals(machineId)||snapshotBusy||snapshots.request!=null)throw new IOException("请等待磁盘操作完成");
        snapshotBusy=true;return snapshots;
    }
    static synchronized void endUSB(){snapshotBusy=false;}
    static String snapshot(String id,VmSnapshots.Session expected,String op,String tag) {
        synchronized(VmService.class){
            if(expected==null || snapshots!=expected || !id.equals(machineId) || vm==null)return VmSnapshots.error("offline");
            if(snapshotBusy || SharedDirectory.mounted || !expected.physical.isEmpty() || !expected.extraDiscNames.isEmpty() || expected.request!=null)return VmSnapshots.error("busy");
            snapshotBusy=true;
        }
        try(VmSnapshots client=new VmSnapshots(expected)) {
            if(snapshots!=expected)return VmSnapshots.error("offline");
            return client.run(op,tag);
        }catch(Exception e){
            Log.w("Sanaka","Snapshot failed",e);
            return VmSnapshots.error("failed");
        }finally{
            synchronized(VmService.class){snapshotBusy=false;}
        }
    }

    static void changeDisc(String id,String token,File disc,boolean temporary)throws IOException {
        optical(id,token,disc==null?"eject":"mount","cd0",disc,disc==null?"":disc.getName());
    }
    static String optical(String id,String token,String op,String slot,File file,String label)throws IOException {
        VmSnapshots.Session session=beginUSB(id);
        try{
            if(!session.mediaToken.equals(token))throw new IOException("虚拟机已重新启动");
            try(VmSnapshots client=new VmSnapshots(session)){
                return client.optical(op,slot,file,label);
            }catch(Exception e){
                Log.w("Sanaka","Optical drive operation failed",e);
                throw new IOException(op.equals("add")?"无法添加光驱，请检查可用的 USB 接口":"光驱操作失败，请刷新后重试",e);
            }
        }finally{endUSB();}
    }

    static boolean bootMenu(String id,VmSnapshots.Session session,String key) {
        if(!key.equals("f2") && !key.equals("f12"))return false;
        VmSnapshots.BootRequest request=new VmSnapshots.BootRequest(key);
        synchronized(VmService.class) {
            if(session==null || !session.canReset || snapshots!=session || !machineId.equals(id) ||
               session.request!=null || snapshotBusy || vm==null)return false;
            session.request=request;
            if(!monitor("system_reset")){session.request=null;return false;}
        }
        try {return request.done.await(20,TimeUnit.SECONDS) && request.confirmed;}
        catch(InterruptedException e){Thread.currentThread().interrupt();return false;}
        finally {session.request=null;}
    }

    static boolean power(boolean force) {
        return monitor(force?"quit":"system_powerdown");
    }

    static synchronized boolean monitor(String command) {
        if(snapshotBusy)return false;
        Process p=vm;
        if (p==null) return false;
        try {
            OutputStream out=p.getOutputStream();
            out.write((command+"\n").getBytes("US-ASCII"));
            out.flush();
        } catch(IOException ex) { Log.w("Sanaka","Monitor closed",ex); return false; }
        if(command.equals("quit")) new Handler(Looper.getMainLooper()).postDelayed(()->{ if(p.isAlive()) p.destroy(); },2500);
        return true;
    }

    @Override public void onDestroy() {
        destroyed=true;
        releaseCpu();
        if(vm!=null) power(true);
        super.onDestroy();
    }
}
