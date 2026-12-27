// 合成サンプル: 石の台座(幅20cm)・球・柱・石をのせた地面。単位cm。
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
typedef struct{float x,y,z;}V;
static V v(float x,float y,float z){V a={x,y,z};return a;}
static V add(V a,V b){return v(a.x+b.x,a.y+b.y,a.z+b.z);} static V mul(V a,float s){return v(a.x*s,a.y*s,a.z*s);} static V sb(V a,V b){return add(a,mul(b,-1));}
static float dt(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;} static V nz(V a){return mul(a,1/sqrtf(dt(a,a)));} static V cr(V a,V b){return v(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);}
static float h3(int x,int y,int z){unsigned n=x*374761393u+y*668265263u+z*2147483647u*3u;n=(n^(n>>13))*1274126177u;return ((n^(n>>16))&0xffff)/65535.f;}
static float ns(V p){int X=floorf(p.x),Y=floorf(p.y),Z=floorf(p.z);float a=p.x-X,b=p.y-Y,c=p.z-Z,r=0;a=a*a*(3-2*a);b=b*b*(3-2*b);c=c*c*(3-2*c);for(int i=0;i<8;i++)r+=h3(X+(i&1),Y+(i>>1&1),Z+(i>>2))*((i&1)?a:1-a)*((i>>1&1)?b:1-b)*((i>>2)?c:1-c);return r;}
static float fb(V p){float s=0,a=.5;for(int i=0;i<4;i++){s+=a*ns(p);p=mul(p,2.1);a*=.55;}return s/.94;}
static float mx(float a,float b){return a>b?a:b;} static float mn(float a,float b){return a<b?a:b;}
static float box(V p,V b,float r){V q=v(fabsf(p.x)-b.x+r,fabsf(p.y)-b.y+r,fabsf(p.z)-b.z+r);V m=v(mx(q.x,0),mx(q.y,0),mx(q.z,0));return sqrtf(dt(m,m))+mn(mx(q.x,mx(q.y,q.z)),0)-r;}
static float map(V p,int*id){float d=p.y,e;*id=0;
#define T(E,I) e=E;if(e<d){d=e;*id=I;}
T(box(sb(p,v(0,2,0)),v(10,2,10),.3),1) T(box(sb(p,v(0,5.5,0)),v(7,1.5,7),.3),1) T(sqrtf(dt(sb(p,v(0,12.6,0)),sb(p,v(0,12.6,0))))-6,2)
{float c=cosf(.5),s=sinf(.5);V q=sb(p,v(-15,9,-8));q=v(c*q.x-s*q.z,q.y,s*q.x+c*q.z);T(box(q,v(2.6,9,2.6),.3),3) T(box(sb(q,v(0,9.6,0)),v(3.6,.8,3.6),.3),1)}
{V q=sb(p,v(15,2.6,5));q=v(q.x,q.y*1.35,q.z*.85);T((sqrtf(dt(q,q))-4+.7*ns(mul(p,.5)))*.7,4)}
{V q=sb(p,v(-12,1.6,11));q=v(q.x*.8,q.y*1.3,q.z);T((sqrtf(dt(q,q))-2.6+.5*ns(mul(p,.7)))*.7,4)}
{V q=sb(p,v(13,3,-11));float c=cosf(.7),s=sinf(.7);q=v(c*q.x-s*q.z,q.y,s*q.x+c*q.z);T(box(q,v(4,3,4),.2),5)}
return d;}
static V nor(V p){int i;float e=.02;return nz(v(map(add(p,v(e,0,0)),&i)-map(sb(p,v(e,0,0)),&i),map(add(p,v(0,e,0)),&i)-map(sb(p,v(0,e,0)),&i),map(add(p,v(0,0,e)),&i)-map(sb(p,v(0,0,e)),&i)));}
static float trace(V o,V d,int*id){float t=0;for(int i=0;i<200;i++){float e=map(add(o,mul(d,t)),id);if(e<.004)return t;t+=e;if(t>400)break;}return -1;}
static V mixv(V a,V b,float t){return add(mul(a,1-t),mul(b,t));}
int main(int c,char**a){int k=atoi(a[1]),W=640,H=480;float P[12];FILE*pf=fopen("/tmp/poses.txt","r");for(int i=0;i<=k;i++)for(int j=0;j<12;j++)fscanf(pf,"%f",P+j);fclose(pf);
V o=v(P[0],P[1],P[2]),r=v(P[3],P[4],P[5]),u=v(-P[6],-P[7],-P[8]),f=v(P[9],P[10],P[11]);float F=.80f*W;V L=nz(v(-.5,.9,.45));
unsigned char*im=malloc(W*H*3);float*Z=malloc(W*H*4);
#pragma omp parallel for schedule(dynamic,8)
for(int y=0;y<H;y++)for(int x=0;x<W;x++){V s=v(0,0,0);for(int q=0;q<4;q++){V d=nz(add(f,add(mul(r,(x+(q%2+.5f)/2-W/2.f)/F),mul(u,-(y+(q/2+.5f)/2-H/2.f)/F))));int id;float t=trace(o,d,&id);V C=v(.62,.72,.76);if(q==0)Z[y*W+x]=t<0?0:t*dt(d,f);
if(t>0){V p=add(o,mul(d,t)),N=nor(p);float g=fb(mul(p,1.3)),g2=fb(add(mul(p,.35),v(40,3,9))),g3=ns(mul(p,5));
if(id==0)C=mul(mixv(v(.45,.36,.24),v(.42,.50,.26),mn(1,mx(0,g2*4-1.5))),.45+.9*g*(.6+.8*g3));
else if(id==1)C=mul(mixv(v(.78,.74,.66),v(.48,.46,.42),g2),.55+.75*g*(.75+.5*g3));
else if(id==2)C=mul(mixv(v(.80,.35,.20),v(.93,.72,.42),mn(1,mx(0,g*5-2))),.75+.4*g3);
else if(id==3)C=mul(mixv(v(.25,.42,.55),v(.70,.74,.70),mn(1,mx(0,g*5-2.2))),.7+.5*g3);
else if(id==4)C=mul(v(.56,.55,.56),.35+1.3*g*(.7+.6*g3)); else C=mul(mixv(v(.55,.33,.16),v(.82,.60,.34),.5+.5*sinf(p.y*7+6*g)),.7+.5*g3);
int j;float sh=trace(add(p,mul(N,.08)),L,&j)>0?.0:1;float ao=mn(1,map(add(p,mul(N,2)),&j)/2*.6+.4);C=mul(C,.42*ao+.85*sh*mx(0,dt(N,L)));C.x*=1.06;}
s=add(s,C);}s=mul(s,.25f);float q[3]={s.x,s.y,s.z};for(int i=0;i<3;i++)im[(y*W+x)*3+i]=255*powf(mn(1,q[i]),1/2.0f)+(((x*7919+y*104729+i*31+k*977)%7)-3)*.7f*(q[i]>.02&&q[i]<.97);}
char fn[99];sprintf(fn,"/tmp/fr/%03d.ppm",k);FILE*g=fopen(fn,"wb");fprintf(g,"P6 %d %d 255\n",W,H);fwrite(im,3,W*H,g);fclose(g);sprintf(fn,"/tmp/fr/%03d.gt",k);g=fopen(fn,"wb");fwrite(Z,4,W*H,g);fclose(g);}
