package com.sanakaprix.sanaka;

import android.content.Context;
import android.os.SystemClock;
import java.io.*;
import java.util.UUID;
import org.json.JSONObject;

final class SharedDirectory {
    private static Process child;
    private static JSONObject info;
    private static volatile String liveState;
    private static volatile Process watcher;
    private static volatile String recovery;
    private static volatile boolean unmounted;
    private static boolean detaching;
    private static File image;
    private static final String INTERRUPTED="实时共享已中断，请检查虚拟机 %TEMP% 下的 Sanaka- 目录";
    static volatile boolean mounted;
    static synchronized String close(){
        boolean idle=image==null&&info!=null&&"idle".equals(liveState);
        try{finish();return null;}
        catch(Exception e){if(idle)return null;android.util.Log.e("Sanaka","Share sync failed",e);return image==null?INTERRUPTED:"U 盘同步失败，已保留镜像 "+image.getName();}
    }
    private static void finish()throws Exception{
        Process p=child;boolean sync=info!=null;
        child=null;info=null;mounted=false;detaching=false;watcher=null;
        if(p==null)return;
        try(OutputStream stream=p.getOutputStream()){stream.write((sync?"sync\n":"cancel\n").getBytes("UTF-8"));}
        catch(IOException e){if(image!=null)throw e;}
        if(image==null&&!p.waitFor(14,java.util.concurrent.TimeUnit.SECONDS))throw new IOException(INTERRUPTED);
        if(p.waitFor()!=0&&sync)throw new IOException(image==null?INTERRUPTED:"U 盘同步失败，已保留镜像 "+image.getName());
    }
    private static void detachLive(String helper,VmSnapshots.Session session)throws Exception{
        boolean retry="offline".equals(liveState);
        liveState="detaching";
        try{
            try(OutputStream stream=child.getOutputStream()){stream.write("sync\n".getBytes("UTF-8"));}
            catch(IOException ignored){}
            if(!child.waitFor(14,java.util.concurrent.TimeUnit.SECONDS))throw new IOException("断开超时，请检查增强功能后重试。"+recovery);
            int code=child.exitValue();
            if(unmounted&&code!=0)code=3;
            if(retry&&code!=0&&code!=3&&session.live!=null){
                Process probe=new ProcessBuilder(helper,"--detach",session.live.getPath(),info.getString("drive")).start();
                if(probe.waitFor()==0)code=3;
            }
            if(code!=0&&code!=3)throw new IOException("未能确认 "+info.getString("drive")+" 已卸载。请检查增强功能后重试断开。");
            watcher=null;child=null;info=null;mounted=false;
            if(code==3)throw new IOException("部分改动可能未写回。请在虚拟机中检查 "+recovery+"，备份需要的文件。");
        }finally{liveState="offline";}
    }
    private static String unavailable(VmSnapshots.Session session){
        session.diskAllowedAt=SystemClock.elapsedRealtime()+3000;
        return "{\"drive\":\"unavailable\"}";
    }
    private static String probe(String helper,VmSnapshots.Session session)throws Exception{
        session.diskAllowedAt=0;
        boolean update=false;
        if(session.live!=null)try{
            Process p=new ProcessBuilder(helper,"--probe",session.live.getPath()).start();
            try(BufferedReader r=new BufferedReader(new InputStreamReader(p.getInputStream(),"UTF-8"))){
                String reply=r.readLine();update="UPDATE".equals(reply);
                if("READY".equals(reply)&&p.waitFor()==0)return "{\"drive\":\"ready\"}";
            }finally{p.destroy();}
        }catch(IOException ignored){}
        if(update)throw new IOException("请在虚拟机中运行新版 Sanaka 增强功能光盘的 setup.exe，更新后再开启共享。");
        return unavailable(session);
    }
    private static void follow(Process current,BufferedReader input,Runnable notifyUnmounted){
        try(BufferedReader reader=input){
            String line;
            while((line=reader.readLine())!=null){
                if(watcher!=current)continue;
                if(line.matches("RECOVERY \\{[a-fA-F0-9-]{36}\\}"))recovery="%TEMP%\\Sanaka-"+line.substring(9);
                else if("UNMOUNTED".equals(line)){unmounted=true;liveState="saving";notifyUnmounted.run();}
                else if(!unmounted&&!"detaching".equals(liveState))liveState="IDLE".equals(line)?"idle":"busy";
            }
        }catch(Exception ignored){}
        if(watcher==current)liveState="offline";
    }
    static synchronized String request(Context c,JSONObject q,Runnable notifyUnmounted)throws Exception{
        String id=q.getString("id"),action=q.getString("action");
        String sub=q.optString("sub");
        if(!id.equals(VmService.machineId)||VmService.vm==null)throw new IOException("虚拟机未运行");
        if(action.equals("shareStatus")){
            if(info!=null&&image==null)info.put("state",liveState).put("recovery",recovery);
            return info==null?"null":info.toString();
        }
        VmSnapshots.Session session=VmService.beginUSB(id);
        try{
            String helper=new File(c.getApplicationInfo().nativeLibraryDir,"libsanaka-folder.so").getPath();
            if(child==null&&(action.equals("shareProbe")||action.equals("shareStart")))return probe(helper,session);
            if(action.equals("shareLive")&&child==null){
                session.diskAllowedAt=0;
                if(session.live==null)return unavailable(session);
                File dir=SharedDocuments.selected(c,sub);boolean ro=q.optBoolean("readonly");
                image=null;
                Process p=child=new ProcessBuilder(helper,"--live",session.live.getPath(),dir.getPath(),ro?"ro":"rw").start();
                BufferedReader input=new BufferedReader(new InputStreamReader(p.getInputStream(),"UTF-8"));
                String line=input.readLine();
                if(line==null||!line.matches("READY [D-Z]:")){input.close();p.destroy();child=null;return unavailable(session);}
                mounted=true;info=new JSONObject().put("sub",sub).put("name",SharedDocuments.location(sub)).put("readonly",ro).put("drive",line.substring(6)).put("state","busy");
                recovery="%TEMP% 下的 Sanaka- 目录";unmounted=false;watcher=p;liveState="busy";
                new Thread(()->follow(p,input,notifyUnmounted),"Sanaka-Live").start();
                return info.toString();
            }
            if(action.equals("shareStop")&&child!=null&&image==null){detachLive(helper,session);return "null";}
            try(VmSnapshots client=new VmSnapshots(session)){
            if(action.equals("shareStop")&&child!=null){
                if(!detaching){client.execute("device_del",new JSONObject().put("id","sanakausb"));detaching=true;}
                for(int i=0;;i++)try{
                    client.execute("blockdev-del",new JSONObject().put("node-name","sanakashare"));break;
                }catch(IOException e){if(i>=40)throw e;Thread.sleep(50);}
                finish();
            }
            if(action.equals("shareDisk")&&child==null){
                if(session.diskAllowedAt==0||SystemClock.elapsedRealtime()<session.diskAllowedAt)throw new IOException("请先确认虚拟磁盘共享提示");
                session.diskAllowedAt=0;
                Engine engine=new Engine(c,id);File dir=SharedDocuments.selected(c,sub);
                image=new File(c.getFilesDir(),"usb-"+UUID.randomUUID()+".img");boolean ro=q.optBoolean("readonly");
                child=new ProcessBuilder(new File(engine.lib,"libsanaka-folder.so").getPath(),"--usb",dir.getPath(),image.getPath(),ro?"ro":"rw").start();
                try{
                    String result=new BufferedReader(new InputStreamReader(child.getInputStream(),"UTF-8")).readLine();
                    if(!"READY".equals(result))throw new IOException("无法创建 U 盘，请检查空间、文件名和单文件大小");
                    client.execute("blockdev-add",new JSONObject().put("driver","raw").put("node-name","sanakashare").put("read-only",ro)
                        .put("file",new JSONObject().put("driver","file").put("filename",image.getPath())));
                    try{client.execute("device_add",new JSONObject().put("driver","usb-storage").put("id","sanakausb").put("drive","sanakashare").put("removable",true));}
                    catch(Exception e){client.execute("blockdev-del",new JSONObject().put("node-name","sanakashare"));throw e;}
                    mounted=true;info=new JSONObject().put("drive","usb").put("readonly",ro).put("sub",sub).put("name",SharedDocuments.location(sub));
                }catch(Exception e){try{finish();}catch(Exception ignored){}throw e;}
            }
            return info==null?"null":info.toString();
            }
        }finally{VmService.endUSB();}
    }
}
