package com.sanakaprix.sanaka;

import android.content.Context;
import java.io.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Run the renderer probe in a child so driver faults cannot take down the UI. */
final class GpuCheck {
    interface Progress { void stage(String value); }
    private final Engine engine;
    private volatile boolean cancelled;
    private volatile Process child;

    GpuCheck(Context context) { engine=new Engine(context,"machine-gpu-check"); }
    void cancel(){
        cancelled=true;
        Process p=child;
        if(p!=null && p.isAlive())p.destroyForcibly();
    }
    private int execute(String binary,List<String> args,File output,boolean monitor)throws Exception {
        if(cancelled)throw new InterruptedException();
        Process p=engine.start(binary,args,output);
        child=p;
        try {
            if(cancelled)throw new InterruptedException();
            if(monitor){
                p.getOutputStream().write("info pci\nquit\n".getBytes("US-ASCII"));
                p.getOutputStream().flush();
            }
            if(!p.waitFor(15,TimeUnit.SECONDS))throw new IOException("timeout");
            return p.exitValue();
        }finally{
            if(p.isAlive())p.destroyForcibly();
            child=null;
        }
    }
    String run(Progress progress)throws Exception {
        JSONObject checks=new JSONObject();
        if(!engine.hasVmvga() || !new File(engine.lib,"libsanaka-gpu-check.so").canExecute())
            throw new IOException("missing components");
        progress.stage("renderer");
        engine.prepareLinks();
        File result=new File(engine.home,"probe.log");
        int code=execute("sanaka-gpu-check",Collections.emptyList(),result,false);
        try(BufferedReader in=new BufferedReader(new FileReader(result))){
            String line;
            while((line=in.readLine())!=null){
                if(line.matches("SANAKA [a-z]+ [01]")){
                    String[] parts=line.split(" ");
                    checks.put(parts[1],parts[2].equals("1"));
                }
            }
        }
        if(!checks.has("vulkan"))throw new IOException("probe unavailable");
        if(code!=0)checks.put("dxt",false);
        progress.stage("adapter");
        if(checks.optBoolean("device")){
            // Start paused without disks, networking or a viewer. Never open the user's VM.
            List<String> args=Arrays.asList("-L",engine.firmware.toString(),"-S","-nodefaults","-display","none",
                "-monitor","stdio","-machine","pc-q35-9.2,vmport=on","-cpu","max","-accel","tcg",
                "-m","128","-nic","none","-vga","none","-device",Engine.VMVGA);
            engine.prepare("x86_64",args);
            checks.put("adapter",execute(Engine.X86_64,args,engine.log,true)==0 &&
                       Engine.tail(engine.log).toLowerCase(Locale.ROOT).contains("15ad:0405"));
        }
        return checks.toString();
    }
}
