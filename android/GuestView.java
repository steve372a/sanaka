package com.sanakaprix.sanaka;

import android.content.Context;
import android.graphics.*;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.view.*;
import android.view.inputmethod.*;
import android.text.InputType;
import java.io.*;
import java.util.concurrent.*;

/** RFB 3.8 over the local QEMU socket or an authenticated Sanaka Remote tunnel. */
final class GuestView extends View {
    interface Listener { void status(String name,String message); }
    private final Listener listener;
    private final Object frameLock = new Object();
    private final RectF area = new RectF();
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private volatile Closeable socket;
    private volatile DataOutputStream output;
    private final Object displayGate=new Object();
    private boolean local,visible,paused;
    private DataOutputStream deferred;
    private Bitmap frame;
    private int width, height;
    private volatile long updates;
    String displayStats(){
        synchronized(frameLock){return "["+updates+","+width+","+height+"]";}
    }
    // QEMU's native little-endian BGRX avoids quantization on local displays.
    // Preserve the two-byte format for network tunnels.
    private static final byte[] BGRX={0,0,0,0,32,24,0,1,0,-1,0,-1,0,-1,16,8,0,0,0,0};
    private static final byte[] RGB565={0,0,0,0,16,16,0,1,0,31,0,63,0,31,11,5,0,0,0,0};
    private int pixelBytes;
    // Do not hold frameLock while waiting for the socket.
    private java.nio.ByteBuffer payload;
    private final int[] regions=new int[4*256];
    private int regionCount, pendingBytes;
    private static native boolean copyRegions(Bitmap target,byte[] data,int[] bounds,int count);
    private static boolean loadDisplay(){
        try{System.loadLibrary("sanaka-display");return true;}
        catch(UnsatisfiedLinkError|SecurityException unavailable){return false;}
    }
    private boolean nativeCopy=loadDisplay();
    private int[] pixels = new int[0];
    private int lastX, lastY;
    private float cursorX,cursorY;
    private boolean mouse=true,moved,secondTap;
    private long lastTap=-1000;
    private Bitmap cursor;
    private String cursorStyle="arrow";
    void cursorStyle(String style){
        if(!cursorStyle.equals(style)){cursorStyle=style;invalidate();}
    }
    private final Path arrow=new Path();
    private int hotX,hotY;
    private final Paint arrowPaint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private int pendingBootKey;
    private long pendingBootTime;
    private final RectF cursorBounds=new RectF();
    private boolean twoFingerTap;
    private int firstId;
    private float secondX,secondY;
    private final java.util.LinkedHashSet<Integer> modifiers=new java.util.LinkedHashSet<>();
    private int mode=1;
    private float panX,panY,zoom=1f,previousX,previousY,previousSpan,downX,downY;
    private boolean zooming,dragging,canClick;
    private final int slop;
    private final android.animation.ValueAnimator layoutAnimation=android.animation.ValueAnimator.ofFloat(0,1);
    private final RectF origin=new RectF();
    private float fraction=1;

    GuestView(Context context,Listener listener) {
        super(context);
        this.listener = listener;
        arrow.moveTo(0,0);arrow.lineTo(1,18);arrow.lineTo(5,14);arrow.lineTo(9,21);
        arrow.lineTo(12,19);arrow.lineTo(8,12);arrow.lineTo(15,12);arrow.close();
        setBackgroundColor(0xff1c1724);
        slop=ViewConfiguration.get(context).getScaledTouchSlop();
        layoutAnimation.setDuration(230);
        layoutAnimation.setInterpolator(new android.view.animation.PathInterpolator(.2f,.8f,.2f,1f));
        layoutAnimation.addUpdateListener(a->{fraction=(float)a.getAnimatedValue();invalidate();});
        setContentDescription("虚拟机屏幕");
        setFocusableInTouchMode(true);
        setKeepScreenOn(true);
    }

    @Override public void onVisibilityAggregated(boolean shown){
        super.onVisibilityAggregated(shown);
        visible=shown;
        screenChanged();
    }

    void screenChanged(){
        if(!local)return;
        boolean show=visible && getContext().getSystemService(android.os.PowerManager.class).isInteractive();
        DataOutputStream resume;
        synchronized(displayGate){
            paused=!show;
            if(paused)return;
            resume=deferred;
            deferred=null;
        }
        if(resume!=null)send(out->{if(out==resume)request(out,false);});
    }

    void connect(File path) {
        local=true;
        screenChanged();
        new Thread(()->{
            for (int i=0; i<60 && !closed && !VmService.busy; i++) {
                try { Thread.sleep(50); } catch(InterruptedException ex) { return; }
            }
            while (!closed && VmService.busy) {
                try (LocalSocket local = new LocalSocket()) {
                    socket=local;
                    if (closed) break;
                    local.connect(new LocalSocketAddress(path.toString(),LocalSocketAddress.Namespace.FILESYSTEM));
                    DeviceStats.connected(local);
                    display(new BufferedInputStream(local.getInputStream(),65536),local.getOutputStream());
                } catch(IOException ex) {
                    if (!closed && VmService.vm!=null && path.exists()) status("正在重连 · "+ex.getMessage());
                } finally { output=null; }
                try { Thread.sleep(350); } catch(InterruptedException ex) { break; }
            }
        },"Sanaka display").start();
    }

    private void display(InputStream source,OutputStream sink)throws IOException{
        DataInputStream in=new DataInputStream(source);
        DataOutputStream out=new DataOutputStream(sink);
        handshake(in,out);
        synchronized(frameLock){cursor=null;}
        synchronized(this){
            output=out;
            if(pendingBootKey!=0 && android.os.SystemClock.uptimeMillis()-pendingBootTime<2000){
                key(pendingBootKey,true);key(pendingBootKey,false);
            }
            pendingBootKey=0;
        }
        request(out,false);
        while(!closed)readMessage(in,out);
    }

    void connectRemote(java.net.Socket tunnel,InputStream source){
        socket=tunnel;
        new Thread(()->{
            try(java.net.Socket s=tunnel){
                if(!closed)display(source,s.getOutputStream());
            }catch(IOException ignored){}
            finally{output=null;remoteEnded("远程画面已断开");}
        },"Sanaka remote display").start();
    }
    void remoteEnded(String message){post(()->{if(!closed)listener.status("remoteEnded",message);});}

    void close() {
        layoutAnimation.cancel();
        closed=true;
        writer.shutdownNow();
        Closeable s=socket;
        if(s!=null) try{s.close();}catch(IOException ignored){}
    }

    private void status(String text) { post(()->{if(!closed) listener.status("display",text);}); }

    void openKeyboard(){
        requestFocus();
        post(()->{
            if(closed)return;
            InputMethodManager ime=getContext().getSystemService(InputMethodManager.class);
            ime.restartInput(this);
            ime.showSoftInput(this,0);
        });
    }
    void hideKeyboard(){
        getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(getWindowToken(),0);
    }
    @Override public boolean onCheckIsTextEditor(){return true;}
    @Override public InputConnection onCreateInputConnection(EditorInfo info){
        info.inputType=InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
        info.imeOptions=EditorInfo.IME_ACTION_NONE|EditorInfo.IME_FLAG_NO_EXTRACT_UI|EditorInfo.IME_FLAG_NO_FULLSCREEN|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING;
        return new BaseInputConnection(this,true){
            private String composing="";
            @Override public boolean setComposingText(CharSequence text,int cursor){composing=text.toString();return true;}
            @Override public boolean finishComposingText(){return commitText(composing,1);}
            @Override public boolean commitText(CharSequence text,int cursor){
                composing="";
                if(closed)return false;
                String shifted="~!@#$%^&*()_+{}|:\"<>?",plain="`1234567890-=[]\\;',./";
                for(int i=0;i<text.length();i++){
                    char c=text.charAt(i);int index=shifted.indexOf(c);
                    if(c=='\n'||c=='\r')press(0xff0d);
                    else if(c=='\t')press(0xff09);
                    else if(index>=0)press(0xffe1,plain.charAt(index));
                    else if(c>='A'&&c<='Z')press(0xffe1,Character.toLowerCase(c));
                    else if(c>=32&&c<=126)press(c);
                    else {listener.status("hint","请切换到英文键盘，在虚拟机内切换输入法");break;}
                }
                return true;
            }
            @Override public boolean deleteSurroundingText(int before,int after){
                if(!composing.isEmpty())return super.deleteSurroundingText(before,after);
                for(int i=0;i<Math.min(256,before);i++)press(0xff08);
                for(int i=0;i<Math.min(256,after);i++)press(0xffff);
                return true;
            }
            @Override public boolean deleteSurroundingTextInCodePoints(int before,int after){return deleteSurroundingText(before,after);}
            @Override public boolean performEditorAction(int action){press(0xff0d);return true;}
        };
    }

    private void handshake(DataInputStream in,DataOutputStream out) throws IOException {
        byte[] version=new byte[12]; in.readFully(version);
        if(!"RFB 003.008\n".equals(new String(version,"US-ASCII"))) throw new IOException("RFB 版本不兼容");
        out.write(version);
        boolean supported=false;
        for(int n=in.readUnsignedByte();n>0;n--) if(in.readUnsignedByte()==1) supported=true;
        if(!supported) throw new IOException("显示器握手失败");
        out.writeByte(1);
        if(in.readInt()!=0) throw new IOException("显示器拒绝连接");
        out.writeByte(1);
        pixelBytes=local?4:2;
        resize(in.readUnsignedShort(),in.readUnsignedShort());
        in.readFully(new byte[16]);
        discard(in,in.readInt());
        out.write(local?BGRX:RGB565);
        out.writeInt(0x02000003);
        out.writeInt(0);
        out.writeInt(-223);
        out.writeInt(-314); // QEMU alpha cursor has its own pixel format
    }

    private void discard(DataInputStream in,int n) throws IOException {
        if(n<0 || n>16777216) throw new IOException("显示数据过大");
        byte[] buf=new byte[4096];
        while(n>0){int count=Math.min(buf.length,n);in.readFully(buf,0,count);n-=count;}
    }

    private void resize(int w,int h) throws IOException {
        if(w<1 || h<1 || w>4096 || h>4096 || w*h>8388608) throw new IOException("不支持的分辨率");
        synchronized(frameLock) {
            cursorX=width>0?Math.min(w-1,cursorX*w/width):w/2f;
            cursorY=height>0?Math.min(h-1,cursorY*h/height):h/2f;
            lastX=Math.round(cursorX);lastY=Math.round(cursorY);
            width=w; height=h;
            frame=Bitmap.createBitmap(w,h,local?Bitmap.Config.ARGB_8888:Bitmap.Config.RGB_565);
            if(local)frame.setHasAlpha(false);
            payload=java.nio.ByteBuffer.allocate(w*h*pixelBytes);
            regionCount=pendingBytes=0;
        }
        status(w+" × "+h);
    }

    private void commitRegions(){
        if(regionCount==0)return;
        byte[] data=payload.array();
        synchronized(frameLock){
            if(!local && regionCount==1 && pendingBytes==frame.getByteCount()){
                payload.rewind();
                frame.copyPixelsFromBuffer(payload);
            }else{
                if(nativeCopy){
                    try{nativeCopy=copyRegions(frame,data,regions,regionCount);}
                    catch(UnsatisfiedLinkError unavailable){nativeCopy=false;}
                }
                if(!nativeCopy)copyFallback(data);
            }
        }
        regionCount=pendingBytes=0;
    }

    private void copyFallback(byte[] data){
        if(pixels.length<width*32)pixels=new int[width*32];
        int pos=0;
        for(int r=0;r<regionCount*4;r+=4){
            int x=regions[r],y=regions[r+1],w=regions[r+2],h=regions[r+3];
            for(int line=0;line<h;line+=32){
                int rows=Math.min(32,h-line);
                if(local){
                    for(int i=0;i<w*rows;i++,pos+=4){
                        pixels[i]=0xff000000 | (data[pos]&255) | ((data[pos+1]&255)<<8) | ((data[pos+2]&255)<<16);
                    }
                }else{
                    for(int i=0;i<w*rows;i++){
                        int v=(data[pos++]&255) | ((data[pos++]&255)<<8);
                        int red=v>>11,green=(v>>5)&63,blue=v&31;
                        pixels[i]=0xff000000 | ((red<<3 | red>>2)<<16) |
                            ((green<<2 | green>>4)<<8) | (blue<<3 | blue>>2);
                    }
                }
                frame.setPixels(pixels,0,w,x,y+line,w,rows);
            }
        }
    }

    private void readMessage(DataInputStream in,DataOutputStream out) throws IOException {
        int type=in.readUnsignedByte();
        if(type==2) return;
        if(type==3){discard(in,3);discard(in,in.readInt());return;}
        if(type!=0) throw new IOException("未知的显示消息 "+type);
        in.readByte();
        boolean full=false,pixelsReceived=false,early=false;
        for(int count=in.readUnsignedShort();count>0;count--){
            int x=in.readUnsignedShort(),y=in.readUnsignedShort(),w=in.readUnsignedShort(),h=in.readUnsignedShort();
            int encoding=in.readInt();
            if(encoding==-314){
                if(w>512 || h>512 || in.readInt()!=0)throw new IOException("无效的鼠标图像");
                int[] argb=new int[w*h];
                boolean visible=false;
                for(int i=0;i<argb.length;i++){
                    argb[i]=Integer.reverseBytes(in.readInt());
                    visible|=(argb[i]>>>24)!=0;
                }
                synchronized(frameLock){
                    cursor=visible?Bitmap.createBitmap(argb,w,h,Bitmap.Config.ARGB_8888):null;
                    hotX=Math.min(x,w);hotY=Math.min(y,h);
                }
                continue;
            }
            if(encoding==-223){resize(w,h);full=true;continue;}
            if(encoding!=0 || w<1 || h<1 || x+w>width || y+h>height) throw new IOException("无效的显示区域");
            // Pipeline one local request during the last payload, only once
            // all headers are validated and no resize can follow in this update.
            if(local && count==1 && !full){request(out,true);early=true;}
            int bytes=w*h*pixelBytes;
            if(regionCount*4==regions.length || bytes>payload.capacity()-pendingBytes)commitRegions();
            in.readFully(payload.array(),pendingBytes,bytes);
            int i=regionCount++*4;
            regions[i]=x;regions[i+1]=y;regions[i+2]=w;regions[i+3]=h;
            pendingBytes+=bytes;
            pixelsReceived=true;
        }
        commitRegions();
        if(pixelsReceived)updates++;
        postInvalidateOnAnimation();
        if(!early)request(out,!full);
    }

    private final byte[] updateRequest={3,0,0,0,0,0,0,0,0,0};
    private void request(DataOutputStream out,boolean incremental) throws IOException {
        // Drain in-flight updates and control messages, but don't ask for invisible frames.
        synchronized(displayGate){
            if(paused){deferred=out;return;}
            deferred=null;
        }
        synchronized(out){
            updateRequest[1]=(byte)(incremental?1:0);
            updateRequest[6]=(byte)(width>>8);updateRequest[7]=(byte)width;
            updateRequest[8]=(byte)(height>>8);updateRequest[9]=(byte)height;
            out.write(updateRequest);
        }
    }

    void placeMode(int next){if(mode!=next)displayMode(next);}
    void displayMode(int next){
        layoutAnimation.cancel();origin.set(area);mode=next;panX=panY=0;zoom=1;
        if(!area.isEmpty() && android.animation.ValueAnimator.areAnimatorsEnabled())layoutAnimation.start();
        else {fraction=1;invalidate();}
    }

    @Override protected void onDraw(Canvas canvas) {
        synchronized(frameLock){
            if(frame==null) return;
            float scale=mode==0?1f:Math.min(getWidth()/(float)width,getHeight()/(float)height);
            float dx=(getWidth()-(mode==2?getWidth():width*scale)*zoom)/2;
            float dy=(getHeight()-(mode==2?getHeight():height*scale)*zoom)/2;
            panX=dx>=0?0:Math.max(dx,Math.min(-dx,panX));
            panY=dy>=0?0:Math.max(dy,Math.min(-dy,panY));
            float inverse=1-fraction;
            area.set(origin.left*inverse+(dx+panX)*fraction,origin.top*inverse+(dy+panY)*fraction,
                origin.right*inverse+(getWidth()-dx+panX)*fraction,origin.bottom*inverse+(getHeight()-dy+panY)*fraction);
            canvas.drawBitmap(frame,null,area,paint);
            if(mouse&&!"none".equals(cursorStyle)){
                float x=area.left+cursorX*area.width()/width,y=area.top+cursorY*area.height()/height;
                float dp=getResources().getDisplayMetrics().density;
                if("dot".equals(cursorStyle)){
                    arrowPaint.setStyle(Paint.Style.FILL);
                    arrowPaint.setColor(Color.WHITE);canvas.drawCircle(x,y,4.5f*dp,arrowPaint);
                    arrowPaint.setColor(Color.BLACK);canvas.drawCircle(x,y,3.5f*dp,arrowPaint);
                }else if(cursor!=null){
                    float scaleCursor=Math.max(area.width()/width,20*dp/Math.max(cursor.getWidth(),cursor.getHeight()));
                    float left=x-hotX*scaleCursor,top=y-hotY*scaleCursor;
                    cursorBounds.set(left,top,left+cursor.getWidth()*scaleCursor,top+cursor.getHeight()*scaleCursor);
                    canvas.drawBitmap(cursor,null,cursorBounds,paint);
                }else{
                    canvas.save();canvas.translate(x,y);canvas.scale(dp,dp);
                    arrowPaint.setStyle(Paint.Style.FILL_AND_STROKE);arrowPaint.setStrokeJoin(Paint.Join.ROUND);
                    arrowPaint.setStrokeWidth(2.5f);arrowPaint.setColor(Color.BLACK);canvas.drawPath(arrow,arrowPaint);
                    arrowPaint.setStyle(Paint.Style.FILL);arrowPaint.setColor(Color.WHITE);canvas.drawPath(arrow,arrowPaint);
                    canvas.restore();
                }
            }
        }
    }

    private interface Send { void run(DataOutputStream out) throws IOException; }
    private void send(Send f){
        DataOutputStream out=output;
        if(out==null || closed) return;
        writer.execute(()->{try {synchronized(out){f.run(out);}}catch(IOException ignored){}});
    }
    synchronized void key(int sym,boolean down) {
        if(output==null && down && !closed && (sym==0xffbf || sym==0xffc9)){
            pendingBootKey=sym;pendingBootTime=android.os.SystemClock.uptimeMillis();return;
        }
        send(out->{out.writeInt(down?0x04010000:0x04000000);out.writeInt(sym);});
    }
    synchronized void cancelBootKey(){pendingBootKey=0;}
    void press(int... keys){
        java.util.LinkedHashSet<Integer> chord=new java.util.LinkedHashSet<>(modifiers);
        for(int k:keys)chord.add(k);
        Integer[] ordered=chord.toArray(new Integer[0]);
        for(int k:ordered)key(k,true);
        for(int i=ordered.length-1;i>=0;i--)key(ordered[i],false);
        clearModifiers();
    }
    void shortcut(int sym){
        if(sym==0xffe1 || sym==0xffe3 || sym==0xffe9 || sym==0xffeb){
            if(!modifiers.add(sym))modifiers.remove(sym);
            listener.status("modifiers",new org.json.JSONArray(modifiers).toString());
        }else if(sym>=0 && sym<=0xffff)press(sym);
    }
    void clearModifiers(){
        if(modifiers.isEmpty())return;
        modifiers.clear();listener.status("modifiers","[]");
    }
    private void pointer(int mask,int x,int y){send(out->{out.writeShort(0x0500|mask);out.writeShort(x);out.writeShort(y);});}
    private void locate(float x,float y){
        synchronized(frameLock){
            lastX=Math.max(0,Math.min(width-1,(int)((x-area.left)*width/area.width())));
            lastY=Math.max(0,Math.min(height-1,(int)((y-area.top)*height/area.height())));
        }
    }
    void mouseMode(boolean enabled){
        if(mouse==enabled)return;
        if(dragging)pointer(0,lastX,lastY);
        mouse=enabled;canClick=zooming=dragging=twoFingerTap=false;lastTap=-1000;
        cursorX=lastX;cursorY=lastY;invalidate();
    }
    private void moveMouse(float dx,float dy){
        synchronized(frameLock){
            cursorX=Math.max(0,Math.min(width-1,cursorX+dx*1.12f*width/area.width()));
            cursorY=Math.max(0,Math.min(height-1,cursorY+dy*1.12f*height/area.height()));
            lastX=Math.round(cursorX);lastY=Math.round(cursorY);
        }
        pointer(dragging?1:0,lastX,lastY);
        postInvalidateOnAnimation();
    }
    private void mouseGesture(MotionEvent ev,int action){
        if(action==MotionEvent.ACTION_MOVE || action==MotionEvent.ACTION_UP){
            if(!moved && Math.hypot(ev.getX()-downX,ev.getY()-downY)>slop){
                moved=true;
                if(secondTap){dragging=true;pointer(1,lastX,lastY);}
            }
            if(moved){
                moveMouse(ev.getX()-previousX,ev.getY()-previousY);
                previousX=ev.getX();previousY=ev.getY();
            }
        }
        if(action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL){
            if(dragging)pointer(0,lastX,lastY);
            else if(!moved && action==MotionEvent.ACTION_UP){
                pointer(0,lastX,lastY);pointer(1,lastX,lastY);pointer(0,lastX,lastY);
                if(!secondTap)lastTap=ev.getEventTime();
            }
            dragging=canClick=false;invalidate();
        }
    }
    @Override public boolean onTouchEvent(MotionEvent ev){
        if(area.isEmpty())return false;
        int action=ev.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN){
            firstId=ev.getPointerId(0);downX=ev.getX();downY=ev.getY();
            canClick=mouse||area.contains(downX,downY);dragging=zooming=moved=false;
            previousX=downX;previousY=downY;
            secondTap=mouse && ev.getEventTime()-lastTap<=320;lastTap=-1000;
            return true;
        }
        if(action==MotionEvent.ACTION_POINTER_DOWN){
            if(dragging)pointer(0,lastX,lastY);
            twoFingerTap=!zooming && !moved && canClick && !dragging && ev.getPointerCount()==2 && ev.getActionIndex()==1;
            secondX=ev.getX(1);secondY=ev.getY(1);
            zooming=true;dragging=canClick=false;previousSpan=0;
            layoutAnimation.cancel();fraction=1;
        }
        if(zooming){
            // Two-finger tap uses the cursor in mouse mode and the first finger in touch mode. Pinch and pan never click.
            if(twoFingerTap && ev.getPointerCount()==2){
                if(Math.hypot(ev.getX(0)-downX,ev.getY(0)-downY)>slop ||
                   Math.hypot(ev.getX(1)-secondX,ev.getY(1)-secondY)>slop)twoFingerTap=false;
            }
            if(ev.getPointerCount()==2 && action!=MotionEvent.ACTION_POINTER_UP){
                float x=(ev.getX(0)+ev.getX(1))/2,y=(ev.getY(0)+ev.getY(1))/2;
                float span=Math.max(1f,(float)Math.hypot(ev.getX(0)-ev.getX(1),ev.getY(0)-ev.getY(1)));
                if(previousSpan>0 && !twoFingerTap){
                    float next=Math.max(1f,Math.min(6f,zoom*span/previousSpan));
                    float ratio=next/zoom;
                    // Keep the same guest pixel under the moving two-finger midpoint.
                    panX=x-getWidth()/2f-(previousX-getWidth()/2f-panX)*ratio;
                    panY=y-getHeight()/2f-(previousY-getHeight()/2f-panY)*ratio;
                    zoom=next;invalidate();
                }
                previousX=x;previousY=y;previousSpan=span;
            }else previousSpan=0;
            if(action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL){
                if(twoFingerTap && action==MotionEvent.ACTION_UP && ev.getEventTime()-ev.getDownTime()<=ViewConfiguration.getDoubleTapTimeout() &&
                   Math.hypot(ev.getX()-(ev.getPointerId(0)==firstId?downX:secondX),ev.getY()-(ev.getPointerId(0)==firstId?downY:secondY))<=slop){
                    if(!mouse)locate(downX,downY);
                    pointer(0,lastX,lastY);pointer(4,lastX,lastY);pointer(0,lastX,lastY);
                }
                zooming=twoFingerTap=false;
                listener.status("zoom",zoom<=1.001f?"":String.format(java.util.Locale.US,"%.1f×",zoom));
            }
            return true;
        }
        if(!canClick)return true;
        if(mouse){mouseGesture(ev,action);return true;}
        if(!dragging && (action==MotionEvent.ACTION_UP || (action==MotionEvent.ACTION_MOVE && Math.hypot(ev.getX()-downX,ev.getY()-downY)>slop))){
            locate(downX,downY);pointer(0,lastX,lastY);pointer(1,lastX,lastY);dragging=true;
        }
        if(dragging && action==MotionEvent.ACTION_MOVE){
            locate(ev.getX(),ev.getY());
            pointer(1,lastX,lastY);
        }else if(action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL){
            if(dragging)pointer(0,lastX,lastY);
            dragging=canClick=false;
        }
        return true;
    }
}
