package com.sanakaprix.sanaka;

import android.content.*;
import android.os.*;
import android.util.Log;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Sanaka Tools text protocol. Only synchronize changes while the console has focus. */
final class GuestClipboard implements Closeable {
    private final String mac;
    private final ClipboardManager manager;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final BlockingQueue<String> changes=new ArrayBlockingQueue<>(1);
    private final ClipboardManager.OnPrimaryClipChangedListener listener=this::changed;
    private volatile boolean closed,connected;
    private volatile String remote="";
    private volatile Socket peer;
    private static final int LIMIT=256*1024;

    GuestClipboard(Context c,String mac){
        this.mac=mac;
        manager=c.getSystemService(ClipboardManager.class);
    }
    void start(){
        if(mac!=null&&!mac.isEmpty())new Thread(this::serve,"Sanaka Tools").start();
    }
    private void changed(){
        if(!connected||closed||!VmService.consoleVisible)return;
        ClipData clip=manager.getPrimaryClip();
        if(clip==null||clip.getItemCount()==0)return;
        PersistableBundle extras=clip.getDescription().getExtras();
        if(extras!=null&&extras.getBoolean("android.content.extra.IS_SENSITIVE"))return;
        CharSequence value=clip.getItemAt(0).getText();
        if(value==null||value.length()>LIMIT)return;
        String text=value.toString().replace("\r\n","\n");
        if(text.equals(remote)){remote="";return;}
        changes.clear();changes.offer(text);
    }
    private static JSONObject receive(InputStream in)throws Exception{
        ByteArrayOutputStream line=new ByteArrayOutputStream();
        while(line.size()<LIMIT){
            int b=in.read();
            if(b<0)throw new EOFException();
            if(b=='\n')return new JSONObject(line.toString("UTF-8"));
            line.write(b);
        }
        throw new IOException("Clipboard message too large");
    }
    private static void send(Socket socket,JSONObject json)throws Exception{
        byte[] bytes=(json.put("timestamp",System.currentTimeMillis()).toString()+"\n").getBytes(UTF_8);
        if(bytes.length<=LIMIT)socket.getOutputStream().write(bytes);
    }
    private void serve(){
        try(ServerSocket bootstrap=new ServerSocket(7935,2,InetAddress.getByName("127.0.0.1"));
            ServerSocket bridge=new ServerSocket(0,2,InetAddress.getByName("127.0.0.1"))){
            bootstrap.setSoTimeout(500);bridge.setSoTimeout(3000);
            while(!closed){
                String session=UUID.randomUUID().toString();
                try(Socket s=bootstrap.accept()){
                    s.setSoTimeout(2000);
                    JSONObject request=receive(new BufferedInputStream(s.getInputStream()));
                    if(!request.optString("type").equals("bootstrap_request")||request.optInt("protocolVersion")!=1
                        ||!mac.equalsIgnoreCase(request.optString("machineMac").replace('-',':')))continue;
                    send(s,new JSONObject().put("type","bootstrap_ack").put("sessionId",session).put("protocolVersion",1)
                        .put("machineMac",mac).put("machineId",VmService.machineId).put("port",bridge.getLocalPort()).put("textOnly",true));
                }catch(Exception ignored){continue;}
                try(Socket socket=bridge.accept()){
                    peer=socket;socket.setSoTimeout(2500);
                    InputStream in=new BufferedInputStream(socket.getInputStream());
                    JSONObject hello=receive(in);
                    if(!session.equals(hello.optString("sessionId"))||!hello.optString("type").equals("hello")||hello.optInt("protocolVersion")!=1)continue;
                    send(socket,new JSONObject().put("type","hello_ack").put("sessionId",session).put("protocolVersion",1).put("textOnly",true));
                    connected=true;
                    main.post(()->{if(connected&&!closed)manager.addPrimaryClipChangedListener(listener);});
                    while(!closed){
                        String text=changes.poll();
                        if(text!=null&&VmService.consoleVisible){
                            int hash=0x811c9dc5;
                            for(byte b:text.getBytes(UTF_8))hash=(hash^(b&255))*16777619;
                            send(socket,new JSONObject().put("type","clipboard_push").put("source","host").put("text",text)
                                .put("hash",String.format(Locale.ROOT,"%08x",hash)));
                        }
                        socket.setSoTimeout(200);
                        try{in.mark(1);if(in.read()<0)break;in.reset();}catch(SocketTimeoutException timeout){continue;}
                        socket.setSoTimeout(2500);
                        JSONObject msg=receive(in);
                        if(!"clipboard_push".equals(msg.optString("type"))||!VmService.consoleVisible)continue;
                        String incoming=msg.getString("text");
                        main.post(()->{
                            if(closed||!VmService.consoleVisible||peer!=socket)return;
                            remote=incoming;
                            manager.setPrimaryClip(ClipData.newPlainText("Sanaka",incoming));
                        });
                        send(socket,new JSONObject().put("type","clipboard_ack").put("hash",msg.optString("hash")));
                    }
                }catch(Exception ignored){/* Guest tool will reconnect after reboot. */}
                finally{
                    peer=null;connected=false;changes.clear();
                    main.post(()->manager.removePrimaryClipChangedListener(listener));
                }
            }
        }catch(IOException ex){Log.w("Sanaka","Clipboard unavailable",ex);}
    }
    public void close(){
        closed=true;
        Socket socket=peer;
        if(socket!=null)try{socket.close();}catch(IOException ignored){}
    }
}
