package com.sanakaprix.sanaka;

import java.io.Closeable;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

/** One VM's stereo S16LE output. No socket operation runs on the mixer thread. */
final class RemotePcm implements Closeable {
    private static final int FRAME=4;
    static final int BLOCK=480*FRAME; // 10 ms at 48 kHz
    private final Set<Reader> readers=new HashSet<>();
    private boolean closed;
    private int phase;

    synchronized Reader subscribe() throws IOException {
        if(closed || readers.size()>=8)throw new IOException("Audio unavailable");
        Reader reader=new Reader((FRAME-phase)%FRAME);
        readers.add(reader);
        return reader;
    }
    synchronized void offer(byte[] src,int offset,int count){
        phase=(phase+count)%FRAME;
        if(!readers.isEmpty())for(Reader reader:readers)reader.append(src,offset,count);
    }
    @Override public synchronized void close(){
        closed=true;
        for(Reader reader:readers)reader.finish();
        readers.clear();
    }
    final class Reader implements Closeable {
        private final byte[] ring=new byte[BLOCK*10];
        private int skip,head,size;
        private boolean finished;
        Reader(int skip){this.skip=skip;}
        private synchronized void append(byte[] src,int offset,int count){
            int discard=Math.min(skip,count);
            skip-=discard;offset+=discard;count-=discard;
            // Keep the newest 100 ms, always dropping complete stereo frames.
            int excess=size+count-ring.length;
            if(excess>0){
                int trim=(excess+FRAME-1)/FRAME*FRAME;
                int old=Math.min(size,trim);
                head=(head+old)%ring.length;size-=old;
                offset+=trim-old;count-=trim-old;
            }
            int tail=(head+size)%ring.length,first=Math.min(count,ring.length-tail);
            System.arraycopy(src,offset,ring,tail,first);
            System.arraycopy(src,offset+first,ring,0,count-first);
            size+=count;
            if(size>=FRAME)notifyAll();
        }
        synchronized int read(byte[] out)throws InterruptedException {
            while(!finished && size<FRAME)wait();
            if(!finished && size<BLOCK)wait(6);
            if(finished)return -1;
            int n=Math.min(out.length,size)/FRAME*FRAME,first=Math.min(n,ring.length-head);
            System.arraycopy(ring,head,out,0,first);
            System.arraycopy(ring,0,out,first,n-first);
            head=(head+n)%ring.length;size-=n;
            return n;
        }
        private synchronized void finish(){finished=true;notifyAll();}
        @Override public void close(){
            synchronized(RemotePcm.this){readers.remove(this);}
            finish();
        }
    }
}
