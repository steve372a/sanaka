package com.sanakaprix.sanaka;

import android.media.*;
import android.system.*;
import android.util.Log;
import java.io.*;

/** Keep draining QEMU even while the Android mixer is blocked or changing devices. */
final class GuestAudio {
    private static final int RATE=48000, FRAME=4, CHUNK=RATE*FRAME/100; // 10 ms, stereo S16LE
    final RemotePcm remote=new RemotePcm();
    private final File fifo;
    private final FileDescriptor fd;
    private final byte[] queue=new byte[CHUNK*24];
    private int head, size;
    private volatile long dropped;
    private volatile boolean closed;

    GuestAudio(File dir)throws Exception {
        fifo=new File(dir,"audio.pipe");
        fifo.delete();
        Os.mkfifo(fifo.toString(),0600);
        fd=Os.open(fifo.toString(),OsConstants.O_RDWR|OsConstants.O_NONBLOCK,0);
        new Thread(this::drain,"Sanaka PCM").start();
        new Thread(this::play,"Sanaka audio").start();
    }

    private synchronized void offer(byte[] src,int offset,int count){
        int overflow=size+count-queue.length;
        if(overflow>0){
            // Drop whole old frames only. Never let latency grow without bound.
            int trim=(overflow+FRAME-1)/FRAME*FRAME;
            head=(head+trim)%queue.length;
            size-=trim;
            dropped+=trim/FRAME;
        }
        int tail=(head+size)%queue.length, first=Math.min(count,queue.length-tail);
        System.arraycopy(src,offset,queue,tail,first);
        System.arraycopy(src,offset+first,queue,0,count-first);
        size+=count;
        notifyAll();
    }
    private static void audioPriority(){
        try{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);}
        catch(RuntimeException ignored){} // Some vendors restrict priority changes.
    }
    private void drain(){
        try {
            audioPriority();
            StructPollfd poll=new StructPollfd();
            poll.fd=fd;poll.events=(short)OsConstants.POLLIN;
            StructPollfd[] watch={poll};
            byte[] bytes=new byte[8192];
            int skip=44; // Fixed PCM WAV header emitted by the QEMU wav backend.
            while(!closed){
                try {
                    if(Os.poll(watch,100)==0)continue;
                    int n=Os.read(fd,bytes,0,bytes.length);
                    int offset=Math.min(skip,n);
                    skip-=offset;
                    if(n>offset){
                        offer(bytes,offset,n-offset);
                        remote.offer(bytes,offset,n-offset);
                    }
                }catch(ErrnoException ex){
                    if(ex.errno!=OsConstants.EAGAIN && ex.errno!=OsConstants.EINTR)throw ex;
                }
            }
        }catch(Exception ex){Log.w("Sanaka","PCM stream stopped",ex);}
        finally{
            remote.close();
            try{Os.close(fd);}catch(ErrnoException ignored){}
            synchronized(this){closed=true;notifyAll();}
        }
    }
    private synchronized int take(byte[] out,boolean prime)throws InterruptedException {
        while(!closed && size<FRAME)wait();
        // Coalesce partial FIFO reads. After priming, allow at most one extra
        // half-chunk so a short effect or the tail of a stream is never stranded.
        int minimum=prime?out.length:CHUNK;
        long end=android.os.SystemClock.elapsedRealtime()+(prime?65:5);
        while(!closed && size<minimum){
            long remaining=end-android.os.SystemClock.elapsedRealtime();
            if(remaining<=0)break;
            wait(remaining);
        }
        if(closed)return 0;
        int n=Math.min(out.length,size/FRAME*FRAME), first=Math.min(n,queue.length-head);
        System.arraycopy(queue,head,out,0,first);
        System.arraycopy(queue,0,out,first,n-first);
        head=(head+n)%queue.length;
        size-=n;
        return n;
    }
    private AudioTrack openTrack(){
        int mask=AudioFormat.CHANNEL_OUT_STEREO, pcm=AudioFormat.ENCODING_PCM_16BIT;
        int minimum=AudioTrack.getMinBufferSize(RATE,mask,pcm);
        AudioTrack track=new AudioTrack.Builder().setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE)
            .setChannelMask(mask).setEncoding(pcm).build())
            .setBufferSizeInBytes(Math.max(minimum,CHUNK*12)).build();
        try{
            track.setBufferSizeInFrames(Math.max(minimum,CHUNK*8)/FRAME);
            if(android.os.Build.VERSION.SDK_INT>=31)track.setStartThresholdInFrames(CHUNK*5/FRAME);
        }catch(RuntimeException ignored){} // Fall back to the device buffer size.
        return track;
    }
    private void play(){
        audioPriority();
        byte[] buffer=new byte[CHUNK*6];
        int retries=0;
        while(!closed){
            AudioTrack track=null;
            int underruns=0;
            try {
                // Build the mixer route during boot, off the PCM reader and VM threads.
                track=openTrack();
                int floor=track.getBufferSizeInFrames();
                long stableSince=android.os.SystemClock.elapsedRealtime();
                boolean prime=true;
                while(!closed){
                    int n=take(buffer,prime);
                    if(n==0)break;
                    if(prime && n<buffer.length){
                        java.util.Arrays.fill(buffer,n,buffer.length,(byte)0);
                        n=buffer.length;
                    }
                    prime=false;
                    long lastWrite=android.os.SystemClock.elapsedRealtime();
                    int offset=0;
                    while(offset<n && !closed){
                        int written=track.write(buffer,offset,n-offset,AudioTrack.WRITE_NON_BLOCKING);
                        if(written<0)throw new IOException("AudioTrack write "+written);
                        if(offset==0 && track.getPlayState()!=AudioTrack.PLAYSTATE_PLAYING)track.play();
                        if(written==0){
                            if(android.os.SystemClock.elapsedRealtime()-lastWrite>300)throw new IOException("Mixer stalled");
                            int queuedMs=(n-offset)*1000/(RATE*FRAME);
                            Thread.sleep(Math.max(2,Math.min(8,queuedMs)));
                            continue;
                        }
                        lastWrite=android.os.SystemClock.elapsedRealtime();
                        offset+=written;
                    }
                    retries=0;
                    int count=track.getUnderrunCount();
                    if(count>underruns){
                        stableSince=android.os.SystemClock.elapsedRealtime();
                        underruns=count;
                        int frames=track.getBufferSizeInFrames()+CHUNK/FRAME;
                        track.setBufferSizeInFrames(Math.min(frames,track.getBufferCapacityInFrames()));
                    }else if(android.os.SystemClock.elapsedRealtime()-stableSince>=15000){
                        // Recover 10 ms of latency at a time after sustained stable playback.
                        int current=track.getBufferSizeInFrames();
                        if(current>floor)track.setBufferSizeInFrames(Math.max(floor,current-CHUNK/FRAME));
                        stableSince=android.os.SystemClock.elapsedRealtime();
                    }
                }
            }catch(InterruptedException interrupted){return;}
            catch(Exception ex){
                if(retries++==0)Log.w("Sanaka","Restarting audio output",ex);
            }finally{
                if(track!=null){
                    Log.i("Sanaka","Audio underruns="+underruns+" droppedFrames="+dropped);
                    try{track.release();}catch(RuntimeException ignored){}
                }
            }
            if(!closed)android.os.SystemClock.sleep(Math.min(500,40L*retries));
        }
    }
    synchronized void close(){closed=true;notifyAll();remote.close();fifo.delete();}
}
