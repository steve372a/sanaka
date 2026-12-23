package com.sanakaprix.sanaka;

import android.app.ActivityManager;
import android.content.Context;
import android.os.SystemClock;
import android.system.Os;
import android.system.OsConstants;
import java.io.*;
import org.json.JSONObject;

/** Cumulative CPU counters so local and remote views never share a sampling interval. */
final class DeviceStats {
    private static String line(String path)throws IOException{
        try(BufferedReader in=new BufferedReader(new FileReader(path))){return in.readLine();}
    }
    private static long[] systemTicks()throws Exception{
        String[] fields=line("/proc/stat").trim().split("\\s+");
        if(!fields[0].equals("cpu")||fields.length<9)throw new IOException();
        long all=0;
        for(int i=1;i<=8;i++)all+=Long.parseLong(fields[i]);
        return new long[]{all-Long.parseLong(fields[4])-Long.parseLong(fields[5]),all};
    }
    // Some devices expose per-core idle residency but restrict /proc/stat.
    private static long[] idleTime()throws Exception{
        long idle=0;
        int cores=0;
        for(File cpu:new File("/sys/devices/system/cpu").listFiles()){
            if(!cpu.getName().matches("cpu[0-9]+"))continue;
            File[] states=new File(cpu,"cpuidle").listFiles();
            if(states==null||states.length==0)throw new IOException();
            int count=0;
            for(File state:states)if(state.getName().matches("state[0-9]+")){
                idle+=Long.parseLong(line(new File(state,"time").getPath()).trim());count++;
            }
            if(count==0)throw new IOException();
            cores++;
        }
        if(cores==0)throw new IOException();
        long all=SystemClock.uptimeMillis()*1000L*cores;
        return new long[]{all-idle,all};
    }
    // Restricted phones can still account for Sanaka and its own VM subprocess.
    private static volatile int guestPid;
    static void connected(android.net.LocalSocket display){
        try{
            android.net.Credentials peer=display.getPeerCredentials();
            if(peer.getUid()==android.os.Process.myUid())guestPid=peer.getPid();
        }catch(Exception ignored){} // Measurement must never interrupt the console.
    }
    private static long guestTime(java.lang.Process vm)throws Exception{
        int pid=guestPid;
        if(pid<=0||vm==null||!vm.isAlive())return -1;
        String stat=line("/proc/"+pid+"/stat");
        String[] fields=stat.substring(stat.lastIndexOf(')')+2).split(" ");
        if(Integer.parseInt(fields[1])!=android.os.Process.myPid())return -1;
        long ticks=Long.parseLong(fields[11])+Long.parseLong(fields[12]);
        return ticks*1000/Os.sysconf(OsConstants._SC_CLK_TCK);
    }
    static synchronized JSONObject sample(Context context)throws Exception{
        ActivityManager.MemoryInfo info=new ActivityManager.MemoryInfo();
        context.getSystemService(ActivityManager.class).getMemoryInfo(info);
        JSONObject out=new JSONObject();
        if(info.totalMem>0)out.put("memory",100.0*(1.0-info.availMem/(double)info.totalMem));
        long[] ticks;
        String scope="device";
        try{ticks=systemTicks();}
        catch(Exception denied){
            try{ticks=idleTime();scope="idle";}
            catch(Exception restricted){
                long guest=-1;
                try{guest=guestTime(VmService.vm);}catch(Exception ignored){}
                scope=guest>=0?"sanaka":"app";
                ticks=new long[]{android.os.Process.getElapsedCpuTime()+Math.max(0,guest),
                    SystemClock.uptimeMillis()*Math.max(1,Runtime.getRuntime().availableProcessors())};
            }
        }
        return out.put("busy",ticks[0]).put("total",ticks[1]).put("scope",scope);
    }
}
