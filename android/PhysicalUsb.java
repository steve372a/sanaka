package com.sanakaprix.sanaka;

import android.app.PendingIntent;
import android.content.*;
import android.hardware.usb.*;
import android.os.*;
import org.json.*;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BiConsumer;

/** Only system-granted device descriptors cross the private monitor socket. */
final class PhysicalUsb extends BroadcastReceiver {
    private final Context context;
    private final UsbManager manager;
    private final Runnable change;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final String permission="com.sanakaprix.sanaka.USB."+UUID.randomUUID();
    private Runnable pending;
    private volatile boolean closed;

    PhysicalUsb(Context c,Runnable change){
        this.change=change;context=c;manager=c.getSystemService(UsbManager.class);
        IntentFilter filter=new IntentFilter(permission);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        if(Build.VERSION.SDK_INT>=33)c.registerReceiver(this,filter,Context.RECEIVER_NOT_EXPORTED);
        else c.registerReceiver(this,filter);
    }
    void close(){closed=true;context.unregisterReceiver(this);main.removeCallbacksAndMessages(null);pending=null;worker.shutdown();}
    @Override public void onReceive(Context c,Intent i){
        if(permission.equals(i.getAction())){if(pending!=null)pending.run();return;}
        if(UsbManager.ACTION_USB_DEVICE_DETACHED.equals(i.getAction())){
            VmSnapshots.Session s=VmService.snapshots;
            if(s!=null&&!s.physical.isEmpty())worker.execute(()->{
                for(int n=0;n<12 && s==VmService.snapshots;n++)try{prune(s,VmService.machineId,devices());break;}
                catch(Exception ignored){SystemClock.sleep(250);}
            });
        }
        main.postDelayed(change,180);
    }
    private Map<String,UsbDevice> devices()throws IOException{
        if(manager==null||!context.getPackageManager().hasSystemFeature("android.hardware.usb.host"))throw new IOException("此设备不支持 USB 主机模式");
        Map<String,UsbDevice> result=new LinkedHashMap<>();
        for(UsbDevice d:manager.getDeviceList().values()){
            boolean blocked=d.getDeviceClass()==9;
            for(int i=0;i<d.getInterfaceCount();i++){
                UsbInterface f=d.getInterface(i);
                int type=f.getInterfaceClass();
                if(type==9 || (type==3 && f.getInterfaceSubclass()==1) || (type==255&&f.getInterfaceSubclass()==66&&f.getInterfaceProtocol()==1))blocked=true;
            }
            if(!blocked)result.put(d.getDeviceId()+"-"+d.getVendorId()+"-"+d.getProductId(),d);
        }
        return result;
    }
    private String identity(UsbDevice d){
        try{
            String serial=manager.hasPermission(d)?d.getSerialNumber():null;
            if(serial!=null && !serial.isEmpty() && !serial.matches("0+")){
                String value=d.getVendorId()+"/"+d.getProductId()+"/"+serial;
                return UUID.nameUUIDFromBytes(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
            }
        }catch(SecurityException ignored){}
        return "";
    }
    private void prune(VmSnapshots.Session session,String id,Map<String,UsbDevice> seen)throws Exception{
        for(String k:session.physical.keySet())if(!seen.containsKey(k)){
            VmSnapshots.Session live=VmService.beginUSB(id);
            try{
                if(live!=session)return;
                try(VmSnapshots client=new VmSnapshots(live)){client.disconnectUsb(k);}
            }finally{VmService.endUSB();}
        }
    }
    void request(JSONObject q,BiConsumer<String,String> reply){
        String id=q.optString("id"),op=q.optString("op"),key=q.optString("key");
        VmSnapshots.Session session=VmService.snapshots;
        if(session==null||!id.equals(VmService.machineId)){reply.accept("","虚拟机未启动");return;}
        if(op.equals("list")){run(session,id,op,key,reply);return;}
        if(!op.equals("host")&&!op.equals("guest")){reply.accept("","未知的 USB 操作");return;}
        try{
            UsbDevice dev=devices().get(key);
            if(op.equals("guest")&&dev!=null&&!manager.hasPermission(dev)){
                if(pending!=null){reply.accept("","请先完成上一次 USB 授权");return;}
                pending=()->{
                    main.removeCallbacks(pending);pending=null;
                    if(!manager.hasPermission(dev)){reply.accept("","未获得 Android USB 访问权限");return;}
                    run(session,id,op,key,reply);
                };
                main.postDelayed(pending,60000);
                manager.requestPermission(dev,PendingIntent.getBroadcast(context,dev.getDeviceId(),new Intent(permission).setPackage(context.getPackageName()),PendingIntent.FLAG_ONE_SHOT|PendingIntent.FLAG_IMMUTABLE));
            }else run(session,id,op,key,reply);
        }catch(Exception e){if(pending!=null){main.removeCallbacks(pending);pending=null;}reply.accept("","无法请求 USB 授权，请检查 OTG 设置");}
    }
    private void run(VmSnapshots.Session session,String id,String op,String key,BiConsumer<String,String> reply){
        worker.execute(()->{
            try{
                if(closed||session!=VmService.snapshots)throw new IOException("虚拟机已关闭");
                Map<String,UsbDevice> seen=devices();
                if(op.equals("list")){
                    prune(session,id,seen);
                    JSONArray list=new JSONArray();
                    for(Map.Entry<String,UsbDevice> item:seen.entrySet()){
                        UsbDevice d=item.getValue();String k=item.getKey();
                        String name=d.getProductName(),maker=d.getManufacturerName();
                        if(name==null||name.trim().isEmpty())name="USB 设备";
                        if(maker!=null&&!maker.trim().isEmpty()&&!name.toLowerCase(Locale.ROOT).contains(maker.trim().toLowerCase(Locale.ROOT)))name=maker.trim()+" "+name.trim();
                        list.put(new JSONObject().put("key",k).put("name",name.trim())
                            .put("vid",d.getVendorId()).put("pid",d.getProductId()).put("remember",identity(d)).put("attached",session.physical.containsKey(k)));
                    }
                    reply.accept(list.toString(),"");return;
                }
                UsbDevice d=seen.get(key);
                if(d==null)throw new IOException("USB 设备已拔出");
                VmSnapshots.Session live=VmService.beginUSB(id);
                try{
                    if(live!=session)throw new IOException("虚拟机已重新启动");
                    try(VmSnapshots client=new VmSnapshots(live)){
                        if(op.equals("host"))client.disconnectUsb(key);
                        else if(op.equals("guest")&&!live.physical.containsKey(key)){
                            if(!manager.hasPermission(d))throw new IOException("USB 授权已失效");
                            UsbDeviceConnection connection=manager.openDevice(d);
                            if(connection==null)throw new IOException("设备被占用，请先在手机上安全弹出存储卷");
                            try{
                                boolean high=false;
                                for(int i=0;i<d.getInterfaceCount();i++){
                                    UsbInterface f=d.getInterface(i);
                                    for(int j=0;j<f.getEndpointCount();j++)if(f.getEndpoint(j).getMaxPacketSize()>=512)high=true;
                                }
                                client.connectUsb(connection.getFileDescriptor(),key,high);
                            }finally{connection.close();}
                        }
                    }
                }finally{VmService.endUSB();}
                reply.accept(new JSONObject().put("remember",identity(d)).toString(),"");
            }catch(Exception e){
                android.util.Log.w("Sanaka","USB request failed",e);
                String text=e.getMessage();
                reply.accept("",text!=null&&e instanceof IOException&&!text.startsWith("QMP")?text:"USB 操作失败，请检查授权、设备占用和虚拟机的 USB 控制器");
            }
        });
    }
}
