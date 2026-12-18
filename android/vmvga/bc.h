#pragma once
#include <cstdint>

// Expand little-endian DXT blocks into tightly packed RGBA, including small mip tails.
inline void sanakaDecodeBC(void* output, const void* input, unsigned kind,
    unsigned w, unsigned h, unsigned depth) {
  auto dst = static_cast<uint8_t*>(output);
  auto src = static_cast<const uint8_t*>(input);
  for (unsigned z=0; z<depth; z++) for (unsigned y=0; y<h; y+=4)
  for (unsigned x=0; x<w; x+=4,src+=kind==1?8:16) {
    auto c=src+(kind==1?0:8);
    unsigned a=c[0]+256u*c[1], b=c[2]+256u*c[3];
    unsigned rgb[4][3]={};
    for (unsigned i=0; i<2; i++) {
      unsigned v=i?b:a, r=v>>11, g=(v>>5)&63, blue=v&31;
      rgb[i][0]=(r<<3)|(r>>2); rgb[i][1]=(g<<2)|(g>>4); rgb[i][2]=(blue<<3)|(blue>>2);
    }
    bool transparent=kind==1 && a<=b;
    for (unsigned k=0;k<3;k++) {
      unsigned p=rgb[0][k], q=rgb[1][k];
      rgb[2][k]=transparent?(p+q)/2:(2*p+q)/3;
      rgb[3][k]=transparent?0:(p+2*q)/3;
    }
    uint64_t bits=0;
    if(kind==3) for(int i=7;i>=2;i--)bits=(bits<<8)|src[i];
    for(unsigned j=0;j<4 && y+j<h;j++) for(unsigned i=0;i<4 && x+i<w;i++) {
      unsigned n=j*4+i,index=(c[4+j]>>(2*i))&3;
      auto pixel=dst+4ull*((uint64_t(z)*h+y+j)*w+x+i);
      for(unsigned k=0;k<3;k++)pixel[k]=rgb[index][k];
      unsigned alpha=(transparent && index==3)?0:255;
      if(kind==2) alpha=17*((src[n/2]>>(4*(n%2)))&15);
      if(kind==3) {
        unsigned t=(bits>>(3*n))&7, count=src[0]>src[1]?7:5;
        if(t<2)alpha=src[t];
        else if(t>count)alpha=t==7?255:0;
        else alpha=((count+1-t)*src[0]+(t-1)*src[1])/count;
      }
      pixel[3]=alpha;
    }
  }
}
