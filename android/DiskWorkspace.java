package com.sanakaprix.sanaka;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.system.Os;
import org.json.JSONObject;
import java.io.*;
import java.util.*;

final class DiskWorkspace {
    static final int PAYLOAD=4<<20;
    private DiskSession session;
    void close(){if(session!=null){session.close();session=null;}}
    private static void stream(InputStream in,OutputStream out,long size,String stage,DiskSession.Progress report)throws IOException{
        byte[] buf=new byte[1<<20];long done=0;int last=0;
        report.update(stage,0);
        for(int n;(n=in.read(buf))!=-1;){
            out.write(buf,0,n);done+=n;
            int pct=size>0?(int)(done*100/size):0;
            if(pct>last){report.update(stage,Math.min(pct,100));last=pct;}
        }
        if(size>=0 && done!=size)throw new IOException("文件长度发生变化，请重试");
    }
    String run(Context ctx, Engine engine, Media media, JSONObject data, Uri uri,DiskSession.Progress report)throws Exception{
        report.update("check",4);
        JSONObject r=data.getJSONObject("request");
        String op=r.getString("op");
        File disk=engine.media(data.getString("disk"),Engine.DISK);
        Uri document=engine.documents.uri(disk.getName());
        if(document!=null&&document.equals(uri)&&op.startsWith("export"))throw new IOException("请选择其他导出位置");
        if(VmService.busy)throw new IOException("请先关闭虚拟机");
        if(op.equals("exportImage")){
            try(InputStream in=engine.documents.input(disk);OutputStream out=ctx.getContentResolver().openOutputStream(uri,"wt")){
                if(out==null)throw new IOException("无法写入文件");
                stream(in,out,engine.documents.length(disk),"saveimage",report);
            }
            return "{\"ok\":true}";
        }
        if(op.equals("trash")){
            if(document!=null){close();engine.documents.forget(disk);return "{\"ok\":true}";}
            if(!disk.delete())throw new IOException("无法删除镜像");
            engine.prefs.edit().remove(disk.getName()).apply();return "{\"ok\":true}";
        }
        if(!op.matches("inspect|list|create|resize|format|delete|mkdir|rename|remove|import|export"))throw new IOException("不支持此操作");
        boolean write=!op.matches("inspect|list|export");
        engine.prepareLinks();
        for(String asset:new String[]{"disk/linux","disk/initrd"})
            engine.packagedAsset(asset,new File(engine.firmware,new File(asset).getName()));
        JSONObject info=new JSONObject(engine.tool("qemu-img","info","--output=json",disk.getName()));
        String fmt=info.getString("format");
        if(!fmt.matches(Engine.FORMAT)||info.has("backing-filename")||info.optBoolean("encrypted")||info.toString().contains("\"data-file\""))throw new IOException("只支持独立的未加密镜像");
        if(write && (info.has("snapshots") || fmt.equals("vmdk")&&!info.toString().contains("monolithicSparse")))throw new IOException("请先导出为无快照的独立镜像");
        File exchange=new File(engine.home,"workspace.buffer"),work=new File(engine.home,"workspace.part");
        long modified=disk.lastModified(),original=disk.length();
        ContentResolver provider=ctx.getContentResolver();
        try{
            boolean stage=write&&document==null;
            if(stage){
                report.update("copy",0);
                if(fmt.equals("raw"))engine.tool("qemu-img","convert","-f","raw","-O","raw",disk.getName(),work.getName());
                else try(InputStream in=new FileInputStream(disk);OutputStream out=new FileOutputStream(work)){
                    stream(in,out,original,"copy",report);
                }
            }
            try(RandomAccessFile f=new RandomAccessFile(exchange,"rw")){
                f.setLength(0);f.setLength(PAYLOAD);
                if(op.equals("import")){
                    long expected=-1;
                    try(Cursor c=provider.query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
                        if(c==null||!c.moveToFirst())throw new IOException("无法读取文件名");r.put("name",c.getString(0));
                        if(!c.isNull(1))expected=c.getLong(1);
                    }
                    if(expected>info.getLong("virtual-size"))throw new IOException("文件超出磁盘容量");
                    try(InputStream in=provider.openInputStream(uri);OutputStream dest=new FileOutputStream(exchange,true)){
                        if(in==null)throw new IOException("无法打开文件");
                        stream(in,dest,expected,"readfile",report);
                        r.put("bytes",f.length()-PAYLOAD);
                    }
                }
                long bytes=r.optLong("bytes",0);
                if(bytes<0||bytes>info.getLong("virtual-size"))throw new IOException("文件大小无效");
                f.setLength(PAYLOAD+((bytes+511)/512)*512);
                byte[] json=r.toString().getBytes("UTF-8");if(json.length>=65536)throw new IOException("路径过长");f.seek(0);f.write(json);
            }
            if(session==null||!session.usable(engine)||!Objects.equals(session.document,document)){close();session=new DiskSession(engine,document);}
            try{session.transaction(stage?work:disk,fmt,!write,exchange,report);}
            catch(Exception e){close();throw e;}
            JSONObject result;
            try(RandomAccessFile f=new RandomAccessFile(exchange,"r")){
                byte[] buffer=new byte[PAYLOAD];f.readFully(buffer);int n=0;while(n<PAYLOAD && buffer[n]!=10)n++;
                if(n==PAYLOAD)throw new IOException("无法读取磁盘，请检查镜像格式");
                result=new JSONObject(new String(buffer,0,n,"UTF-8"));
                if(!result.optBoolean("ok"))return result.toString();
                if(op.equals("export")){
                    try(OutputStream out=provider.openOutputStream(uri,"wt")){
                        if(out==null)throw new IOException("无法写入文件");
                        long size=r.getLong("bytes");int last=0;report.update("savefile",0);
                        for(long left=size;left>0;){
                            int len=(int)Math.min(buffer.length,left);f.readFully(buffer,0,len);out.write(buffer,0,len);left-=len;
                            int pct=(int)((size-left)*100/size);if(pct>last){report.update("savefile",pct);last=pct;}
                        }
                    }
                }
            }
            if(stage){
                JSONObject after=new JSONObject(engine.tool("qemu-img","info","--output=json",work.getName()));
                if(VmService.busy||original!=disk.length()||modified!=disk.lastModified()||!fmt.equals(after.getString("format"))||after.getLong("virtual-size")!=info.getLong("virtual-size"))throw new IOException("磁盘已变化，未应用修改");
                Os.rename(work.toString(),disk.toString());
            }
            return result.toString();
        }finally{exchange.delete();work.delete();}
    }
}
