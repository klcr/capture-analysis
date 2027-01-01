// 深度と特徴点の内側の計算。tools/fast.sh で WebAssembly（SIMD）にし、docs/js/fast.js へ書き出す。手順は core.js の depthMap と blur と同じ
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned short u16; typedef v128_t V;
#define F4 wasm_f32x4_splat
#define LD wasm_v128_load
#define ST wasm_v128_store
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define EX __attribute__((visibility("default")))
static inline float fabsf_(float a){ return __builtin_fabsf(a); }

// 5画素の横の和。bは両側に2画素以上の0を持つ
static inline void hsum(const float*b,float*o,int W){ for(int x=0;x<W;x+=4)ST(o+x,ADD(ADD(ADD(LD(b+x-2),LD(b+x-1)),ADD(LD(b+x),LD(b+x+1))),LD(b+x+2))); }
static inline V v5(float*const*r,int x){ return ADD(ADD(ADD(LD(r[0]+x),LD(r[1]+x)),ADD(LD(r[2]+x),LD(r[3]+x))),LD(r[4]+x)); }
// 16枚×16画素の入れ替え
static inline void turn(const u8*p,int st,u8*o,int os){ V a[16],b[16]; for(int i=0;i<16;i++)a[i]=LD(p+i*st); for(int s=0;s<4;s++){ for(int i=0;i<8;i++){ b[i*2]=wasm_i8x16_shuffle(a[i],a[i+8],0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23); b[i*2+1]=wasm_i8x16_shuffle(a[i],a[i+8],8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31); } for(int i=0;i<16;i++)a[i]=b[i]; } for(int i=0;i<16;i++)ST(o+i*os,a[i]); }
#define MID 112.f // 明るさの中ほどを引いておくと、単精度でも分散の桁が落ちない

// nb: 写真ごとに R[9],t[3],f,W,H,画像の番地 の16個。q: 作業用。戻り値は使った末尾
EX u8* depth(int W,int H,double f,const float*g,int n,const double*nb,double i0,double i1,int D,float*Z,u8*conf,u8*q){
  const int N=W*H,Wp=(W+3)&~3,Dp=(D+15)&~15,RW=Wp+16; q=(u8*)(((unsigned long)q+15)&~15ul);
  #define TAKE(T,k) (T*)q; q+=(((k)*sizeof(T)+15)&~15ul)
  float*zero=TAKE(float,RW); float*in=TAKE(float,RW*(H+4)); float*aI=TAKE(float,Wp*H); float*rI=TAKE(float,Wp*H); float*ic=TAKE(float,Wp*H);
  float*buf=TAKE(float,RW*4); float*ring=TAKE(float,RW*5*4*n); float*c1=TAKE(float,Wp); float*c2=TAKE(float,Wp); u8*pl=TAKE(u8,(N+16)*16);
  for(int i=0;i<RW;i++)zero[i]=0; for(int i=0;i<RW*4;i++)buf[i]=0;
  for(int i=0;i<RW*(H+4);i++)in[i]=0; for(int y=0;y<H;y++)for(int x=0;x<W;x++)in[y*RW+8+x]=g[y*W+x]-MID;
  // 元の写真の平均と分散
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){ double s=0,ss=0; int c=0; for(int v=y-2;v<=y+2;v++)if(v>=0&&v<H)for(int u=x-2;u<=x+2;u++)if(u>=0&&u<W){ double k=in[v*RW+8+u]; s+=k; ss+=k*k; c++; } double m=s/c; aI[y*Wp+x]=m; rI[y*Wp+x]=1/__builtin_sqrt(ss/c-m*m+4); ic[y*Wp+x]=1./c; }
  u8*C=TAKE(u8,(N+16)*Dp);
  const V ramp=wasm_f32x4_make(0,1,2,3);
  for(int d=0;d<D;d++){ const double z=1/(i0+(i1-i0)*d/(D-1)); u8*pd=pl+(d&15)*(N+16);
    for(int y=0;y<H+2;y++){
      for(int k=0;k<n;k++){ float*rg=ring+k*RW*20+(y%5)*RW*4; if(y>=H)continue; const double*R=nb+k*16,f2=R[12]; const int w=(int)R[13],h=(int)R[14]; const float*Gk=(const float*)(unsigned long)R[15]; float*wb=buf+8,*w2=buf+RW+8,*wg=buf+RW*2+8,*ok=rg+RW*3; const float*gr=in+y*RW+8;
        const double b=(y+.5-H/2.)/f,a=(.5-W/2.)/f; const V X0=F4(z*(R[0]*a+R[1]*b+R[2])+R[9]),Y0=F4(z*(R[3]*a+R[4]*b+R[5])+R[10]),Z0=F4(z*(R[6]*a+R[7]*b+R[8])+R[11]),dx=F4(z*R[0]/f),dy=F4(z*R[3]/f),dz=F4(z*R[6]/f),ff=F4(f2),cu=F4(w/2.-.5),cv=F4(h/2.-.5),o0=F4(0),mu=F4(w-1),mv=F4(h-1);
        for(int x=0;x<W;x+=4){ const V xs=ADD(F4(x),ramp),Zz=ADD(Z0,MUL(xs,dz)),iz=wasm_f32x4_div(ff,Zz),u=ADD(MUL(ADD(X0,MUL(xs,dx)),iz),cu),v=ADD(MUL(ADD(Y0,MUL(xs,dy)),iz),cv);
          V m=wasm_v128_and(wasm_v128_and(wasm_f32x4_gt(Zz,o0),wasm_v128_and(wasm_f32x4_ge(u,o0),wasm_f32x4_ge(v,o0))),wasm_v128_and(wasm_f32x4_lt(u,mu),wasm_f32x4_lt(v,mv))); ST(ok+x,m);
          if(!wasm_v128_any_true(m)){ ST(wb+x,F4(-MID)); continue; }
          const V iu=wasm_i32x4_trunc_sat_f32x4(wasm_v128_and(u,m)),iv=wasm_i32x4_trunc_sat_f32x4(wasm_v128_and(v,m)),p=SUB(u,wasm_f32x4_convert_i32x4(iu)),r=SUB(v,wasm_f32x4_convert_i32x4(iv)),ix=wasm_i32x4_add(wasm_i32x4_mul(iv,wasm_i32x4_splat(w)),iu);
          const float*s0=Gk+wasm_i32x4_extract_lane(ix,0),*s1=Gk+wasm_i32x4_extract_lane(ix,1),*s2=Gk+wasm_i32x4_extract_lane(ix,2),*s3=Gk+wasm_i32x4_extract_lane(ix,3);
          const V A=wasm_v128_load64_lane(s1,wasm_v128_load64_zero(s0),1),B=wasm_v128_load64_lane(s3,wasm_v128_load64_zero(s2),1),E=wasm_v128_load64_lane(s1+w,wasm_v128_load64_zero(s0+w),1),Q=wasm_v128_load64_lane(s3+w,wasm_v128_load64_zero(s2+w),1);
          const V a0=wasm_i32x4_shuffle(A,B,0,2,4,6),a1=wasm_i32x4_shuffle(A,B,1,3,5,7),b0=wasm_i32x4_shuffle(E,Q,0,2,4,6),b1=wasm_i32x4_shuffle(E,Q,1,3,5,7),t=ADD(a0,MUL(SUB(a1,a0),p)),l=ADD(b0,MUL(SUB(b1,b0),p));
          ST(wb+x,wasm_v128_bitselect(SUB(ADD(t,MUL(SUB(l,t),r)),F4(MID)),F4(-MID),m)); }
        for(int x=W;x<Wp+4;x++)wb[x]=0;
        for(int x=0;x<W;x+=4){ const V a_=LD(wb+x); ST(w2+x,MUL(a_,a_)); ST(wg+x,MUL(a_,LD(gr+x))); } for(int x=W;x<Wp+4;x++)w2[x]=wg[x]=0;
        hsum(wb,rg,W); hsum(w2,rg+RW,W); hsum(wg,rg+RW*2,W); }
      const int yo=y-2; if(yo<0)continue; const V one=F4(1); for(int x=0;x<W;x+=4){ ST(c1+x,one); ST(c2+x,one); } const float*Ai=aI+yo*Wp,*Ri=rI+yo*Wp,*Ic=ic+yo*Wp;
      for(int k=0;k<n;k++){ float*base=ring+k*RW*20,*r0[5],*r1[5],*r2[5]; for(int j=0;j<5;j++){ const int v=yo-2+j; float*p=v<0||v>=H?0:base+(v%5)*RW*4; r0[j]=p?p:zero; r1[j]=p?p+RW:zero; r2[j]=p?p+RW*2:zero; } const float*ok=base+(yo%5)*RW*4+RW*3;
        for(int x=0;x<W;x+=4){ const V im=LD(Ic+x),b=MUL(v5(r0,x),im),vj=SUB(MUL(v5(r1,x),im),MUL(b,b)),co=SUB(MUL(v5(r2,x),im),MUL(LD(Ai+x),b)); V c=SUB(one,wasm_f32x4_div(MUL(co,LD(Ri+x)),wasm_f32x4_sqrt(ADD(wasm_f32x4_max(vj,F4(0)),F4(4))))); c=wasm_f32x4_pmin(one,wasm_v128_bitselect(c,one,LD(ok+x)));
          const V p1=LD(c1+x),p2=LD(c2+x); ST(c2+x,wasm_f32x4_min(p2,wasm_f32x4_max(c,p1))); ST(c1+x,wasm_f32x4_min(p1,c)); } }
      u8*o=pd+yo*W; const V a6=F4(n>1?72:120),a4=F4(n>1?48:0); int x=0; for(;x<W;x+=4){ const V c=wasm_i32x4_trunc_sat_f32x4(ADD(MUL(LD(c1+x),a6),MUL(LD(c2+x),a4))),s=wasm_u8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(c,c),c); wasm_v128_store32_lane(o+x,s,0); } }
    if((d&15)==15||d==D-1){ const int d0=d&~15; for(int k=(d&15)+1;k<16;k++){ u8*e=pl+k*(N+16); for(int i=0;i<N;i+=16)ST(e+i,wasm_i8x16_splat(-1)); } for(int i=0;i<N;i+=16)turn(pl+i,N+16,C+(long)i*Dp+d0,Dp); } }
  // SGM: 6方向から費用を足す。1方向の費用は180以下なので8ビットで足りる
  u16*S=TAKE(u16,N*Dp); for(long i=0;i<(long)N*Dp;i+=8)ST(S+i,wasm_i32x4_splat(0)); const int St=Dp+32; u8*La=TAKE(u8,W*St); u8*Lb=TAKE(u8,W*St); u8*ma=TAKE(u8,W); u8*mb=TAKE(u8,W); for(int i=0;i<W*St;i+=16){ ST(La+i,wasm_i8x16_splat(-1)); ST(Lb+i,wasm_i8x16_splat(-1)); }
  static const signed char dir[6][2]={{1,0},{-1,0},{0,1},{0,-1},{1,1},{-1,-1}};
  for(int k=0;k<6;k++){ const int dx=dir[k][0],dy=dir[k][1]; u8*pr=La,*cu=Lb,*pm=ma,*cm=mb;
    for(int a=0;a<H;a++){ const int y=dy<0?H-1-a:a; for(int b=0;b<W;b++){ const int x=dx<0?W-1-b:b,px=x-dx,py=y-dy,i=y*W+x; const u8*c=C+(long)i*Dp; u16*s=S+(long)i*Dp; u8*o=cu+x*St+16; V mn=wasm_i8x16_splat(-1);
        if(px<0||px>=W||py<0||py>=H){ for(int d=0;d<Dp;d+=16){ const V v=LD(c+d); ST(o+d,v); mn=wasm_u8x16_min(mn,v); ST(s+d,wasm_i16x8_add(LD(s+d),wasm_u16x8_extend_low_u8x16(v))); ST(s+d+8,wasm_i16x8_add(LD(s+d+8),wasm_u16x8_extend_high_u8x16(v))); } }
        else { const u8*L=(dy?pr:cu)+px*St+16; const int m=(dy?pm:cm)[px]; double pen=60-(double)__builtin_fabs((double)g[i]-(double)g[py*W+px])*1.6; if(pen<14)pen=14; const V P1=wasm_i8x16_splat(6),M=wasm_i8x16_splat(m),P2=wasm_i8x16_splat(m+(int)pen);
          for(int d=0;d<Dp;d+=16){ V v=wasm_u8x16_min(LD(L+d),wasm_u8x16_add_sat(wasm_u8x16_min(LD(L+d-1),LD(L+d+1)),P1)); v=wasm_u8x16_add_sat(LD(c+d),wasm_u8x16_sub_sat(wasm_u8x16_min(v,P2),M)); ST(o+d,v); mn=wasm_u8x16_min(mn,v); ST(s+d,wasm_i16x8_add(LD(s+d),wasm_u16x8_extend_low_u8x16(v))); ST(s+d+8,wasm_i16x8_add(LD(s+d+8),wasm_u16x8_extend_high_u8x16(v))); } }
        mn=wasm_u8x16_min(mn,wasm_i8x16_shuffle(mn,mn,8,9,10,11,12,13,14,15,0,1,2,3,4,5,6,7)); mn=wasm_u8x16_min(mn,wasm_i8x16_shuffle(mn,mn,4,5,6,7,0,1,2,3,4,5,6,7,0,1,2,3)); mn=wasm_u8x16_min(mn,wasm_i8x16_shuffle(mn,mn,2,3,0,1,2,3,0,1,2,3,0,1,2,3,0,1)); mn=wasm_u8x16_min(mn,wasm_i8x16_shuffle(mn,mn,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0)); cm[x]=wasm_u8x16_extract_lane(mn,0); }
      u8*t=pr; pr=cu; cu=t; t=pm; pm=cm; cm=t; } }
  float*zm=TAKE(float,N);
  for(int i=0;i<N;i++){ const u16*s=S+(long)i*Dp; V mn=wasm_i16x8_splat(-1); for(int d=0;d<Dp;d+=8)mn=wasm_u16x8_min(mn,LD(s+d)); int m=65535; u16 t[8]; ST(t,mn); for(int j=0;j<8;j++)if(t[j]<m)m=t[j]; int k=0; while(s[k]!=m)k++; double e=k; if(k>0&&k<D-1){ const double a=s[k-1],b=s[k+1],r=a+b-2*m; if(r>0)e=k+(a-b)/(2*r); } zm[i]=1/(i0+(i1-i0)*e/(D-1)); conf[i]=k>0&&k<D-1?120-C[(long)i*Dp+k]:0; }
  // 小さなメディアンで飛びを除く
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){ const int i=y*W+x; if(!x||!y||x==W-1||y==H-1){ Z[i]=zm[i]; continue; } float p[9]; int k=0; for(int a=-1;a<2;a++)for(int b=-1;b<2;b++)p[k++]=zm[i+a*W+b];
    #define S2(a,b) { const float l=p[a]<p[b]?p[a]:p[b],r=p[a]<p[b]?p[b]:p[a]; p[a]=l; p[b]=r; }
    S2(1,2)S2(4,5)S2(7,8)S2(0,1)S2(3,4)S2(6,7)S2(1,2)S2(4,5)S2(7,8)S2(0,3)S2(5,8)S2(4,7)S2(3,6)S2(1,4)S2(2,5)S2(4,7)S2(4,2)S2(6,4)S2(4,2) Z[i]=p[4]; }
  return q; }

// 分離したぼかし。kは中心から外側へr+1個
EX void blur(const float*src,int w,int h,const float*k,int r,float*tmp,float*out,float*line){
  for(int y=0;y<h;y++){ const float*s=src+y*w; float*o=tmp+y*w; for(int x=-r;x<w+r;x++)line[x+r]=s[x<0?0:x>=w?w-1:x]; int x=0; for(;x+4<=w;x+=4){ V v=MUL(LD(line+x+r),F4(k[0])); for(int i=1;i<=r;i++)v=ADD(v,MUL(F4(k[i]),ADD(LD(line+x+r-i),LD(line+x+r+i)))); ST(o+x,v); } for(;x<w;x++){ float v=line[x+r]*k[0]; for(int i=1;i<=r;i++)v+=k[i]*(line[x+r-i]+line[x+r+i]); o[x]=v; } }
  for(int y=0;y<h;y++){ float*o=out+y*w; int x=0; for(;x+4<=w;x+=4){ V v=MUL(LD(tmp+y*w+x),F4(k[0])); for(int i=1;i<=r;i++){ const int a=y-i<0?0:y-i,b=y+i>=h?h-1:y+i; v=ADD(v,MUL(F4(k[i]),ADD(LD(tmp+a*w+x),LD(tmp+b*w+x)))); } ST(o+x,v); } for(;x<w;x++){ float v=tmp[y*w+x]*k[0]; for(int i=1;i<=r;i++){ const int a=y-i<0?0:y-i,b=y+i>=h?h-1:y+i; v+=k[i]*(tmp[a*w+x]+tmp[b*w+x]); } o[x]=v; } } }
