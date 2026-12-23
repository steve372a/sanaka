package com.sanakaprix.sanaka;

import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.util.Log;
import org.json.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Private QMP socket. Monitor commands and host filenames stay in the service. */
final class VmSnapshots implements Closeable {
    private final LocalSocket socket = new LocalSocket();
    private BufferedReader input;
    private OutputStream output;
    private final String key;
    private final boolean temporary;
    private String prefix;
    private final List<Set<String>> disks = new ArrayList<>();

    static final class BootRequest {
        final String key;
        volatile boolean confirmed;
        final java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
        BootRequest(String key){this.key=key;}
        void finish(String menu){confirmed=key.equals(menu);done.countDown();}
    }

    static final class Session {
        final File address, biosAddress;
        File live;
        long diskAllowedAt;
        final File home;
        final boolean canReset;
        volatile BootRequest request;
        volatile String bootFailure="";
        final String mediaToken=UUID.randomUUID().toString();
        final Documents documents;
        int discSet=-1;
        final Map<String,String> physical=new java.util.concurrent.ConcurrentHashMap<>();
        final String usbBus;
        String discIdentity;
        int nextDisc=1;
        String primaryLabel="";
        final Map<String,Integer> extraDiscSets=new java.util.concurrent.ConcurrentHashMap<>();
        final Map<String,String> extraDiscNames=new LinkedHashMap<>();
        final String key;
        final boolean temporary;
        Session(Engine engine, List<String> args) throws Exception {
            home=engine.home;
            usbBus=args.contains("usb-ehci,id=snehci")?"snehci.0":args.contains("qemu-xhci,id=snxhci")?"snxhci.0":null;
            documents=engine.documents;
            for(String arg:args)if(arg.contains("id=cd0,") && arg.contains("file=")){
                String name=new File(arg.substring(arg.indexOf("file=")+5)).getName();
                primaryLabel=engine.prefs.getString(name,name);
            }
            boolean sanaka=args.contains("-bios") || args.contains("-kernel");
            canReset=!args.contains("-no-reboot") && sanaka;
            address = new File(engine.screen.getParentFile(),"snapshot.sock");
            biosAddress = sanaka ? new File(address.getParentFile(),"bios.sock") : null;
            if(biosAddress!=null && biosAddress.exists() && !biosAddress.delete())throw new IOException("无法初始化启动设置");
            if(address.exists() && !address.delete()) throw new IOException("无法初始化快照服务");
            temporary = args.contains("-snapshot");
            JSONArray layout = new JSONArray().put(engine.home.getName());
            for(int i=0; i<args.size(); i++) {
                String flag=args.get(i);
                if(flag.matches("-m|-cpu|-machine|-smp|-device|-vga|-accel|-drive|-global")) layout.put(flag).put(args.get(++i));
                else if(flag.equals("-usb"))layout.put(flag);
                else if(!flag.matches("-no-reboot|-no-shutdown|-no-hpet|-no-acpi|-nodefaults|-snapshot|-no-fd-bootchk"))i++;
            }
            key = digest(layout.toString());
        }
    }
    private static String digest(String value)throws Exception {
        byte[] bytes=MessageDigest.getInstance("SHA-256").digest(value.getBytes(UTF_8));
        StringBuilder result=new StringBuilder();
        for(int i=0;i<8;i++)result.append(String.format(Locale.ROOT,"%02x",bytes[i]));
        return result.toString();
    }
    private final Session session;
    VmSnapshots(Session session) throws Exception {
        this(session,session.address);
    }
    private VmSnapshots(Session session, File address) throws Exception {
        this.session=session;
        key=session.key;
        temporary=session.temporary;
        try {
            socket.connect(new LocalSocketAddress(address.toString(),LocalSocketAddress.Namespace.FILESYSTEM));
            socket.setSoTimeout(300000);
            input=new BufferedReader(new InputStreamReader(socket.getInputStream(),UTF_8));
            output=socket.getOutputStream();
            if(!read().has("QMP"))throw new IOException("QMP greeting missing");
            execute("qmp_capabilities",null);
        } catch(Exception e) { socket.close(); throw e; }
    }
    @Override public void close() throws IOException {socket.close();}
    private boolean reset;
    // The POST monitor has its own socket. Once the OS boots it sleeps until a reset.
    static void watchBios(Session session, Process child, java.util.function.IntConsumer save, Runnable notifyBoot) {
        if(session.biosAddress==null)return;
        new Thread(()->{
            for(int i=0;i<60 && child.isAlive();i++) {
                try(VmSnapshots monitor=new VmSnapshots(session,session.biosAddress)) {
                    monitor.socket.setSoTimeout(0);
                    monitor.readBios(session,save,notifyBoot);
                    return;
                } catch(Exception error) {
                    if(!child.isAlive())return;
                    if(i==59)Log.w("Sanaka","BIOS monitor unavailable",error);
                    android.os.SystemClock.sleep(100);
                }
            }
        },"Sanaka-BIOS").start();
    }
    private void press(String key)throws Exception {
        JSONArray keys=new JSONArray().put(new JSONObject().put("type","qcode").put("data",key));
        execute("send-key",new JSONObject().put("keys",keys).put("hold-time",22));
    }
    private static int tempWriteRate(File home) {
        File tmp=null;
        try {
            tmp=File.createTempFile(".sanaka-test-",".tmp",home);
            byte[] data=new byte[1024*1024];
            new Random().nextBytes(data);
            try(FileOutputStream out=new FileOutputStream(tmp)) {
                long start=System.nanoTime();
                for(int i=0;i<16;i++)out.write(data);
                out.getFD().sync();
                return (int)Math.round(data.length*160000.0/(System.nanoTime()-start));
            }
        }catch(IOException e){return 0;}
        finally {if(tmp!=null && !tmp.delete())Log.w("Sanaka","Temporary benchmark file unavailable for cleanup");}
    }
    private void readBios(Session session,java.util.function.IntConsumer save,Runnable notifyBoot)throws Exception {
        JSONObject args=new JSONObject().put("device","snmenu").put("size",256).put("format","base64");
        while(true) {
            BootRequest request=reset?session.request:null;
            reset=false;
            if(!session.bootFailure.isEmpty()){session.bootFailure="";notifyBoot.run();}
            boolean attempts=false;
            long deadline=0;
            String packet="",menu="";
            boolean sent=false;
            long lastTest=-1000;
            int empty=0;
            while(!reset) {
                String data=(String)execute("ringbuf-read",args);
                packet+=new String(android.util.Base64.decode(data,0),java.nio.charset.StandardCharsets.ISO_8859_1);
                if(reset)break;
                if(request!=null && request==session.request && !sent && packet.equals("~")) {
                    sent=true;press(request.key);
                }
                if(menu.isEmpty() && (packet.startsWith("~#") || packet.startsWith("~%"))) {
                    menu=packet.charAt(1)=='#'?"f2":"f12";
                    packet="~"+packet.substring(2);
                    if(request!=null && sent)request.finish(menu);
                }
                long now=android.os.SystemClock.elapsedRealtime();
                if(menu.equals("f2") && packet.equals("~?") && now-lastTest>900) {
                    lastTest=now;packet="~";
                    int rate=tempWriteRate(session.home);
                    if(android.os.SystemClock.elapsedRealtime()-now<2400 && running() && !reset) {
                        press("f6");
                        for(char n:Integer.toString(rate>0 && rate<10000000?rate:0).toCharArray()) {
                            if(reset)break;
                            press(String.valueOf(n));
                        }
                        if(!reset)press("f7");
                    }
                }
                if(!attempts && packet.contains("!")) {
                    if(menu.isEmpty() && request!=null)request.finish("");
                    int end=packet.indexOf('!')+1;
                    String header=packet.substring(0,end);
                    if(header.matches("~[@-c]!")) {
                        int value=header.charAt(1)-64;
                        save.accept(value);
                        String order=new String[]{"cad","a","c","d"}[value/9];
                        execute("human-monitor-command",new JSONObject().put("command-line","boot_set "+order));
                    } else if(!header.equals("~!"))break;
                    if(reset)break;
                    attempts=true;deadline=now+120000;packet=packet.substring(end);
                }
                if(attempts){
                    if(packet.matches("[1345789abcdxhfHFrijkuIJKU]{0,64}-")){
                        session.bootFailure=packet.length()==1?"z":packet.substring(0,packet.length()-1);
                        notifyBoot.run();break;
                    }
                    if(!packet.matches("[1345789abcdxhfHFrijkuIJKU]{0,64}") || now>deadline)break;
                }else if((packet.isEmpty() && ++empty>100) || !packet.matches("~?[@-c]?"))break;
                Thread.sleep(request!=null && !sent?60:200);
            }
            while(!reset)reset="RESET".equals(read().optString("event"));
        }
    }
    private JSONObject read()throws Exception {
        String line=input.readLine();
        if(line==null)throw new EOFException();
        return new JSONObject(line);
    }
    Object execute(String name,JSONObject args)throws Exception {
        JSONObject request=new JSONObject().put("execute",name).put("arguments",args);
        output.write((request.toString()+"\r\n").getBytes(UTF_8));
        while(true){
            JSONObject result=read();
            if("RESET".equals(result.optString("event")))reset=true;
            if(result.has("event"))continue;
            if(result.has("error"))throw new IOException("QMP failed: "+name);
            return result.get("return");
        }
    }
    void connectUsb(int descriptor,String key,boolean highSpeed)throws Exception {
        socket.setSoTimeout(12000);
        int set;
        try(android.os.ParcelFileDescriptor fd=android.os.ParcelFileDescriptor.fromFd(descriptor)){
            socket.setFileDescriptorsForSend(new FileDescriptor[]{fd.getFileDescriptor()});
            try { set=((JSONObject)execute("add-fd",new JSONObject())).getInt("fdset-id"); }
            finally { socket.setFileDescriptorsForSend(null); }
        }
        String tag="physical-"+UUID.randomUUID();
        try {
            JSONObject args=new JSONObject().put("driver","usb-host").put("id",tag).put("hostdevice","/dev/fdset/"+set);
            if(session.usbBus!=null && (highSpeed||session.usbBus.startsWith("snxhci")))args.put("bus",session.usbBus);
            execute("device_add",args);
            session.physical.put(key,tag);
            if(!Boolean.TRUE.equals(execute("qom-get",new JSONObject().put("path","/machine/peripheral/"+tag).put("property","attached"))))throw new IOException("USB 设备未连接");
        } catch(Exception e){
            if(session.physical.containsKey(key))disconnectUsb(key);
            throw e;
        } finally {execute("remove-fd",new JSONObject().put("fdset-id",set));}
    }
    private boolean usbPresent(String tag)throws Exception{
        JSONArray list=(JSONArray)execute("qom-list",new JSONObject().put("path","/machine/peripheral"));
        for(int i=0;i<list.length();i++)if(tag.equals(list.getJSONObject(i).optString("name")))return true;
        return false;
    }
    void disconnectUsb(String key)throws Exception {
        socket.setSoTimeout(10000);
        String tag=session.physical.get(key);
        if(tag==null)return;
        if(usbPresent(tag))execute("device_del",new JSONObject().put("id",tag));
        for(int i=0;i<40;i++){
            if(!usbPresent(tag)){session.physical.remove(key);return;}
            Thread.sleep(75);
        }
        throw new IOException("请先在虚拟机内安全弹出设备");
    }
    private JSONObject discInfo(String slot)throws Exception {
        JSONArray blocks=(JSONArray)execute("query-block",null);
        for(int i=0;i<blocks.length();i++){
            JSONObject d=blocks.getJSONObject(i);
            if(slot.equals(d.optString("device")) && d.optBoolean("removable"))return d;
        }
        return null;
    }
    private void addDrive()throws Exception {
        String slot="sncd"+session.nextDisc++;
        String reply=(String)execute("human-monitor-command",new JSONObject().put("command-line",
            "drive_add 0 if=none,id="+slot+",media=cdrom,readonly=on"));
        if(!"OK".equals(reply.trim()))throw new IOException("无法创建只读光驱");
        boolean attached=false;
        try{
            JSONObject args=new JSONObject().put("driver","usb-storage").put("drive",slot)
                .put("id","dev"+slot).put("serial",slot).put("removable",true);
            // EHCI has six high-speed ports. The legacy bus can grow via USB hubs.
            for(String bus:new String[]{session.usbBus==null?"xhci.0":session.usbBus,"usb-bus.0",null}){
                try{execute("device_add",args.put("bus",bus));attached=true;break;}
                catch(IOException failure){if(bus==null)throw failure;}
            }
            if(discInfo(slot)==null)throw new IOException("光驱未就绪");
            session.extraDiscNames.put(slot,"");
        }catch(Exception e){
            if(attached)execute("device_del",new JSONObject().put("id","dev"+slot));
            else execute("human-monitor-command",new JSONObject().put("command-line","drive_del "+slot));
            throw e;
        }
    }
    private void changeDisc(String slot,File disc,String label)throws Exception {
        boolean primary="cd0".equals(slot);
        if(!primary&&!session.extraDiscNames.containsKey(slot))throw new IOException("光驱不存在");
        JSONObject before=discInfo(slot);
        if(before==null)throw new IOException("光驱未就绪");
        int next=-1;
        String path=disc==null?null:disc.getAbsolutePath();
        android.net.Uri uri=disc==null?null:session.documents.uri(disc.getName());
        if(uri!=null){
            try(android.os.ParcelFileDescriptor fd=session.documents.open(uri,false)){
                socket.setFileDescriptorsForSend(new FileDescriptor[]{fd.getFileDescriptor()});
                try{next=((JSONObject)execute("add-fd",new JSONObject())).getInt("fdset-id");}
                finally{socket.setFileDescriptorsForSend(null);}
            }
            path="/dev/fdset/"+next;
        }
        int release=next;
        try{
            JSONObject args=new JSONObject().put("device",slot).put("force",true);
            if(path==null){if(before.has("inserted"))execute("eject",args);}
            else execute("blockdev-change-medium",args.put("filename",path).put("format","raw").put("read-only-mode","read-only"));
            if(primary){
                release=session.discSet;session.discSet=next;session.primaryLabel=label;
                session.discIdentity=uri==null?null:uri.toString();
            }else{
                release=session.extraDiscSets.getOrDefault(slot,-1);
                session.extraDiscSets.put(slot,next);session.extraDiscNames.put(slot,label);
            }
            JSONObject after=discInfo(slot);
            if(after==null||after.has("inserted")!=(path!=null) || (path!=null &&
                !new File(path).getName().equals(new File(after.getJSONObject("inserted").optString("file")).getName())))
                throw new IOException("未确认光驱状态");
        }finally{
            if(release>=0)execute("remove-fd",new JSONObject().put("fdset-id",release));
        }
    }
    String optical(String op,String slot,File file,String label)throws Exception {
        socket.setSoTimeout(12000);
        switch(op){
            case "list":break;
            case "add":addDrive();break;
            case "mount":if(file==null)throw new IOException();changeDisc(slot,file,label);break;
            case "eject":changeDisc(slot,null,"");break;
            case "remove":
                if(!session.extraDiscNames.containsKey(slot))throw new IOException("光驱不存在");
                changeDisc(slot,null,"");
                execute("device_del",new JSONObject().put("id","dev"+slot));
                for(int i=0;i<40 && discInfo(slot)!=null;i++)Thread.sleep(50);
                if(discInfo(slot)!=null)throw new IOException("光驱仍被占用");
                session.extraDiscNames.remove(slot);session.extraDiscSets.remove(slot);break;
            default:throw new IOException();
        }
        JSONArray drives=new JSONArray(),blocks=(JSONArray)execute("query-block",null);
        for(int i=0;i<blocks.length();i++){
            JSONObject block=blocks.getJSONObject(i);String key=block.optString("device");
            String name="cd0".equals(key)?session.primaryLabel:session.extraDiscNames.get(key);
            if(name!=null)drives.put(new JSONObject().put("slot",key).put("name",block.has("inserted")?name:""));
        }
        return drives.toString();
    }
    private boolean running()throws Exception {
        return ((JSONObject)execute("query-status",null)).getBoolean("running");
    }
    private List<JSONObject> list() throws Exception {
        disks.clear();
        List<JSONObject> saved=new ArrayList<>();
        JSONArray media=new JSONArray();
        JSONArray blocks=(JSONArray)execute("query-block",null);
        for(int i=0;i<blocks.length();i++) {
            JSONObject block=blocks.getJSONObject(i), d=block.optJSONObject("inserted");
            if(block.optBoolean("removable"))media.put(d==null?"":session.discIdentity!=null&&"cd0".equals(block.optString("device"))?session.discIdentity:d.optString("file"));
            if(d==null || d.getBoolean("ro"))continue;
            if(!"qcow2".equals(d.optString("drv")))return null;
            Set<String> names=new HashSet<>();
            disks.add(names);
            JSONArray items=d.getJSONObject("image").optJSONArray("snapshots");
            for(int j=0;items!=null && j<items.length();j++){
                JSONObject item=items.getJSONObject(j);
                String name=item.getString("name");
                names.add(name);
                if(item.optLong("vm-state-size")>0 && name.matches("sanaka-[0-9a-f]{16}-[0-9]{13}"))saved.add(item);
            }
        }
        if(disks.isEmpty())return null;
        prefix="sanaka-"+digest(key+media+disks.size())+"-";
        List<JSONObject> complete=new ArrayList<>();
        for(JSONObject item:saved){
            String tag=item.getString("name");
            if(disks.stream().allMatch(names->names.contains(tag)))complete.add(new JSONObject()
                .put("tag",tag).put("compatible",tag.startsWith(prefix)).put("time",item.getLong("date-sec")*1000));
        }
        complete.sort((a,b)->b.optString("tag").compareTo(a.optString("tag")));
        return complete;
    }
    static String error(String code){return "{\"ok\":false,\"error\":\""+code+"\"}";}
    String run(String op,String requested)throws Exception {
        if(temporary)return error("disk");
        if(!running())return error("offline");
        List<JSONObject> items=list();
        if(items==null)return error("disk");
        if(!op.equals("list")){
            String command,tag;
            if(op.equals("save")){
                command="savevm";
                tag=prefix+System.currentTimeMillis();
                for(Set<String> names:disks)if(names.contains(tag))return error("busy");
            } else {
                if(!op.equals("load") && !op.equals("delete"))return error("failed");
                if(items.stream().noneMatch(item->requested.equals(item.optString("tag")) &&
                    (op.equals("delete") || item.optBoolean("compatible"))))return error("changed");
                command=op.equals("load")?"loadvm":"delvm";
                tag=requested;
            }
            String result=(String)execute("human-monitor-command",new JSONObject().put("command-line",command+" "+tag));
            result=result.replace("audio: Can not open `adc' (no host audio driver)","").trim();
            if(!result.isEmpty()){
                Log.w("Sanaka",command+": "+result);
                return error(result.toLowerCase(Locale.ROOT).contains("no space left")?"space":"failed");
            }
            if(op.equals("load") && !running())return error("failed");
            items=list();
            if(items==null || items.stream().anyMatch(i->tag.equals(i.optString("tag")))==op.equals("delete"))return error("failed");
        }
        return new JSONObject().put("ok",true).put("items",new JSONArray(items)).toString();
    }
}
