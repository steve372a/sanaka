package com.sanakaprix.sanaka;

import android.app.Activity;
import android.app.AlertDialog;
import android.net.*;
import android.net.nsd.*;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.*;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** One explicit sharing interval. Closing it invalidates all outstanding approvals and streams. */
final class RemoteHost implements Closeable {
    interface Command { void run(JSONObject q); }
    private static final int PORT=37937;
    private static final String DISCOVERY="SANAKA-DISCOVER-1", ALIAS="sanaka.remote.host.2";
    private final Activity activity;
    private final Command command;
    private final SecureRandom random=new SecureRandom();
    private final ExecutorService workers=Executors.newCachedThreadPool();
    private final ScheduledExecutorService timer=Executors.newSingleThreadScheduledExecutor();
    private final Set<Socket> sockets=ConcurrentHashMap.newKeySet();
    private final Map<String,Session> sessions=new ConcurrentHashMap<>();
    private final Map<String,CompletableFuture<Object>> waiting=new ConcurrentHashMap<>();
    private final Set<CompletableFuture<Boolean>> prompts=ConcurrentHashMap.newKeySet();
    private final ArrayDeque<Long> attempts=new ArrayDeque<>();
    private final AtomicBoolean prompting=new AtomicBoolean(),changing=new AtomicBoolean();
    private final List<InterfaceAddress> links=new ArrayList<>();
    private final byte[] salt=new byte[16];
    private byte[] digest;
    private String pin;
    private SSLServerSocket server;
    private DatagramSocket udp;
    private NsdManager.RegistrationListener publication;
    private volatile boolean closed;

    RemoteHost(Activity a,Command handler){activity=a;command=handler;}
    private static final class Session {
        final String ip;
        final boolean phone;
        final long expiry=SystemClock.elapsedRealtime()+8*3600000L;
        final Map<String,AudioLink> audio=new ConcurrentHashMap<>();
        final Set<Socket> streams=ConcurrentHashMap.newKeySet();
        Session(String ip,boolean phone){this.ip=ip;this.phone=phone;}
    }
    private static String hex(byte[] raw){
        StringBuilder b=new StringBuilder();
        for(byte n:raw)b.append(String.format(Locale.ROOT,"%02x",n&255));
        return b.toString();
    }
    private byte[] derive(String password)throws Exception{
        PBEKeySpec spec=new PBEKeySpec(password.toCharArray(),salt,120000,256);
        try{return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();}
        finally{spec.clearPassword();}
    }
    private SSLServerSocket tls()throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        KeyPairGenerator gen=KeyPairGenerator.getInstance("EC","AndroidKeyStore");
        gen.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setCertificateSubject(new javax.security.auth.x500.X500Principal("CN=Sanaka"))
            .setCertificateNotAfter(new Date(System.currentTimeMillis()+365L*86400000))
            .setDigests(KeyProperties.DIGEST_NONE,KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512).build());
        gen.generateKeyPair();
        store.load(null);
        pin=hex(MessageDigest.getInstance("SHA-256").digest(store.getCertificate(ALIAS).getEncoded()));
        KeyManagerFactory km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());km.init(store,null);
        SSLContext ctx=SSLContext.getInstance("TLS");ctx.init(km.getKeyManagers(),null,random);
        SSLServerSocket ss=(SSLServerSocket)ctx.getServerSocketFactory().createServerSocket();
        List<String> protocols=new ArrayList<>(Arrays.asList(ss.getSupportedProtocols()));
        protocols.retainAll(Arrays.asList("TLSv1.2","TLSv1.3"));
        ss.setEnabledProtocols(protocols.toArray(new String[0]));
        return ss;
    }
    private boolean allowed(InetAddress addr){
        if(!RemoteClient.local(addr.getHostAddress()))return false;
        for(InterfaceAddress link:links){
            if(addr.equals(link.getAddress()))return false;
            if(new IpPrefix(link.getAddress(),link.getNetworkPrefixLength()).contains(addr))return true;
        }
        return false;
    }
    JSONObject start(String password)throws Exception{
        if(password.trim().length()<8||password.length()>128)throw new IOException("请输入 8 至 128 位密码");
        for(NetworkInterface n:Collections.list(NetworkInterface.getNetworkInterfaces())){
            if(!n.isUp()||n.isLoopback()||n.isPointToPoint()||n.getName().startsWith("rmnet"))continue;
            for(InterfaceAddress a:n.getInterfaceAddresses())if(a.getAddress() instanceof Inet4Address && a.getNetworkPrefixLength()>0 &&
                RemoteClient.local(a.getAddress().getHostAddress()))links.add(a);
        }
        if(links.isEmpty())throw new IOException("请先连接 Wi-Fi 或局域网");
        random.nextBytes(salt);digest=derive(password);
        server=tls();server.setReuseAddress(true);server.bind(new InetSocketAddress("0.0.0.0",PORT),24);
        workers.execute(this::accept);
        try{udp=new DatagramSocket(PORT);workers.execute(this::discover);}catch(IOException ignored){}
        advertise();
        timer.scheduleWithFixedDelay(()->{
            for(Map.Entry<String,Session> e:sessions.entrySet())if(e.getValue().expiry<=SystemClock.elapsedRealtime())revoke(e.getKey());
        },1,1,TimeUnit.SECONDS);
        return state();
    }
    JSONObject state()throws JSONException{
        JSONArray ips=new JSONArray(),clients=new JSONArray(),phones=new JSONArray();
        for(InterfaceAddress a:links)ips.put(a.getAddress().getHostAddress());
        for(Session s:sessions.values()){clients.put(s.ip);if(s.phone)phones.put(s.ip);}
        return new JSONObject().put("pin",pin).put("addresses",ips).put("clients",clients).put("phones",phones);
    }
    private void advertise(){
        NsdServiceInfo info=new NsdServiceInfo();info.setServiceName(Build.MODEL);info.setPort(PORT);
        info.setServiceType("_sanaka._tcp.");info.setAttribute("kind","phone");
        publication=new NsdManager.RegistrationListener(){
            public void onServiceRegistered(NsdServiceInfo s){}
            public void onServiceUnregistered(NsdServiceInfo s){}
            public void onRegistrationFailed(NsdServiceInfo s,int error){}
            public void onUnregistrationFailed(NsdServiceInfo s,int error){}
        };
        try{activity.getSystemService(NsdManager.class).registerService(info,NsdManager.PROTOCOL_DNS_SD,publication);}
        catch(RuntimeException ignored){publication=null;}
    }
    private void discover(){
        try{
            byte[] answer=new JSONObject().put("protocol",DISCOVERY).put("name",Build.MODEL).put("kind","phone").toString().getBytes(UTF_8);
            while(!closed){
                DatagramPacket p=new DatagramPacket(new byte[64],64);udp.receive(p);
                if(allowed(p.getAddress())&&DISCOVERY.equals(new String(p.getData(),0,p.getLength(),UTF_8)))
                    udp.send(new DatagramPacket(answer,answer.length,p.getAddress(),p.getPort()));
            }
        }catch(Exception ignored){/* Manual IP entry remains available. */}
    }
    private static void disconnect(Closeable s){if(s!=null)try{s.close();}catch(IOException ignored){}}
    private void accept(){
        while(!closed)try{
            SSLSocket s=(SSLSocket)server.accept();
            if(sockets.size()>=24||!allowed(s.getInetAddress())){disconnect(s);continue;}
            sockets.add(s);
            try{workers.execute(()->serve(s));}catch(RejectedExecutionException e){disconnect(s);sockets.remove(s);}
        }catch(IOException e){if(!closed)close();}
    }
    private static void send(Socket s,JSONObject response)throws IOException{
        OutputStream out=s.getOutputStream();out.write((response+"\n").getBytes(UTF_8));out.flush();
    }
    private static JSONObject line(InputStream in)throws Exception{
        ByteArrayOutputStream b=new ByteArrayOutputStream();
        for(int n;(n=in.read())>=0 && b.size()<=16384;){
            if(n=='\n')return new JSONObject(b.toString("UTF-8"));
            b.write(n);
        }
        throw new EOFException();
    }
    private boolean approve(String title,String text)throws Exception{
        if(!prompting.compareAndSet(false,true))return false;
        CompletableFuture<Boolean> answer=new CompletableFuture<>();prompts.add(answer);
        try{
            activity.runOnUiThread(()->{
                if(closed||activity.isDestroyed()||!activity.hasWindowFocus()||answer.isDone()){answer.complete(false);return;}
                AlertDialog dialog=new AlertDialog.Builder(activity).setTitle(title).setMessage(text)
                    .setNegativeButton("拒绝",(d,w)->answer.complete(false)).setPositiveButton("允许",(d,w)->answer.complete(true))
                    .setOnCancelListener(d->answer.complete(false)).show();
                answer.whenComplete((v,e)->activity.runOnUiThread(dialog::dismiss));
            });
            return answer.get(45,TimeUnit.SECONDS)&&!closed;
        }finally{answer.complete(false);prompts.remove(answer);prompting.set(false);}
    }
    private JSONObject pair(String ip,JSONObject q)throws Exception{
        long now=SystemClock.elapsedRealtime();
        synchronized(attempts){
            while(!attempts.isEmpty()&&attempts.peekFirst()<now-60000)attempts.removeFirst();
            if(attempts.size()>=8||sessions.size()>=8||prompting.get())throw new IOException();
            attempts.add(now);
        }
        String password=q.getString("password");
        if(!pin.equals(q.optString("pin"))||password.length()>128||!MessageDigest.isEqual(digest,derive(password))||
            !approve("Sanaka Remote 连接请求",ip+" 请求查看、收听和控制本机虚拟机，并管理配置和快照。授权最长 8 小时，可在 Remote 中关闭共享。"))throw new IOException();
        byte[] bytes=new byte[32];random.nextBytes(bytes);String token=hex(bytes);
        sessions.put(token,new Session(ip,"phone".equals(q.optString("kind"))));
        return new JSONObject().put("token",token);
    }
    private void revoke(String token){
        Session session=sessions.remove(token);
        if(session!=null)for(Socket s:session.streams)disconnect(s);
    }
    private boolean valid(Session session,String token){
        return !closed&&session.expiry>SystemClock.elapsedRealtime()&&sessions.get(token)==session;
    }
    private void serve(SSLSocket socket){
        try{
            socket.setSoTimeout(6000);socket.startHandshake();
            JSONObject q=line(socket.getInputStream());String ip=socket.getInetAddress().getHostAddress();
            String action=q.getString("action"),token=q.optString("token");
            if(action.equals("pair")){send(socket,new JSONObject().put("result",pair(ip,q)));return;}
            Session session=sessions.get(token);
            if(session==null||!ip.equals(session.ip)||!valid(session,token))throw new IOException();
            if(action.equals("leave")){revoke(token);send(socket,new JSONObject().put("result",true));return;}
            if(action.equals("screen")||action.equals("audio")){
                session.streams.add(socket);
                try{
                    if(!valid(session,token))return;
                    if(action.equals("screen"))screen(socket,q.getString("id"),session);
                    else audio(socket,q.getString("id"),session.audio.get(q.getString("screen")));
                }finally{session.streams.remove(socket);}
                return;
            }
            if(action.equals("stats")){
                if(!VmService.busy||VmService.vm==null||!VmService.machineId.equals(q.getString("id")))throw new IOException();
                JSONObject stats=DeviceStats.sample(activity);
                if(valid(session,token))send(socket,new JSONObject().put("result",stats));
                return;
            }
            Object result=execute(q,token,session);
            if(valid(session,token))send(socket,new JSONObject().put("result",result));
        }catch(EOFException|SSLException ignored){/* Certificate probes send no request. */}
        catch(Exception e){try{send(socket,new JSONObject().put("error","请求未完成，请检查手机端授权和虚拟机状态"));}catch(Exception ignored){}}
        finally{disconnect(socket);sockets.remove(socket);}
    }
    private Object execute(JSONObject q,String token,Session session)throws Exception{
        String action=q.getString("action");
        if(!action.matches("list|start|stop|reset|force|bios|tools|snapshot|folder|edit"))throw new IOException();
        boolean write=!action.equals("list");
        if(write&&!changing.compareAndSet(false,true))throw new IOException();
        String key=UUID.randomUUID().toString();
        try{
            JSONObject clean=new JSONObject().put("action",action).put("requestId",key);
            for(String field:new String[]{"id","key","os","operation","tag","readonly","ram","cores","boot","revision"})
                if(q.has(field))clean.put(field,q.get(field));
            if(action.equals("folder")&&q.optString("operation").matches("shareLive|shareDisk")){
                boolean disk=q.getString("operation").equals("shareDisk");
                if(!approve("允许共享文件夹？",session.ip+" 请求将本机的 Sanaka 共享文件夹以"+(q.optBoolean("readonly",true)?"只读":"可读写")+
                    "方式挂载给虚拟机。"+(disk?"虚拟磁盘共享有文件丢失风险。":"")))throw new IOException();
            }
            CompletableFuture<Object> reply=new CompletableFuture<>();waiting.put(key,reply);
            activity.runOnUiThread(()->{if(valid(session,token)&&waiting.containsKey(key))command.run(clean);else reply.cancel(false);});
            return reply.get(55,TimeUnit.SECONDS);
        }finally{waiting.remove(key);if(write)changing.set(false);}
    }
    boolean pending(String key){return !closed&&waiting.containsKey(key);}
    void reply(JSONObject data){
        CompletableFuture<Object> reply=waiting.remove(data.optString("requestId"));
        if(reply==null)return;
        if(data.has("result"))reply.complete(data.opt("result"));else reply.cancel(false);
    }
    // A second TLS connection carries audio only while its paired screen is open.
    private static final class AudioLink {
        final RemotePcm source;
        Socket socket;
        boolean closed;
        AudioLink(RemotePcm source){this.source=source;}
        synchronized RemotePcm.Reader attach(Socket client)throws IOException{
            if(closed||socket!=null||source!=VmService.remoteAudio)throw new IOException();
            RemotePcm.Reader reader=source.subscribe();
            socket=client;
            return reader;
        }
        synchronized void close(){closed=true;if(socket!=null)disconnect(socket);}
    }
    private void audio(SSLSocket remote,String id,AudioLink link)throws Exception{
        if(link==null||!VmService.busy||VmService.vm==null||!id.equals(VmService.machineId))throw new IOException();
        try(RemotePcm.Reader reader=link.attach(remote)){
            remote.setTcpNoDelay(true);remote.setSoTimeout(0);
            InputStream input=remote.getInputStream();
            OutputStream out=remote.getOutputStream();
            send(remote,new JSONObject().put("result",true));
            // Detect disconnects even when the guest is silent and read() is asleep.
            workers.execute(()->{try{input.read();}catch(IOException ignored){}finally{reader.close();}});
            byte[] buffer=new byte[RemotePcm.BLOCK];
            try{for(int n;(n=reader.read(buffer))>0;)out.write(buffer,0,n);}
            catch(IOException ignored){} // Never write JSON into a PCM stream.
        }
    }
    private void screen(SSLSocket remote,String id,Session session)throws Exception{
        VmSnapshots.Session vm=VmService.snapshots;
        if(vm==null||!VmService.busy||VmService.vm==null||!id.equals(VmService.machineId))throw new IOException();
        try(LocalSocket local=new LocalSocket()){
            local.connect(new LocalSocketAddress(new File(activity.getFilesDir(),"screen.sock").getPath(),LocalSocketAddress.Namespace.FILESYSTEM));
            DeviceStats.connected(local);
            if(vm!=VmService.snapshots||!id.equals(VmService.machineId))throw new IOException();
            remote.setSoTimeout(0);remote.setTcpNoDelay(true);
            InputStream input=remote.getInputStream(),frames=local.getInputStream();
            OutputStream display=remote.getOutputStream(),keys=local.getOutputStream();
            RemotePcm source=VmService.remoteAudio;
            if(vm!=VmService.snapshots)throw new IOException();
            String key=UUID.randomUUID().toString();
            JSONObject reply=new JSONObject().put("result",true).put("audio",source==null?"off":"pcm48");
            if(source!=null){
                reply.put("screen",key);
                session.audio.put(key,new AudioLink(source));
            }
            try{
                send(remote,reply);
                workers.execute(()->{try{copy(input,keys);}finally{disconnect(local);disconnect(remote);}});
                copy(frames,display);
            }finally{
                AudioLink link=session.audio.remove(key);
                if(link!=null)link.close();
            }
        }
    }
    private static void copy(InputStream in,OutputStream out){
        byte[] b=new byte[32768];
        try{for(int n;(n=in.read(b))>=0;)out.write(b,0,n);}catch(IOException ignored){}
    }
    @Override public void close(){
        closed=true;
        if(publication!=null)try{activity.getSystemService(NsdManager.class).unregisterService(publication);}catch(RuntimeException ignored){}
        for(CompletableFuture<Boolean> p:prompts)p.complete(false);
        for(CompletableFuture<Object> f:waiting.values())f.cancel(false);
        sessions.clear();disconnect(server);disconnect(udp);
        for(Socket s:sockets)disconnect(s);
        workers.shutdownNow();timer.shutdownNow();
    }
}
