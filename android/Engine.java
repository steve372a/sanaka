package com.sanakaprix.sanaka;

import android.content.Context;
import android.content.SharedPreferences;
import android.system.Os;
import java.io.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Binaries run from the APK native library directory. The viewer uses a private Unix socket. */
final class Engine {
    final File home, firmware, lib, links, screen, log;
    final SharedPreferences prefs;
    final Documents documents;
    private final Context context;

    Engine(Context c,String id) {
        if(!id.matches("mobile|machine-[a-zA-Z0-9-]{1,50}")) throw new IllegalArgumentException("无法识别虚拟机");
        context = c.getApplicationContext();
        home = id.equals("mobile") ? c.getFilesDir() : new File(c.getFilesDir(),id);
        home.mkdirs();
        firmware = new File(home,"bios");
        lib = new File(c.getApplicationInfo().nativeLibraryDir);
        links = new File(home,"sonames");
        screen = new File(c.getFilesDir(),"screen.sock");
        log = new File(home,"qemu.log");
        prefs = c.getSharedPreferences(id.equals("mobile")?"vm":id,0);
        documents=new Documents(context,prefs);
    }

    void prepareLinks() throws Exception {
        firmware.mkdirs();
        links.mkdirs();
        // APK extraction requires a .so suffix. Keep versioned ELF SONAMEs intact.
        for (File f : Objects.requireNonNull(lib.listFiles())) {
            String name = f.getName();
            if (name.contains(".so.") && name.endsWith(".so")) {
                File alias = new File(links,name.substring(0,name.length()-3));
                alias.delete();
                Os.symlink(f.getAbsolutePath(),alias.getAbsolutePath());
            }
        }
    }

    static final String X86_64="qemu-system-x86_64";
    private static final String VMVGA_PREFIX="vmvga,3d=on,vgpu=9,vgamem_mb=";
    static final String VMVGA=VMVGA_PREFIX+"128";
    static boolean isVmvgaDevice(String device){
        return device.startsWith(VMVGA_PREFIX) && device.substring(VMVGA_PREFIX.length()).matches("16|32|64|128|256|512");
    }
    boolean hasVmvga(){
        return new File(lib,"lib"+X86_64+".so").canExecute()
            && (new File(lib,"libdxvk_d3d9.so").isFile() || new File(lib,"libsanakagl.so").isFile());
    }
    static boolean usesVmvga(List<String> args){
        for(int i=0;i+1<args.size();i++)if(args.get(i).equals("-device") && isVmvgaDevice(args.get(i+1)))return true;
        return false;
    }
    private String systemBinary(String arch)throws IOException {
        if(arch==null || !arch.matches("x86_64|i386|aarch64|arm|riscv64|ppc|ppc64"))throw new IOException("请选择支持的来宾架构");
        String name="qemu-system-"+arch;
        if(!new File(lib,"lib"+name+".so").canExecute())throw new IOException("安装包缺少 "+arch+" 运行组件，请重新安装完整版");
        return name;
    }
    static String varsFile(String arch){
        return arch.matches("x86_64|i386")?"uefi-vars.fd":"uefi-"+arch+"-vars.fd";
    }
    static String codeFile(String arch){
        return "edk2-"+(arch.equals("riscv64")?"riscv":arch)+"-code.fd";
    }
    private static String varsTemplate(String arch){
        return "edk2-"+(arch.matches("x86_64|i386")?"i386":arch.equals("riscv64")?"riscv":"arm")+"-vars.fd";
    }
    private void extract(String asset,File dest)throws IOException {
        File temp=File.createTempFile("sanaka-",".tmp",dest.getParentFile());
        try{
            try(InputStream in=context.getAssets().open(asset)){
                java.nio.file.Files.copy(in,temp.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
            java.nio.file.Files.move(temp.toPath(),dest.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        }finally{temp.delete();}
    }
    // Only immutable APK assets go through this cache. UEFI variables belong to the guest.
    void packagedAsset(String asset,File dest)throws IOException {
        String key="asset:"+asset;
        long revision=new File(context.getApplicationInfo().sourceDir).lastModified();
        if(revision>0 && dest.isFile() && dest.length()>0 && prefs.getLong(key,0)==revision)return;
        extract(asset,dest);
        prefs.edit().putLong(key,revision).apply();
    }
    void prepareTools(String image)throws IOException {
        if(!image.equals("sanaka-tools.iso") && !image.equals("sanaka-tools-linux.iso"))throw new IOException("无法识别增强功能镜像");
        packagedAsset(image,new File(firmware,image));
    }
    void prepare(String arch,List<String> args) throws Exception {
        prepareLinks();
        new File(firmware,"keymaps").mkdirs();
        for(String name:context.getAssets().list("bios")){
            if(name.startsWith("bios-sanaka-") && !args.contains("bios/"+name))continue;
            if(name.endsWith(".efi") && !args.contains("bios/"+name))continue;
            if(name.startsWith("edk2-") && !args.contains("if=pflash,format=raw,readonly=on,file=bios/"+name))continue;
            if(name.startsWith("opensbi-") && !arch.equals("riscv64"))continue;
            if(name.matches("openbios-ppc|slof.bin|skiboot.lid|pnv-pnor.bin|qemu_vga.ndrv|vof.*|u-boot.*|pegasos.*") && !arch.startsWith("ppc"))continue;
            if(name.matches("bios.*[.]bin|kvmvapic.bin|linuxboot_dma.bin|multiboot_dma.bin|pvh.bin") && !arch.matches("x86_64|i386"))continue;
            packagedAsset("bios/"+name,new File(firmware,name.equals("en-us")?"keymaps/en-us":name));
        }
        File vars=new File(home,varsFile(arch));
        if(!vars.exists() && args.contains("if=pflash,format=raw,file="+vars.getName())){
            extract("bios/"+varsTemplate(arch),vars);
        }
    }

    Process start(String binary, List<String> args, File output) throws IOException {
        return start(binary,args,output,null);
    }
    Process start(String binary, List<String> args, File output,android.net.Uri source) throws IOException {
        List<String> cmd = new ArrayList<>();
        cmd.add(new File(lib,"lib"+binary+".so").getAbsolutePath());
        List<android.net.Uri> sources=new ArrayList<>();List<Boolean> writes=new ArrayList<>();
        boolean tool=binary.equals("qemu-img");
        if(tool){
            for(String arg:args){
                android.net.Uri selected=arg.equals("@document")?source:arg.matches(DISK)?documents.uri(arg):null;
                if(selected==null){cmd.add(arg);continue;}
                if(!sources.isEmpty())throw new IOException("只能选择一个源镜像");
                sources.add(selected);writes.add(args.get(0).equals("resize"));
                // The x86 development emulator ships the stock qemu-img.
                cmd.add(android.os.Build.SUPPORTED_ABIS[0].equals("x86_64")?"/proc/self/fd/64":"/dev/fdset/64");
            }
        }else{
            if(source!=null){
                Collections.addAll(cmd,"-add-fd","fd=64,set=64","-add-fd","fd=65,set=64");
                sources.add(source);writes.add(false);sources.add(source);writes.add(true);
            }
            List<String> drives=new ArrayList<>(args);
            for(int i=1;i<args.size();i++)if(args.get(i-1).equals("-drive")){
                String arg=args.get(i);int at=arg.indexOf("file=");if(at<0)continue;
                String name=arg.substring(at+5).split(",",2)[0];
                android.net.Uri selected=documents.uri(name);if(selected==null)continue;
                if(sources.contains(selected))throw new IOException("同一镜像不能重复挂载");
                boolean write=!arg.contains("readonly=on")&&!args.contains("-snapshot");
                int id=64+sources.size();
                Collections.addAll(cmd,"-add-fd","fd="+id+",set="+id);
                sources.add(selected);writes.add(false);
                if(write){Collections.addAll(cmd,"-add-fd","fd="+(id+1)+",set="+id);sources.add(selected);writes.add(true);}
                drives.set(i,arg.replace("file="+name,"file=/dev/fdset/"+id));
                if(name.matches(ISO)&&snapshots!=null){snapshots.discSet=id;snapshots.discIdentity=selected.toString();}
            }
            cmd.addAll(drives);
        }
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(home);
        if(output==null)pb.redirectError(new File(home,"maintenance.log")); // stdout is private QMP
        else pb.redirectErrorStream(true).redirectOutput(output);
        Map<String,String> env = pb.environment();
        if(cores!=null && output==log && binary.startsWith("qemu-system-")){
            cores.configure(env);
            if(binary.equals(X86_64) || binary.equals("qemu-system-i386")){
                env.put("SANAKA_HOT_TB","1");
                env.put("SANAKA_HOT_FILE",new File(home,binary+"-hot-v2.bin").getPath());
            }
        }
        env.put("LD_LIBRARY_PATH", lib + ":" + links);
        env.remove("SANAKA_RENDERER");
        if(openGL && binary.equals(X86_64) && usesVmvga(args)) env.put("SANAKA_RENDERER","opengl");
        if (binary.startsWith("qemu-system-") && args.contains("-bios") &&
            !args.contains("-incoming") && !args.contains("-loadvm") &&
            args.stream().anyMatch(arg -> arg.startsWith("order=c"))) {
            for (String arg : args) {
                if (arg.matches("name=opt/sanaka/hold,string=[258]")) {
                    env.put("SANAKA_BOOT_MS", arg.substring(arg.length()-1) + "000");
                    env.put("SANAKA_BOOT_FILE", new File(home,"boot-ranges.bin").getPath());
                }
            }
        }
        if(binary.equals(X86_64) || binary.equals("sanaka-gpu-check") || binary.equals("sanaka-renderer-probe")){
            env.put("DXVK_LOG_LEVEL","warn");
            env.put("DXVK_STATE_CACHE_PATH",context.getCacheDir().toString());
        }
        env.put("HOME",home.toString());
        env.put("TMPDIR",context.getCacheDir().toString());
        env.put("XDG_CACHE_HOME",context.getCacheDir().toString());
        return documents.launch(pb,lib,sources,writes);
    }

    String tool(String binary, String... args) throws Exception {
        return toolSource(null,binary,args);
    }
    String toolSource(android.net.Uri source,String binary,String... args)throws Exception{
        File result = new File(home,"tool.log");
        Process p = start(binary,Arrays.asList(args),result,source);
        if (!p.waitFor(30,TimeUnit.MINUTES)) {
            p.destroyForcibly().waitFor();
            throw new IOException("操作超时");
        }
        String message = tail(result);
        if (p.exitValue()!=0) throw new IOException(message.isEmpty()?"QEMU 返回 "+p.exitValue():message);
        return message;
    }

    static String tail(File file) {
        try (RandomAccessFile f = new RandomAccessFile(file,"r")) {
            byte[] bytes = new byte[(int)Math.min(4096,f.length())];
            f.seek(f.length()-bytes.length);
            f.readFully(bytes);
            return new String(bytes,"UTF-8").trim();
        } catch (IOException e) { return ""; }
    }

    File disk() { return new File(home,prefs.getString("activeDisk",prefs.getString("disk","disk.qcow2"))); }
    File iso() { return new File(home,prefs.getString("activeIso","install.iso")); }

    static final String FORMAT="(qcow2|raw|qed|qcow|vmdk|vpc|vdi)";
    static final String DISK="disk(-(ref-)?[a-f0-9-]+)?\\."+FORMAT;
    static final String ISO="(install|cd-(ref-)?[a-f0-9-]+)\\.iso";
    static final String FW="fw-[a-f0-9-]+\\.fd";
    File media(String ref,String pattern)throws IOException {
        String name=ref.split("/",2)[0];
        File file=new File(home,name);
        if(!name.matches(pattern)||(!file.isFile()&&!documents.linked(file)))throw new IOException("镜像或固件不可用，请重新选择");
        return file;
    }

    private static boolean supportsMachine(String arch,String machine){
        if(!machine.matches("[a-zA-Z0-9][a-zA-Z0-9_.-]*(,[a-zA-Z0-9_.-]+=[a-zA-Z0-9_.-]+)*"))return false;
        String board=machine.split(",",2)[0];
        switch(arch){
            case "x86_64":case "i386":return board.matches("pc|q35|pc-(q35|i440fx)-[0-9.]+");
            case "aarch64":case "arm":return board.matches("virt(-[0-9.]+)?|sbsa-ref|raspi[0-4][a-z]*|imx8mp-evk|xlnx-zcu102|vexpress-a(15|9)|realview-[a-z0-9-]+|versatile(ab|pb)|integratorcp|cubieboard|orangepi-pc|sabrelite|mcimx7d-sabre|mcimx6ul-evk|imx25-pdk|mps[23]-an[0-9]+");
            case "riscv64":return board.matches("virt|spike|sifive_[ue]|microchip-icicle-kit");
            case "ppc":return board.matches("mac99|g3beige|pegasos[12]|sam460ex|40p");
            case "ppc64":return board.matches("pseries(-[0-9.]+)?|powernv(8|9|10|10-rainier)|mac99|g3beige");
            default:return false;
        }
    }

    static final String AUDIO = "wav,id=audio0,path=audio.pipe,out.frequency=48000,timer-period=5000";

    // Keep host files, process I/O and the display socket under native control.
    ArrayList<String> validate(String arch,org.json.JSONArray input)throws Exception {
        systemBinary(arch);
        ArrayList<String> args=new ArrayList<>();
        Set<String> mounted=new HashSet<>();
        for(int i=0;i<input.length();i++){
            String flag=input.getString(i);
            args.add(flag);
            if(flag.matches("-usb|-no-reboot|-no-shutdown|-no-hpet|-no-acpi|-nodefaults|-snapshot|-no-fd-bootchk"))continue;
            if(++i>=input.length())throw new IOException("高级参数缺少值");
            String v=input.getString(i);
            boolean ok=false;
            switch(flag){
                case "-name":ok=true;break;
                case "-fw_cfg":
                    ok=arch.matches("x86_64|i386") && v.length()<=1320 &&
                        v.matches("name=opt/sanaka/(hold,string=[258]|speed,string=[012]|info,string=1[SVG](?::(?:[0-9a-f]{4}){0,40}){8})");
                    break;
                case "-bios":
                    ok=arch.matches("x86_64|i386") && v.matches("bios/bios-sanaka-(chn|eng)[.]bin");
                    break;
                case "-kernel":
                    ok=arch.matches("x86_64|i386") && v.matches("bios/sanaka-"+arch+"-(chn|eng)[.]efi")
                        && args.contains("if=pflash,format=raw,readonly=on,file=bios/"+codeFile(arch));
                    break;
                case "-m":
                    int ram=Integer.parseInt(v);
                    android.app.ActivityManager.MemoryInfo mem=new android.app.ActivityManager.MemoryInfo();
                    context.getSystemService(android.app.ActivityManager.class).getMemoryInfo(mem);
                    if(ram<64||ram>(mem.totalMem>>20))throw new IOException("虚拟机内存超出手机物理内存范围");
                    ok=true;break;
                case "-smp":ok=v.matches("[1-9]|[1-5][0-9]|6[0-4]");break;
                case "-monitor":ok=v.equals("stdio");break;
                case "-vnc":ok=v.equals("unix:screen.sock");v="unix:"+screen;break;
                case "-display":case "-nic":ok=v.equals("none");break;
                case "-machine":
                    if(!supportsMachine(arch,v))throw new IOException("机器类型与 "+arch+" 架构不匹配，请检查硬件设置");
                    ok=true;
                    break;
                case "-accel":
                    ok=v.matches("tcg(,thread=(multi|single))?(,tb-size=(128|256|512|768|1024|1536|2048))?");
                    if(ok && !v.contains("tb-size=")){
                        android.app.ActivityManager.MemoryInfo info=new android.app.ActivityManager.MemoryInfo();
                        context.getSystemService(android.app.ActivityManager.class).getMemoryInfo(info);
                        long free=(info.availMem-info.threshold)>>20;
                        v+=",tb-size="+(free<1024?128:free<2048?256:free<4096?512:1024);
                    }
                    break;
                case "-cpu":case "-vga":case "-boot":case "-rtc":case "-global":case "-icount":
                    ok=v.matches("[a-zA-Z0-9_.,=+:-]+(?: [a-zA-Z0-9_.,=+:-]+)*");break;
                case "-device":ok=(isVmvgaDevice(v) && arch.matches("x86_64|i386") && hasVmvga()) || v.matches("(intel-hda|hda-duplex|virtio-sound-pci|AC97|sb16|usb-tablet|usb-mouse|usb-kbd|usb-ehci|qemu-xhci|virtio-gpu-pci|virtio-vga|ide-cd|ide-hd|scsi-hd|scsi-cd|virtio-blk-pci|mptsas1068|spapr-vscsi|virtio-scsi-pci|ich9-ahci|pcnet|e1000e?|rtl8139|virtio-net-pci|ne2k_pci|vmxnet3|floppy)(,[a-zA-Z0-9_.,=+:-]+)?");break;
                case "-netdev":ok=v.matches("user,id=net0(,hostfwd=(tcp|udp):127\\.0\\.0\\.1:[0-9]+-[0-9.]*:[0-9]+)*");break;
                case "-drive":
                    if(v.equals("if=pflash,format=raw,readonly=on,file=bios/"+codeFile(arch)) ||
                       v.equals("if=pflash,format=raw,file="+varsFile(arch)))ok=!arch.startsWith("ppc");
                    else if(v.startsWith("if=pflash,")){
                        ok=v.matches("if=pflash,format=raw,(readonly=on,)?file="+FW);
                        if(ok)media(v.substring(v.indexOf("file=")+5),FW);
                    }else if(v.startsWith("if=none,id=cd0,media=cdrom,readonly=on,file=")){
                        String name=v.substring(v.indexOf("file=")+5);
                        if(!name.isEmpty())media(name,ISO);
                        ok=name.isEmpty()||name.matches(ISO);
                    }else if(v.matches("file="+DISK+",format="+FORMAT+",id=drive[0-9]+,if=none(,readonly=on)?")){
                        String name=v.substring(5,v.indexOf(','));media(name,DISK);
                        if(!mounted.add(name))throw new IOException("同一块硬盘不能重复挂载");
                        ok=v.contains(",format="+name.substring(name.lastIndexOf('.')+1)+",");
                    }
                    break;
                case "-audiodev":ok=v.equals(AUDIO);break;
            }
            if(!ok||v.indexOf('\0')>=0||v.length()>4096)throw new IOException("当前手机运行包不支持此设备或高级参数，请检查配置");
            args.add(v);
        }
        return args;
    }

    VmSnapshots.Session snapshots;
    CoreAllocation cores;
    private GuestAudio audio;
    RemotePcm remoteAudio(){return audio==null?null:audio.remote;}
    void closeAudio(){if(audio!=null)audio.close();}
    private boolean openGL;
    private long measureRenderer(String renderer) throws InterruptedException {
        File output=new File(home,"renderer-"+renderer+".log");
        Process probe=null;
        try {
            probe=start("sanaka-renderer-probe",Collections.singletonList(renderer),output);
            if(probe.waitFor(5,TimeUnit.SECONDS) && probe.exitValue()==0){
                for(String line:tail(output).split("\n")){
                    if(line.matches("SANAKA_TIME_NS [1-9][0-9]*"))return Long.parseLong(line.split(" ")[1]);
                }
            }
        } catch(IOException|NumberFormatException ex){
            android.util.Log.w("Sanaka","Renderer probe failed: "+renderer,ex);
        } finally {
            if(probe!=null && probe.isAlive())probe.destroyForcibly();
        }
        return Long.MAX_VALUE;
    }
    private boolean selectOpenGL() throws IOException,InterruptedException {
        long vulkan=measureRenderer("default"),gl=measureRenderer("opengl");
        if(vulkan==Long.MAX_VALUE && gl==Long.MAX_VALUE)
            throw new IOException("未检测到可用的 3D 渲染器，请检查显卡驱动或手动选择渲染器。");
        android.util.Log.i("Sanaka","3D auto: Vulkan="+vulkan+" ns, OpenGL="+gl+" ns, selected="+(gl<vulkan?"OpenGL":"Vulkan"));
        return gl<vulkan;
    }
    Process launch(String arch,ArrayList<String> args,boolean requestGL,boolean auto) throws Exception {
        openGL=requestGL && usesVmvga(args);
        String binary=systemBinary(usesVmvga(args)?"x86_64":arch);
        if(usesVmvga(args)){
            if(!arch.matches("x86_64|i386")||!hasVmvga())throw new IOException("此设备无法启用 VMware SVGA 3D，请选择标准 VGA");
        }
        prepare(arch,args);
        if(usesVmvga(args)){
            if(auto)openGL=selectOpenGL();
            // Resolve Auto before the firmware reads its startup snapshot.
            String prefix="name=opt/sanaka/info,string=1";
            for(int i=1;i<args.size();i++)if(args.get(i-1).equals("-fw_cfg") && args.get(i).startsWith(prefix))
                args.set(i,prefix+(openGL?"G":"V")+args.get(i).substring(prefix.length()+1));
            if(!new File(lib,openGL?"libsanakagl.so":"libdxvk_d3d9.so").isFile())throw new IOException("缺少所选渲染器，请重新安装完整版");
        }
        screen.delete();
        snapshots=new VmSnapshots.Session(this,args);
        if(("i386".equals(arch)||"x86_64".equals(arch))&&!args.contains("-serial")){
            File channel=new File(screen.getParentFile(),"live.sock");
            if(!channel.exists()||channel.delete()){
                snapshots.live=channel;
                Collections.addAll(args,"-serial","unix:"+channel+",server=on,wait=off");
            }
        }
        if(snapshots.biosAddress!=null) Collections.addAll(args,
            "-chardev","ringbuf,id=snmenu,size=256","-device","isa-debugcon,iobase=0x50c,readback=0x53,chardev=snmenu",
            "-qmp","unix:"+snapshots.biosAddress+",server=on,wait=off");
        args.add("-qmp");args.add("unix:"+snapshots.address+",server=on,wait=off");
        if(args.contains(AUDIO))audio=new GuestAudio(home);
        cores=new CoreAllocation(context,VmService.machineId);
        args.add(0,firmware.toString());args.add(0,"-L");
        return start(binary,args,log);
    }
}
