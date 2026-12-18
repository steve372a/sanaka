package com.sanakaprix.sanaka;

import java.io.*;
import java.util.Arrays;
import android.os.SystemClock;
import org.json.*;

/** Owned by MainActivity's serial file executor. Detach both targets after every request. */
final class DiskSession implements Closeable {
    interface Progress { void update(String stage,int percent); }
    private final Process child;
    private final BufferedReader input;
    private final OutputStream output;
    private final File home;
    private String partial="";
    private boolean booted;
    final android.net.Uri document;
    DiskSession(Engine engine,android.net.Uri uri)throws Exception {
        home=engine.home;
        document=uri;
        child=engine.start("qemu-system-aarch64",Arrays.asList("-machine","virt","-nodefaults","-display","none","-nic","none",
            "-cpu","max","-m","256","-no-reboot","-kernel","bios/linux","-initrd","bios/initrd","-append","quiet panic=1 console=ttyAMA0,115200",
            "-device","virtio-scsi-pci,id=hba","-chardev","ringbuf,id=events,size=65536","-serial","chardev:events","-qmp","stdio"),null,uri);
        input=new BufferedReader(new InputStreamReader(child.getInputStream(),"UTF-8"));
        output=child.getOutputStream();
    }
    boolean usable(Engine engine){return child.isAlive()&&home.equals(engine.home);}
    private Object qmp(String name,JSONObject args)throws Exception {
        JSONObject command=new JSONObject().put("execute",name).put("arguments",args);
        output.write((command.toString()+"\n").getBytes("UTF-8"));output.flush();
        long deadline=SystemClock.elapsedRealtime()+15000;
        while(child.isAlive() && SystemClock.elapsedRealtime()<deadline){
            if(!input.ready()){Thread.sleep(5);continue;}
            String line=input.readLine();if(line==null)break;
            JSONObject reply=new JSONObject(line);
            if(reply.has("error"))throw new IOException("磁盘连接失败，请检查镜像状态");
            if(reply.has("return"))return reply.get("return");
        }
        throw new IOException("磁盘维护服务未响应，请重试");
    }
    private void await(String target,Progress report)throws Exception {
        long until=SystemClock.elapsedRealtime()+(target.equals("done")?1800000:60000);
        JSONObject args=new JSONObject().put("device","events").put("size",65536);
        while(SystemClock.elapsedRealtime()<until){
            String[] lines=(partial+qmp("ringbuf-read",args)).split("\n",-1);
            partial=lines[lines.length-1];
            for(int i=0;i<lines.length-1;i++){
                String line=lines[i].trim();if(!line.matches("SN [a-z]+ [0-9]{1,3}"))continue;
                String[] parts=line.split(" ");
                if(parts[1].equals("failed"))throw new IOException("磁盘数据交换失败");
                if(!parts[1].equals("ready"))report.update(parts[1],Integer.parseInt(parts[2]));
                if(parts[1].equals(target))return;
            }
            Thread.sleep(60);
        }
        throw new IOException("磁盘操作超时");
    }
    void transaction(File disk,String format,boolean readonly,File exchange,Progress report)throws Exception {
        if(!booted){
            report.update("boot",16);qmp("qmp_capabilities",null);await("ready",report);booted=true;
        }
        report.update("attach",25);
        for(int i=0;i<2;i++){
            JSONObject file=new JSONObject().put("driver","file").put("filename",i==0&&document!=null?"/dev/fdset/64":(i==0?disk:exchange).getAbsolutePath());
            qmp("blockdev-add",new JSONObject().put("node-name","vol"+i).put("driver",i==0?format:"raw").put("file",file).put("read-only",i==0&&readonly));
            qmp("device_add",new JSONObject().put("driver","scsi-hd").put("bus","hba.0").put("scsi-id",i).put("lun",0).put("drive","vol"+i).put("id","unit"+i));
        }
        await("done",report);
        for(int i=1;i>=0;i--)qmp("device_del",new JSONObject().put("id","unit"+i));
        await("ready",report);
        for(int i=1;i>=0;i--)qmp("blockdev-del",new JSONObject().put("node-name","vol"+i));
        report.update("verify",95);
    }
    @Override public void close(){child.destroyForcibly();}
}
