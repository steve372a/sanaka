package com.sanakaprix.sanaka;

import android.content.Context;
import android.net.*;
import android.net.nsd.*;
import android.net.wifi.WifiManager;
import android.os.SystemClock;
import java.io.IOException;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

// Only collect Sanaka advertisements. Discovery never initiates a control connection.
final class RemoteDiscovery implements NsdManager.DiscoveryListener {
    private static final String DISCOVERY="SANAKA-DISCOVER-1";
    private static final int PORT=37937;
    private final Context context;
    private final NsdManager nsd;
    private final Map<String,JSONObject> devices=new ConcurrentHashMap<>();
    private final ArrayDeque<NsdServiceInfo> pending=new ArrayDeque<>();
    private boolean resolving,finished;
    RemoteDiscovery(Context c){context=c;nsd=c.getSystemService(NsdManager.class);}

    private void add(String ip,String name,String kind){
        if(!RemoteClient.local(ip)||devices.size()>=64)return;
        for(LinkAddress link:links)if(ip.equals(link.getAddress().getHostAddress()))return;
        try{
            devices.put(ip,new JSONObject().put("ip",ip).put("name",name.isEmpty()?ip:name.substring(0,Math.min(64,name.length())))
                .put("kind","phone".equals(kind)?"phone":"desktop"));
        }catch(JSONException ignored){}
    }
    @Override public void onDiscoveryStarted(String type){}
    @Override public void onDiscoveryStopped(String type){}
    @Override public void onStartDiscoveryFailed(String type,int error){}
    @Override public void onStopDiscoveryFailed(String type,int error){}
    @Override public void onServiceLost(NsdServiceInfo info){}
    @Override public synchronized void onServiceFound(NsdServiceInfo info){
        if(finished||pending.size()>=64)return;
        pending.add(info);
        if(!resolving)resolveNext();
    }
    // Older Android versions only allow one outstanding resolution at a time.
    private synchronized void resolveNext(){
        resolving=!finished&&!pending.isEmpty();
        if(!resolving)return;
        try{nsd.resolveService(pending.remove(),new NsdManager.ResolveListener(){
            public void onResolveFailed(NsdServiceInfo info,int error){resolveNext();}
            public void onServiceResolved(NsdServiceInfo info){
                if(info.getPort()==PORT){
                    byte[] kind=info.getAttributes().get("kind");
                    List<InetAddress> addresses=android.os.Build.VERSION.SDK_INT>=34 ? info.getHostAddresses():Collections.singletonList(info.getHost());
                    for(InetAddress a:addresses)if(a instanceof Inet4Address && sameNetwork(a))
                        add(a.getHostAddress(),info.getServiceName(),kind==null?"":new String(kind,UTF_8));
                }
                resolveNext();
            }
        });}catch(RuntimeException e){resolving=false;}
    }
    private final List<LinkAddress> links=new ArrayList<>();
    private boolean sameNetwork(InetAddress candidate){
        if(links.isEmpty())return true;
        for(LinkAddress a:links)if(new IpPrefix(a.getAddress(),a.getPrefixLength()).contains(candidate))return true;
        return false;
    }
    private Network wifi(){
        ConnectivityManager cm=context.getSystemService(ConnectivityManager.class);
        for(Network network:cm.getAllNetworks()){
            NetworkCapabilities caps=cm.getNetworkCapabilities(network);
            if(caps==null||!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)||!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN))continue;
            LinkProperties props=cm.getLinkProperties(network);
            if(props==null)continue;
            for(LinkAddress a:props.getLinkAddresses())if(a.getAddress() instanceof Inet4Address)links.add(a);
            if(!links.isEmpty())return network;
        }
        return null;
    }
    String find(String last)throws Exception{
        Network network=null;
        try{network=wifi();}catch(RuntimeException ignored){}
        WifiManager.MulticastLock lock=null;
        try{
            if(android.os.Build.VERSION.SDK_INT<=33){
                lock=context.getSystemService(WifiManager.class).createMulticastLock("Sanaka Remote");
                lock.acquire();
            }
        }catch(RuntimeException ignored){}
        try(DatagramSocket socket=new DatagramSocket()){
            try{nsd.discoverServices("_sanaka._tcp.",NsdManager.PROTOCOL_DNS_SD,this);}catch(RuntimeException ignored){}
            if(network!=null)try{network.bindSocket(socket);}catch(IOException ignored){}
            socket.setBroadcast(true);
            Set<InetAddress> targets=new LinkedHashSet<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            for(LinkAddress a:links){
                if(a.getPrefixLength()>=31)continue;
                byte[] raw=a.getAddress().getAddress();
                for(int i=a.getPrefixLength();i<32;i++)raw[i/8]|=1<<(7-i%8);
                targets.add(InetAddress.getByAddress(raw));
            }
            if(RemoteClient.local(last)&&sameNetwork(InetAddress.getByName(last)))targets.add(InetAddress.getByName(last));
            byte[] query=DISCOVERY.getBytes(UTF_8);
            for(int delay:new int[]{430,850,950}){
                for(InetAddress address:targets)try{socket.send(new DatagramPacket(query,query.length,address,PORT));}catch(IOException ignored){}
                long end=SystemClock.elapsedRealtime()+delay;
                while(!Thread.currentThread().isInterrupted()&&SystemClock.elapsedRealtime()<end){
                    socket.setSoTimeout((int)Math.max(1,Math.min(250,end-SystemClock.elapsedRealtime())));
                    DatagramPacket p=new DatagramPacket(new byte[512],512);
                    try{
                        socket.receive(p);
                        if(p.getPort()!=PORT)continue;
                        JSONObject o=new JSONObject(new String(p.getData(),0,p.getLength(),UTF_8));
                        if(DISCOVERY.equals(o.optString("protocol")))add(p.getAddress().getHostAddress(),o.optString("name"),o.optString("kind"));
                    }catch(SocketTimeoutException|JSONException ignored){}
                }
            }
            return new JSONArray(devices.values()).toString();
        }finally{
            synchronized(this){finished=true;}
            try{nsd.stopServiceDiscovery(this);}catch(RuntimeException ignored){}
            if(lock!=null&&lock.isHeld())lock.release();
        }
    }
}
