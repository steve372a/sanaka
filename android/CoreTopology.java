package com.sanakaprix.sanaka;

import java.io.*;
import java.util.*;

/** CPU numbers are kernel IDs. Cluster order and numbering vary by device. */
final class CoreTopology {
    private static native int[] affinity();
    private static final boolean nativeMask=loadMask();
    private static boolean loadMask(){
        try{System.loadLibrary("sanaka-cpus");return true;}
        catch(UnsatisfiedLinkError|SecurityException ignored){return false;}
    }
    final SortedSet<Integer> allowed;
    final Map<Integer,Integer> frequency=new TreeMap<>();
    final SortedSet<Integer> fast=new TreeSet<>(), economy=new TreeSet<>();
    final boolean grouped;

    static SortedSet<Integer> parse(String list){
        SortedSet<Integer> ids=new TreeSet<>();
        if(list.isEmpty())return ids;
        for(String part:list.split(",",-1)){
            String[] range=part.trim().split("-",-1);
            int start=Integer.parseInt(range[0]),end=Integer.parseInt(range[range.length-1]);
            if(range.length>2 || start<0 || end<start || end>=1024)throw new IllegalArgumentException();
            for(int i=start;i<=end;i++)ids.add(i);
        }
        return ids;
    }
    private static String read(String file,String key){
        try(BufferedReader reader=new BufferedReader(new FileReader(file))){
            String line;
            while((line=reader.readLine())!=null)if(line.startsWith(key))return line.substring(key.length()).trim();
        }catch(IOException|SecurityException ignored){}
        return "";
    }
    static SortedSet<Integer> available(){
        if(nativeMask){
            int[] mask=affinity();
            if(mask!=null && mask.length>0){
                SortedSet<Integer> ids=new TreeSet<>();
                for(int n:mask)ids.add(n);
                return ids;
            }
        }
        for(String path:new String[]{"/proc/self/status","/proc/thread-self/status"}){
            try{
                SortedSet<Integer> ids=parse(read(path,"Cpus_allowed_list:"));
                if(!ids.isEmpty())return ids;
            }catch(IllegalArgumentException ignored){}
        }
        return new TreeSet<>();
    }
    private static int number(String... paths){
        for(String path:paths)try{
            int n=Integer.parseInt(read("/sys/devices/system/cpu/"+path,""));
            if(n>0)return n;
        }catch(NumberFormatException ignored){}
        return 0;
    }
    CoreTopology(SortedSet<Integer> ids){
        allowed=ids;
        Map<Integer,Integer> capacity=new TreeMap<>();
        for(int id:ids){
            String base="cpu"+id+"/";
            frequency.put(id,number(base+"cpufreq/cpuinfo_max_freq","cpufreq/policy"+id+"/cpuinfo_max_freq",base+"cpufreq/scaling_max_freq"));
            capacity.put(id,number(base+"cpu_capacity"));
        }
        grouped=classify(capacity,frequency,fast,economy);
    }
    static boolean classify(Map<Integer,Integer> capacity,Map<Integer,Integer> freq,Set<Integer> fast,Set<Integer> economy){
        for(Map<Integer,Integer> score:Arrays.asList(capacity,freq)){
            if(score.isEmpty())continue;
            int peak=Collections.max(score.values()),low=Collections.min(score.values());
            if(low==0 || low>=peak*.9)continue;
            for(int id:score.keySet()){
                if(score.get(id)>=peak*.75)fast.add(id);
                if(score.get(id)<=low*1.12)economy.add(id);
            }
            return true;
        }
        fast.addAll(freq.keySet());
        // No reliable performance ranking. Limit concurrency without labelling any CPU as a little core.
        for(int id:freq.keySet())if(economy.size()<(freq.size()+1)/2)economy.add(id);
        return false;
    }
    static int uniquePeak(Set<Integer> ids, Map<Integer,Integer> freq){
        if(ids.size()<4)return -1;
        int peak=0,second=0,chosen=-1;
        for(int id:ids){
            int f=freq.getOrDefault(id,0);
            if(f<=0)return -1;
            if(f>peak){second=peak;peak=f;chosen=id;}
            else second=Math.max(second,f);
        }
        return second<peak*.95?chosen:-1;
    }
    SortedSet<Integer> preset(String mode){
        return mode.equals("eco")?economy:mode.equals("max")?allowed:fast;
    }
}
