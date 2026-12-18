package com.sanakaprix.sanaka;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.system.Os;
import org.json.*;
import java.io.*;
import java.util.*;

final class Media {
    interface Progress { void show(String text); }
    static final int ISO=21, DISK=22, EXPORT=23, FIRMWARE=24, TEMPLATE=25;
    private final Engine engine;
    private final ContentResolver resolver;
    private final Progress progress;
    String result="";
    Media(Context context,Engine engine,Progress progress){
        this.engine=engine;
        resolver=context.getContentResolver();
        this.progress=progress;
    }
    static String size(long bytes){
        return bytes>=(1L<<30)?String.format(Locale.US,"%.1f GB",bytes/1073741824.0):Math.max(1,bytes>>20)+" MB";
    }
    private void copy(InputStream in,OutputStream out,long length,String title)throws IOException{
        byte[] buffer=new byte[1024*1024];
        long done=0,last=0;
        for(int count;(count=in.read(buffer))!=-1;){
            out.write(buffer,0,count);done+=count;
            if(done-last>=8388608){
                progress.show(title+"  ·  "+size(done)+(length>0?" / "+size(length):""));last=done;
            }
        }
        if(done==0 || (length>0 && done!=length)) throw new IOException("文件长度不符，请重新选择");
    }
    void export(Uri uri,File source)throws Exception{
            if(uri.equals(engine.documents.uri(source.getName())))throw new IOException("请选择其他导出位置");
            try(InputStream in=engine.documents.input(source); OutputStream out=resolver.openOutputStream(uri,"wt")){
                if(out==null)throw new IOException("无法写入目标目录");
                copy(in,out,engine.documents.length(source),"正在导出");
            }
    }
    void transfer(int kind,Uri uri,boolean temporary)throws Exception{
        if(kind==TEMPLATE){
            try(InputStream in=resolver.openInputStream(uri);ByteArrayOutputStream content=new ByteArrayOutputStream()){
                if(in==null)throw new IOException("无法打开模板");
                byte[] chunk=new byte[8192];
                for(int n;(n=in.read(chunk))!=-1;){
                    if(content.size()+n>1048576)throw new IOException("模板文件过大，请选择有效的虚拟机模板");
                    content.write(chunk,0,n);
                }
                result=content.toString("UTF-8");
                if(result.trim().isEmpty())throw new IOException("模板文件为空");
            }
            return;
        }
        String name=kind==ISO?"安装光盘":"系统盘";long size=-1;
        try(Cursor c=resolver.query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(c!=null && c.moveToFirst()){
                if(!c.isNull(0))name=c.getString(0);
                if(!c.isNull(1))size=c.getLong(1);
            }
        }
        name=name.replace('/','_').replace('\\','_');
        if(kind==ISO){
            try(android.os.ParcelFileDescriptor p=engine.documents.open(uri,false)){
                byte[] magic=new byte[5];
                if(Os.pread(p.getFileDescriptor(),magic,0,5,32769)!=5||!Arrays.asList("CD001","BEA01").contains(new String(magic,"US-ASCII")))
                    throw new IOException("请选择 ISO 或 IMG 格式的光盘镜像");
            }
            result=engine.documents.remember("cd-ref-"+UUID.randomUUID()+".iso",uri,name,temporary);return;
        }
        if(kind==DISK){
            engine.prepareLinks();
            try(android.os.ParcelFileDescriptor writable=engine.documents.open(uri,true)){}
            JSONObject info=new JSONObject(engine.toolSource(uri,"qemu-img","info","--output=json","@document"));
            String format=info.getString("format");
            if(!format.matches(Engine.FORMAT)||(format.equals("raw")&&!name.toLowerCase(Locale.US).matches(".*\\.(img|raw)")))
                throw new IOException("请选择受支持的独立磁盘镜像");
            if(info.has("backing-filename")||info.optBoolean("encrypted")||info.toString().contains("\"data-file\"")||
                (format.equals("vmdk")&&!info.toString().contains("monolithicSparse")))throw new IOException("请使用独立、未加密的完整磁盘");
            result=engine.documents.remember("disk-ref-"+UUID.randomUUID()+"."+format,uri,name,false);return;
        }
        if(kind!=FIRMWARE||size>64L*1024*1024)throw new IOException("请选择有效的固件文件");
        if(size>engine.home.getUsableSpace()-268435456)throw new IOException("手机可用存储空间不足");
        File tmp=new File(engine.home,"import.part");
        try{
            try(InputStream in=resolver.openInputStream(uri); FileOutputStream out=new FileOutputStream(tmp)){
                if(in==null)throw new IOException("无法打开镜像");
                copy(in,out,size,"正在导入");out.getFD().sync();
            }
            if(tmp.length()>64L*1024*1024)throw new IOException("固件过大，请选择 UEFI 固件文件");
            File next=new File(engine.home,"fw-"+UUID.randomUUID()+".fd");
            Os.rename(tmp.toString(),next.toString());
            result=next.getName()+"/"+name;
        }finally{tmp.delete();}
    }
    private String installDisk(File tmp,String name,String format)throws Exception{
        File next=new File(engine.home,"disk-"+UUID.randomUUID()+"."+format);
        Os.rename(tmp.toString(),next.toString());
        name=name.replace('/','_').replace('\\','_');
        if(!name.toLowerCase(Locale.US).endsWith("."+format)&&!(format.equals("raw")&&name.endsWith(".img"))
            &&!(format.equals("vpc")&&name.endsWith(".vhd")))name+="."+format;
        engine.prefs.edit().putString(next.getName(),name).apply();
        return next.getName()+"/"+name;
    }
    private JSONObject info(File f)throws Exception {
        JSONObject raw=new JSONObject(engine.tool("qemu-img","info","--output=json",f.getName()));
        return new JSONObject().put("format",raw.getString("format")).put("virtualSize",raw.getLong("virtual-size"))
            .put("actualSize",raw.optLong("actual-size",f.length()));
    }
    private long capacity(JSONObject r,String field)throws Exception {
        double size=r.getDouble(field)*(r.getString("unit").equals("GB")?1024:1)*1048576;
        if(!Double.isFinite(size)||size<512||size>(1L<<50))throw new IOException("请检查磁盘容量");
        return ((long)Math.ceil(size/512))*512;
    }
    private void cloneFiles(Context c,JSONObject req)throws Exception {
        Engine src=new Engine(c,req.getString("source"));
        JSONArray refs=req.getJSONArray("refs");
        if(new File(src.home,"uefi-vars.fd").isFile())refs.put("uefi-vars.fd");
        List<File> copied=new ArrayList<>();
        try{
            for(int i=0;i<refs.length();i++){
                String ref=refs.getString(i);
                File in=src.media(ref,Engine.DISK+"|"+Engine.ISO+"|"+Engine.FW+"|uefi-vars\\.fd");
                File out=new File(engine.home,in.getName());
                if(src.documents.linked(in)&&in.getName().matches(Engine.ISO)){
                    engine.documents.remember(in.getName(),src.documents.uri(in.getName()),src.prefs.getString(in.getName(),"安装光盘"),false);continue;
                }
                if(!out.createNewFile())throw new IOException("副本目录中已有同名文件");
                copied.add(out);
                if(src.documents.linked(in)){
                    src.prepareLinks();String format=in.getName().substring(in.getName().lastIndexOf('.')+1);
                    if(format.equals("raw"))src.tool("qemu-img","convert","-f","raw","-O","raw",in.getName(),out.getAbsolutePath());
                    else try(InputStream from=src.documents.input(in);OutputStream to=new FileOutputStream(out)){
                        copy(from,to,src.documents.length(in),"正在复制镜像");
                    }
                }else if(in.getName().endsWith(".raw")){
                    // Preserve sparse allocation on large raw disks.
                    engine.prepareLinks();
                    engine.tool("qemu-img","convert","-f","raw","-O","raw",in.toString(),out.getName());
                }else{
                    if(in.length()>engine.home.getUsableSpace()-268435456)throw new IOException("可用空间不足，无法复制镜像");
                    try(InputStream from=new FileInputStream(in);OutputStream to=new FileOutputStream(out)){
                        copy(from,to,in.length(),"正在复制镜像");
                    }
                }
                if(ref.contains("/"))engine.prefs.edit().putString(out.getName(),ref.split("/",2)[1]).apply();
            }
        }catch(Exception e){for(File f:copied)f.delete();throw e;}
    }
    void manage(Context context,JSONObject req)throws Exception {
        String action=req.getString("action");
        if(action.equals("clone")){cloneFiles(context,req);return;}
        engine.prepareLinks();
        JSONObject r=req.getJSONObject("request");
        if(action.equals("images")){
            JSONArray list=new JSONArray();
            List<File> candidates=new ArrayList<>(Arrays.asList(Objects.requireNonNull(engine.home.listFiles())));
            for(String key:engine.prefs.getAll().keySet())if(key.matches(Engine.DISK)&&engine.documents.uri(key)!=null)candidates.add(new File(engine.home,key));
            for(File f:candidates){
                if(!f.getName().matches(Engine.DISK))continue;
                String name=engine.prefs.getString(f.getName(),f.getName());
                JSONObject detail;
                try{detail=info(f);}catch(Exception e){if(engine.documents.linked(f))continue;throw e;}
                list.put(detail.put("name",name).put("path",f.getName()+"/"+name)
                    .put("size",detail.getLong("virtualSize")/1048576.0).put("unit","MB"));
            }
            result=new JSONObject().put("images",list).toString();return;
        }
        String ref=r.optString("sourcePath",r.optString("path")).replaceFirst("^/machines/[^/]+/","");
        boolean create=action.equals("create"),reclaim=action.equals("reclaim");
        File source=create?null:engine.media(ref,Engine.DISK);
        JSONObject before=create?null:info(source);
        if(action.equals("info")){result=before.toString();return;}
        JSONObject response=new JSONObject().put("ok",true);
        if(action.equals("resize")){
            long n=capacity(r,"newSize");
            if(n<=before.getLong("virtualSize"))throw new IOException("新容量必须大于当前容量");
            engine.tool("qemu-img","resize",source.getName(),String.valueOf(n));
            result=response.put("info",info(source)).put("path",ref).toString();return;
        }
        String format=create?r.getString("format"):reclaim?before.getString("format"):r.getString("targetFormat");
        if(!format.matches(Engine.FORMAT))throw new IOException("此磁盘格式不可用");
        JSONObject options=r.optJSONObject("options");
        boolean pre=options!=null&&options.optBoolean("preallocate");
        long bytes=create?capacity(r,"size"):before.getLong("virtualSize");
        if(pre && bytes>engine.home.getUsableSpace()-268435456)throw new IOException("可用空间不足，无法预分配磁盘");
        File tmp=new File(engine.home,"create.part");
        try{
            List<String> args=new ArrayList<>(Arrays.asList(create?"create":"convert",create?"-f":"-O",format));
            if(pre)Collections.addAll(args,"-o","preallocation=full");
            if(create)Collections.addAll(args,tmp.getName(),String.valueOf(bytes));
            else{
                if(options!=null&&options.optBoolean("compression"))args.add("-c");
                if(reclaim||(options!=null&&options.optBoolean("sparse")))Collections.addAll(args,"-S","4k");
                Collections.addAll(args,source.getName(),tmp.getName());
            }
            engine.tool("qemu-img",args.toArray(new String[0]));
            JSONObject after=info(tmp);
            if(!format.equals(after.getString("format"))||after.getLong("virtualSize")<bytes)throw new IOException("创建的镜像容量或格式不符");
            if(reclaim){
                long saved=before.getLong("actualSize")-after.getLong("actualSize");
                if(saved>0){
                    if(engine.documents.linked(source)){
                        // A document provider cannot offer atomic rename-over-original. Keep the original intact.
                        String base=ref.substring(ref.lastIndexOf('/')+1).replaceFirst("\\.[^.]+$","");
                        ref=installDisk(tmp,base+"-compact."+format,format);
                        response.put("compactCopy",true);
                    }else Os.rename(tmp.toString(),source.toString());
                }else after=before;
                response.put("reclaimedBytes",Math.max(0,saved));
            }else{
                String base=create?r.getString("name"):ref.substring(ref.lastIndexOf('/')+1).replaceFirst("\\.[^.]+$","");
                ref=installDisk(tmp,base+"."+(format.equals("raw")?"img":format),format);
            }
            result=response.put("path",ref).put("relativePath",ref).put("info",after).toString();
        }finally{tmp.delete();}
    }
}
