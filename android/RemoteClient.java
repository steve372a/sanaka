package com.sanakaprix.sanaka;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import java.security.*;
import java.security.cert.*;
import javax.net.ssl.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class RemoteClient {
    interface Reply { void done(String result,String error); }
    private static final int PORT=37937;
    private final ExecutorService queue=Executors.newSingleThreadExecutor();
    private final ExecutorService discovery=Executors.newSingleThreadExecutor();
    private final Context context;
    private final SharedPreferences prefs;
    private volatile boolean closed;
    private String ip,pin,token;
    RemoteClient(Context c){context=c.getApplicationContext();prefs=context.getSharedPreferences("remote",0);}
    static boolean local(String ip){
        if(ip==null || ip.length()>15)return false;
        String[] parts=ip.split("\\.",-1);
        if(parts.length!=4)return false;
        for(String part:parts)if(!part.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(part)>255)return false;
        return ip.matches("(10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|169\\.254\\.)[0-9.]+");
    }
    private static String fingerprint(X509Certificate c)throws CertificateException{
        try{StringBuilder b=new StringBuilder();for(byte n:MessageDigest.getInstance("SHA-256").digest(c.getEncoded()))b.append(String.format(Locale.ROOT,"%02x",n&255));return b.toString();}
        catch(NoSuchAlgorithmException ex){throw new CertificateException(ex);}
    }
    private SSLSocket connect(String address,final String expected)throws Exception{
        if(!local(address))throw new IOException();
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String type)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String type)throws CertificateException{
                if(chain==null||chain.length==0 || expected!=null&&!expected.equals(fingerprint(chain[0])))throw new CertificateException();
                chain[0].checkValidity();
            }
        }},null);
        SSLSocket s=(SSLSocket)ctx.getSocketFactory().createSocket();
        try{s.connect(new InetSocketAddress(address,PORT),4500);s.setSoTimeout(5000);s.startHandshake();return s;}
        catch(Exception e){s.close();throw e;}
    }
    private String call(JSONObject q,GuestView view)throws Exception{
        String action=q.getString("action");
        if(action.equals("screen")&&view==null)throw new IOException();
        if(action.equals("probe")){
            token=null;pin=null;ip=q.getString("ip");
            try(SSLSocket s=connect(ip,null)){pin=fingerprint((X509Certificate)s.getSession().getPeerCertificates()[0]);return JSONObject.quote(pin);}
        }
        if(pin==null||action.equals("pair")&&!pin.equals(q.getString("pin")))throw new IOException();
        final SSLSocket s=connect(ip,pin);boolean keep=false;
        try{
            s.setSoTimeout(action.equals("stats")?2500:65000);q.put("token",token);s.getOutputStream().write((q.toString()+"\n").getBytes(UTF_8));
            BufferedInputStream in=new BufferedInputStream(s.getInputStream());ByteArrayOutputStream line=new ByteArrayOutputStream();
            while(true){int b=in.read();if(b<0||line.size()>1048576)throw new IOException();if(b==10)break;line.write(b);}
            JSONObject reply=new JSONObject(line.toString("UTF-8"));if(reply.has("error"))throw new IOException();
            if(action.equals("pair")){
                token=reply.getJSONObject("result").getString("token");
                prefs.edit().putString("last",ip).apply();return "true";
            }
            if(action.equals("screen")){
                if(closed)throw new IOException();
                s.setSoTimeout(0);s.setTcpNoDelay(true);
                view.connectRemote(s,in);keep=true;
            }
            return reply.get("result").toString();
        }finally{if(!keep)s.close();if(action.equals("leave"))token=null;}
    }
    void screen(String id,GuestView view){queue.execute(()->{
        try{call(new JSONObject().put("action","screen").put("id",id),view);}
        catch(Exception e){view.remoteEnded("无法打开，请确认虚拟机已运行并使用内置 VNC 控制台");}
    });}
    void request(JSONObject q,Reply reply){
        if("discover".equals(q.optString("action"))){
            discovery.execute(()->{
                try{reply.done(new RemoteDiscovery(context).find(prefs.getString("last","")),"");}
                catch(Exception e){reply.done("","未能查找设备，请检查局域网连接");}
            });return;
        }
        queue.execute(()->{
            try{reply.done(call(q,null),"");}catch(Exception e){reply.done("","连接失败，请检查设备地址、配对授权及虚拟机状态");}
        });
    }
    void destroy(){closed=true;queue.shutdownNow();discovery.shutdownNow();}
}
