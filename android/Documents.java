package com.sanakaprix.sanaka;

import android.content.*;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.system.*;
import java.io.*;
import java.util.*;

/** Keep document grants in private preferences. Never accept a URI or FD from VM arguments. */
final class Documents {
    private static final String KEY="document:";
    private final ContentResolver resolver;
    private final SharedPreferences prefs;
    Documents(Context context,SharedPreferences p){resolver=context.getContentResolver();prefs=p;}
    Uri uri(String name){String value=prefs.getString(KEY+name,null);return value==null?null:Uri.parse(value);}
    boolean linked(File file){return uri(file.getName())!=null;}
    String remember(String name,Uri uri,String label,boolean temporary)throws IOException{
        boolean disk=name.matches(Engine.DISK);
        if(!temporary){
            try{resolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION|(disk?Intent.FLAG_GRANT_WRITE_URI_PERMISSION:0));}
            catch(SecurityException e){throw new IOException("无法保留镜像访问权限，请从系统文件管理器选择本地文件",e);}
            for(Map.Entry<String,?> entry:prefs.getAll().entrySet()){
                if(!entry.getKey().startsWith(KEY)||!uri.toString().equals(entry.getValue()))continue;
                String old=entry.getKey().substring(KEY.length());
                if(old.matches(disk?Engine.DISK:Engine.ISO)&&old.endsWith(name.substring(name.lastIndexOf('.')))){
                    name=old;label=prefs.getString(old,label);break;
                }
            }
        }
        if(!prefs.edit().putString(KEY+name,uri.toString()).putString(name,label).commit())throw new IOException("无法保存镜像引用");
        return name+"/"+label;
    }
    void forget(File f){prefs.edit().remove(KEY+f.getName()).remove(f.getName()).apply();}
    ParcelFileDescriptor open(Uri uri,boolean write)throws IOException{
        ParcelFileDescriptor fd=null;
        try{
            fd=resolver.openFileDescriptor(uri,write?"rw":"r");
            if(fd==null||fd.getStatSize()<=0||Os.lseek(fd.getFileDescriptor(),0,OsConstants.SEEK_SET)!=0)throw new IOException();
            int mode=Os.fcntlInt(fd.getFileDescriptor(),OsConstants.F_GETFL,0)&OsConstants.O_ACCMODE;
            if(write?mode!=OsConstants.O_RDWR:mode!=OsConstants.O_RDONLY)throw new IOException();
            return fd;
        }catch(Exception e){
            if(fd!=null)fd.close();
            throw new IOException(write?"无法直接读写硬盘，请选择允许读写的本地文件":"无法直接读取镜像，请检查文件位置和授权，或选择本地文件",e);
        }
    }
    InputStream input(File f)throws IOException{
        return linked(f)?new ParcelFileDescriptor.AutoCloseInputStream(open(uri(f.getName()),false)):new FileInputStream(f);
    }
    long length(File f)throws IOException{
        if(!linked(f))return f.length();
        try(ParcelFileDescriptor p=open(uri(f.getName()),false)){return p.getStatSize();}
    }
    // ProcessBuilder closes inherited descriptors. Pass them to our child via SCM_RIGHTS.
    Process launch(ProcessBuilder pb,File lib,List<Uri> sources,List<Boolean> writes)throws IOException{
        if(sources.isEmpty())return pb.start();
        if(sources.size()>48)throw new IOException("同时打开的外部镜像过多");
        String socket="sanaka-"+UUID.randomUUID();
        List<ParcelFileDescriptor> opened=new ArrayList<>();
        try(LocalServerSocket server=new LocalServerSocket(socket)){
            FileDescriptor[] fds=new FileDescriptor[sources.size()];
            for(int i=0;i<fds.length;i++){
                ParcelFileDescriptor p=open(sources.get(i),writes.get(i));opened.add(p);fds[i]=p.getFileDescriptor();
            }
            pb.command().addAll(0,Arrays.asList(new File(lib,"libsanaka-document.so").getPath(),socket,String.valueOf(fds.length)));
            pb.environment().put("SANAKA_DOCUMENT","1");
            Process child=pb.start();
            try{
                StructPollfd poll=new StructPollfd();poll.fd=server.getFileDescriptor();poll.events=(short)OsConstants.POLLIN;
                if(Os.poll(new StructPollfd[]{poll},5000)!=1)throw new IOException("打开镜像超时");
                try(LocalSocket peer=server.accept()){
                    if(peer.getPeerCredentials().getUid()!=android.os.Process.myUid())throw new IOException("镜像进程不匹配");
                    peer.setFileDescriptorsForSend(fds);peer.getOutputStream().write(1);
                }
                return child;
            }catch(Exception e){child.destroyForcibly();throw new IOException("无法将所选镜像连接到虚拟机",e);}
        }finally{for(ParcelFileDescriptor fd:opened)fd.close();}
    }
}
