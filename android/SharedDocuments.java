package com.sanakaprix.sanaka;

import android.database.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.DocumentsProvider;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import java.io.*;
import java.util.Locale;

// Only the user-facing exchange directory is visible in the system Files picker.
public final class SharedDocuments extends DocumentsProvider {
    static final int IMPORT=26;
    private static final String AUTHORITY="com.sanakaprix.sanaka.documents";
    static File directory(Context context){return new File(context.getFilesDir(),"Shared");}
    static File selected(Context context,String sub)throws IOException{
        File root=directory(context).getCanonicalFile();
        if(!root.isDirectory()&&!root.mkdirs())throw new IOException("无法打开 Sanaka 共享目录");
        File target=root;
        if(!sub.isEmpty())for(String part:sub.split("/",-1)){
            if(part.isEmpty()||part.equals(".")||part.equals("..")||part.startsWith(".sanaka-part-"))throw new IOException("无效的共享目录");
            target=new File(target,part);
            if(!target.equals(target.getCanonicalFile())||!target.isDirectory())throw new IOException("共享目录已变更，请重新选择");
        }
        return target;
    }
    static String children(Context context,String sub)throws IOException{
        File[] files=selected(context,sub).listFiles();
        if(files==null)throw new IOException("无法读取共享目录");
        java.util.ArrayList<String> names=new java.util.ArrayList<>();
        for(File f:files)if(f.isDirectory()&&!f.getName().startsWith(".sanaka-part-")&&f.equals(f.getCanonicalFile()))names.add(f.getName());
        java.util.Collections.sort(names,String.CASE_INSENSITIVE_ORDER);
        return new org.json.JSONArray(names).toString();
    }
    static String location(String sub){return "系统文件 › 侧边栏 › Sanaka"+(sub.isEmpty()?"":" › "+sub.replace("/"," › "));}
    static void open(Context context,String sub)throws IOException{
        selected(context,sub);
        Uri uri=DocumentsContract.buildDocumentUri(AUTHORITY,sub.isEmpty()?"files":"files/"+sub);
        Intent view=new Intent(Intent.ACTION_VIEW).setDataAndType(
            sub.isEmpty()?DocumentsContract.buildRootUri(AUTHORITY,"files"):uri,sub.isEmpty()?Root.MIME_TYPE_ITEM:Document.MIME_TYPE_DIR)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        for(String pkg:new String[]{"com.android.documentsui","com.google.android.documentsui"}){
            try{context.startActivity(view.setPackage(pkg));return;}
            catch(ActivityNotFoundException|SecurityException ignored){}
        }
        try{
            context.startActivity(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                .putExtra(DocumentsContract.EXTRA_INITIAL_URI,uri));
        }catch(ActivityNotFoundException|SecurityException e){throw new IOException("无法打开系统文件，请使用下方的添加文件按钮");}
    }
    // Keep partial files out of both providers and never request replacement of an existing file.
    private static boolean addOne(Context context,Uri uri,Media.Progress progress,String prefix,String sub)throws Exception{
        if(uri==null || !"content".equals(uri.getScheme()) || AUTHORITY.equals(uri.getAuthority()))return false;
        ContentResolver resolver=context.getContentResolver();
        String name=null;long length=-1;
        try(Cursor c=resolver.query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(c!=null&&c.moveToFirst()){
                name=c.getString(0);if(!c.isNull(1))length=c.getLong(1);
            }
        }
        if(name==null||name.isEmpty()||name.startsWith(".sanaka-part-")||name.matches("(?s).*[\\\\/:*?\"<>|\\p{Cntrl}].*")||name.endsWith(".")||name.endsWith(" "))throw new IOException();
        File root=selected(context,sub);
        File dst=new File(root,name);
        if(dst.exists())return false;
        if(length>root.getUsableSpace())throw new IOException();
        File part=File.createTempFile(".sanaka-part-",".tmp",root);
        try{
            long total=0,last=0;
            try(InputStream in=resolver.openInputStream(uri);FileOutputStream out=new FileOutputStream(part)){
                if(in==null)throw new IOException();
                byte[] buf=new byte[256*1024];
                for(int n;(n=in.read(buf))!=-1;){
                    out.write(buf,0,n);total+=n;
                    if(total-last>=8388608){progress.show(prefix+" · "+Media.size(total)+(length>0?" / "+Media.size(length):""));last=total;}
                }
                if(length>=0&&total!=length)throw new IOException();
                out.getFD().sync();
            }
            try{java.nio.file.Files.move(part.toPath(),dst.toPath());}
            catch(java.nio.file.FileAlreadyExistsException e){return false;}
            return true;
        }finally{part.delete();}
    }
    static String addFiles(Context context,Intent data,Media.Progress progress,String sub){
        ClipData clip=data.getClipData();int count=clip==null?1:clip.getItemCount();
        int added=0,skipped=0,failed=0;
        for(int i=0;i<count;i++)try{
            String prefix="正在添加 "+(i+1)+" / "+count;progress.show(prefix);
            Uri uri=clip==null?data.getData():clip.getItemAt(i).getUri();
            if(addOne(context,uri,progress,prefix,sub))added++;else skipped++;
        }catch(Exception e){failed++;}
        return "已添加 "+added+" 个文件"+(skipped>0?"，跳过 "+skipped+" 个已有文件":"")+
            (failed>0?"。有 "+failed+" 个文件未能添加，请检查文件名、访问权限和剩余空间。":"");
    }
    private File base;
    private static final String[] COLUMNS={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_MIME_TYPE,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_SIZE,Document.COLUMN_FLAGS,Document.COLUMN_LAST_MODIFIED};
    public boolean onCreate(){
        // Android can alias /data/user/0 to /data/data. Compare children against the same canonical root.
        try{base=directory(getContext()).getCanonicalFile();return base.mkdirs()||base.isDirectory();}
        catch(IOException e){return false;}
    }
    public Cursor queryRoots(String[] projection){
        MatrixCursor m=new MatrixCursor(projection!=null?projection:new String[]{Root.COLUMN_ROOT_ID,Root.COLUMN_FLAGS,Root.COLUMN_TITLE,Root.COLUMN_DOCUMENT_ID,Root.COLUMN_ICON});
        m.newRow().add(Root.COLUMN_ROOT_ID,"files").add(Root.COLUMN_TITLE,"Sanaka").add(Root.COLUMN_DOCUMENT_ID,"files").add(Root.COLUMN_ICON,getContext().getApplicationInfo().icon).add(Root.COLUMN_FLAGS,Root.FLAG_SUPPORTS_CREATE|Root.FLAG_LOCAL_ONLY|Root.FLAG_SUPPORTS_IS_CHILD);
        return m;
    }
    private File resolve(String id)throws FileNotFoundException{
        if(id.equals("files"))return base;
        if(!id.startsWith("files/")||id.contains("/.sanaka-part-")||id.contains("//")||id.endsWith("/"))throw new FileNotFoundException();
        File f=new File(base,id.substring(6));
        try{if(!f.getCanonicalPath().equals(f.getPath())||!f.getCanonicalPath().startsWith(base.getPath()+"/"))throw new FileNotFoundException();}
        catch(IOException e){throw new FileNotFoundException();}return f;
    }
    private void add(MatrixCursor m,String id)throws FileNotFoundException{
        File f=resolve(id);if(!f.exists())throw new FileNotFoundException();String name=f.getName();
        String type=java.net.URLConnection.guessContentTypeFromName(name.toLowerCase(Locale.ROOT));
        int flags=f.isDirectory()?Document.FLAG_DIR_SUPPORTS_CREATE:Document.FLAG_SUPPORTS_WRITE;
        if(!f.equals(base))flags|=Document.FLAG_SUPPORTS_DELETE|Document.FLAG_SUPPORTS_RENAME;
        m.newRow().add(Document.COLUMN_DOCUMENT_ID,id).add(Document.COLUMN_DISPLAY_NAME,f.equals(base)?"Sanaka":name)
         .add(Document.COLUMN_MIME_TYPE,f.isDirectory()?Document.MIME_TYPE_DIR:type==null?"application/octet-stream":type)
         .add(Document.COLUMN_FLAGS,flags).add(Document.COLUMN_SIZE,f.length()).add(Document.COLUMN_LAST_MODIFIED,f.lastModified());
    }
    public boolean isChildDocument(String parent,String id){try{return id.startsWith(parent+"/")&&resolve(id).exists()&&resolve(parent).isDirectory();}catch(IOException e){return false;}}
    public Cursor queryDocument(String id,String[] p)throws FileNotFoundException{MatrixCursor m=new MatrixCursor(p==null?COLUMNS:p);add(m,id);return m;}
    public Cursor queryChildDocuments(String id,String[] p,String order)throws FileNotFoundException{
        File dir=resolve(id);
        Uri children=DocumentsContract.buildChildDocumentsUri(AUTHORITY,id);
        ContentResolver resolver=getContext().getContentResolver();
        FileObserver watcher=new FileObserver(dir.getPath(),FileObserver.CREATE|FileObserver.DELETE|FileObserver.MOVED_TO|FileObserver.MOVED_FROM|FileObserver.CLOSE_WRITE){
            @Override public void onEvent(int event,String name){
                if(name!=null&&!name.startsWith(".sanaka-part-"))resolver.notifyChange(children,null);
            }
        };
        MatrixCursor m=new MatrixCursor(p==null?COLUMNS:p){
            @Override public void close(){watcher.stopWatching();super.close();}
        };
        m.setNotificationUri(resolver,children);
        watcher.startWatching();
        String[] names=dir.list();
        if(names!=null)for(String n:names)if(!n.startsWith(".sanaka-part-"))try{add(m,id+"/"+n);}catch(FileNotFoundException ignored){}return m;
    }
    public ParcelFileDescriptor openDocument(String id,String mode,CancellationSignal cancel)throws FileNotFoundException{
        File f=resolve(id);if(!f.isFile())throw new FileNotFoundException();return ParcelFileDescriptor.open(f,ParcelFileDescriptor.parseMode(mode));
    }
    private String child(String parent,String name)throws FileNotFoundException{
        if(name.isEmpty()||name.contains("/")||name.contains("\\")||name.contains(":")||name.equals(".")||name.equals(".."))throw new FileNotFoundException();
        String id=parent+"/"+name;if(resolve(id).exists())throw new FileNotFoundException();return id;
    }
    public String createDocument(String parent,String type,String name)throws FileNotFoundException{
        String id=child(parent,name);File f=resolve(id);try{if(Document.MIME_TYPE_DIR.equals(type)?f.mkdir():f.createNewFile())return id;}catch(IOException ignored){}throw new FileNotFoundException();
    }
    public String renameDocument(String id,String name)throws FileNotFoundException{
        if(id.equals("files"))throw new FileNotFoundException();String next=child(id.substring(0,id.lastIndexOf('/')),name);
        if(!resolve(id).renameTo(resolve(next)))throw new FileNotFoundException();return next;
    }
    public void deleteDocument(String id)throws FileNotFoundException{if(id.equals("files")||!resolve(id).delete())throw new FileNotFoundException();}
}
