package com.sanakaprix.sanaka;

import android.content.*;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Build;
import android.os.PowerManager;
import android.text.TextUtils;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

/** Only this worker talks to the running VM. No disk, audio or UI thread waits for it. */
final class CoreAllocation {
    static final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    private static CoreAllocation active;
    private final Context context;
    private final String id, endpoint="sanaka.cpu."+UUID.randomUUID();
    private final SharedPreferences prefs;
    private CoreTopology topology;
    private SortedSet<Integer> actual=new TreeSet<>();
    private ScheduledFuture<?> watch;
    private java.lang.Process child;

    CoreAllocation(Context c,String machine){
        context=c.getApplicationContext();id=machine;
        prefs=context.getSharedPreferences("cpu-policy",0);
        topology=new CoreTopology(CoreTopology.available());
    }
    private boolean limited(){
        try{
            PowerManager power=context.getSystemService(PowerManager.class);
            return power.isPowerSaveMode() || (Build.VERSION.SDK_INT>=29 &&
                power.getCurrentThermalStatus()>=PowerManager.THERMAL_STATUS_MODERATE);
        }catch(RuntimeException ignored){return false;}
    }
    private String preset(){return prefs.getString("mode","high");}
    private String selection(){return id.isEmpty()?"":prefs.getString("vm."+id,"");}
    private SortedSet<Integer> target(String mode,String manual,boolean limited){
        if(manual.isEmpty())return topology.preset(limited?"eco":mode);
        SortedSet<Integer> ids=CoreTopology.parse(manual);
        ids.retainAll(topology.allowed);
        return ids.isEmpty()?topology.allowed:ids;
    }
    void configure(Map<String,String> env){
        env.put("SANAKA_CORE_SOCKET",endpoint);
        env.put("SANAKA_CORE_LIST",TextUtils.join(",",target(preset(),selection(),limited())));
    }
    void start(java.lang.Process vm){
        worker.execute(()->{
            child=vm;active=this;
            watch=worker.scheduleWithFixedDelay(this::verify,400,5000,TimeUnit.MILLISECONDS);
        });
    }
    static void visibilityChanged(){
        worker.schedule(()->{if(active!=null)active.verify();},350,TimeUnit.MILLISECONDS);
    }
    private void verify(){
        if(!child.isAlive())return;
        // Android can reset thread affinity even when the saved CPU list is unchanged.
        try{refresh();apply(target(preset(),selection(),limited()));}
        catch(Exception ignored){actual.clear();}
    }
    void stop(){
        worker.execute(()->{
            if(watch!=null)watch.cancel(false);
            if(active==this)active=null;
        });
    }
    private void refresh(){
        SortedSet<Integer> ids=CoreTopology.available();
        if(!ids.equals(topology.allowed))topology=new CoreTopology(ids);
    }
    private boolean apply(Set<Integer> ids){
        String list=TextUtils.join(",",ids);
        actual.clear();
        if(list.isEmpty() || !child.isAlive())return false;
        try(LocalSocket socket=new LocalSocket()){
            socket.connect(new LocalSocketAddress(endpoint,LocalSocketAddress.Namespace.ABSTRACT));
            socket.setSoTimeout(1000);
            socket.getOutputStream().write((list+"\n").getBytes(StandardCharsets.US_ASCII));
            String line=new BufferedReader(new InputStreamReader(socket.getInputStream(),StandardCharsets.US_ASCII)).readLine();
            if(line==null || line.indexOf(',')<1)return false;
            actual=CoreTopology.parse(line.substring(line.indexOf(',')+1));
            return actual.equals(ids);
        }catch(IOException|RuntimeException ignored){return false;}
    }
    static String request(Context c,JSONObject data)throws Exception{
        String id=data.optString("id");
        CoreAllocation live=active!=null && active.child.isAlive()?active:null;
        if(!id.isEmpty() && (live==null || !id.equals(live.id)))throw new IOException("虚拟机尚未运行，请稍后重试");
        CoreAllocation session=live!=null?live:new CoreAllocation(c,"");
        session.refresh();
        return session.update(data,!id.isEmpty()).toString();
    }
    private JSONObject update(JSONObject data,boolean console)throws Exception{
        String mode=preset(),manual=selection();
        boolean reduced=limited();
        boolean save=console?data.has("manual"):data.has("mode");
        if(save && console){
            String value=data.getString("manual");
            SortedSet<Integer> ids=CoreTopology.parse(value);
            if(!topology.allowed.containsAll(ids))throw new IOException("可用核心已变化，请刷新后重新选择");
            manual=TextUtils.join(",",ids);
        }else if(save){
            mode=data.getString("mode");
            if(!mode.matches("eco|high|max"))throw new IOException("请选择有效的性能模式");
        }
        SortedSet<Integer> wanted=target(mode,manual,reduced);
        boolean verified=child==null || apply(wanted);
        if(save && console && !verified){
            apply(target(preset(),selection(),reduced));
            throw new IOException("系统未允许所选核心或虚拟机暂时无响应，未保存本次更改");
        }
        if(save)prefs.edit().putString(console?"vm."+id:"mode",console?manual:mode).apply();
        JSONArray cpus=new JSONArray();
        for(int n:topology.allowed)cpus.put(new JSONObject().put("id",n).put("khz",topology.frequency.get(n)));
        return new JSONObject().put("cpus",cpus).put("grouped",topology.grouped).put("mode",mode)
            .put("manual",new JSONArray(CoreTopology.parse(manual))).put("limited",reduced)
            .put("preview",new JSONArray(topology.preset(reduced?"eco":mode)))
            .put("actual",new JSONArray(actual)).put("verified",verified);
    }
}
