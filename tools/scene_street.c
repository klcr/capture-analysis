// 屋外の合成写真（360°写真の歪みの検査用）。店の前の歩道: れんが、無地に近い舗装、細い手すり、映り込むガラス、白く飛ぶ空。単位cm。gcc -O3 -ffast-math -fopenmp tools/scene_street.c -o street -lm
// scene_street 番号 方位 仰角 傾き ex ey ez 露出 。露出は自動露出に掛ける倍率。tools/pano_sample.js から呼ぶ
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
static float cap(V p,V a,V b,float r){V pa=sb(p,a),ba=sb(b,a);float h=mn(1,mx(0,dt(pa,ba)/dt(ba,ba)));V q=sb(pa,mul(ba,h));return sqrtf(dt(q,q))-r;}
static float map(V p,int*id){float d=p.y,e;*id=0;
#define T(E,I) e=E;if(e<d){d=e;*id=I;}
T(300-p.x,1) T(box(sb(p,v(300,365,0)),v(130,25,3000),1),2)
T(box(sb(p,v(-25,22,-260)),v(28,22,110),1),2)
{float g=box(sb(p,v(0,45,-105)),v(75,50,12),0);if(g<d){if(g>12){d=g;*id=3;}else{T(cap(p,v(-62,82,-105),v(62,82,-105),3),3) T(cap(p,v(-62,45,-105),v(62,45,-105),2),3) T(cap(p,v(-62,0,-105),v(-62,82,-105),3),3) T(cap(p,v(62,0,-105),v(62,82,-105),3),3) T(cap(p,v(0,0,-105),v(0,82,-105),2),3)}}}
T(cap(p,v(-75,0,70),v(-75,85,70),8),4) T(cap(p,v(-72,0,230),v(-72,240,230),4),5)
if(p.x<0){float zz=fmodf(p.z+30000,270)-135;T(box(v(p.x+640,p.y-62,zz),v(210,45,85),25),6) T(box(v(p.x+655,p.y-115,zz),v(120,38,75),25),7)
T(box(sb(p,v(-4200,250,-900)),v(400,250,1500),2),8)}
{V q=sb(p,v(120,45,190));T(box(q,v(45,45,30),3),8)}
return d;}
static V nor(V p){int i;float e=.1;return nz(v(map(add(p,v(e,0,0)),&i)-map(sb(p,v(e,0,0)),&i),map(add(p,v(0,e,0)),&i)-map(sb(p,v(0,e,0)),&i),map(add(p,v(0,0,e)),&i)-map(sb(p,v(0,0,e)),&i)));}
static float trace(V o,V d,int*id){float t=0;for(int i=0;i<300;i++){float e=map(add(o,mul(d,t)),id);if(e<.03+t*2e-5f)return t;t+=e;if(t>9000)break;}return -1;}
static V mixv(V a,V b,float t){return add(mul(a,1-t),mul(b,t));} static V L;
static V sky(V d){float s=mx(0,dt(d,L)),h=mx(0,d.y);return add(mixv(v(.75,.95,1.15),v(.22,.42,.85),powf(h,.5)),mul(v(1,.95,.85),1.2f*powf(s,6)+30*powf(s,400)));}
static V shade(V o,V d,float t,int id,int deep){if(t<0)return sky(d);V p=add(o,mul(d,t)),N=nor(p),C=v(.5,.5,.5);float g3=ns(mul(p,.9f)),g=fb(mul(p,.12f));
if(id==0){if(p.x>-60){int r=floorf(p.z/10);float x=p.x/20+(r&1)*.5f;int k=floorf(x);float a=(x-k)*20,b=p.z-r*10;C=mixv(v(.30,.24,.20),v(.24,.24,.24),h3(k,r,3));C=mul(C,.75f+.5f*h3(k,r,9));if(a<.7f||b<.7f)C=mul(C,.35f);C=mul(C,.85f+.3f*g3);}else{C=mul(v(.20,.20,.20),.88f+.24f*g3);float z=fmodf(p.z+30000,270)-135;if(fabsf(p.x+75)<6)C=v(.6,.5,.15);if(p.x<-420&&p.x>-860&&fabsf(z)>129)C=v(.65,.65,.65);if(p.x>-66)C=v(.45,.45,.44);}}
else if(id==1){float z=fmodf(p.z+30000,120),y=p.y;if(y<230&&y>6&&z>6&&!(y>196&&y<202)){V r=v(-d.x,d.y,d.z);int j;if(deep){float q=trace(add(p,v(-1,0,0)),r,&j);C=add(mul(shade(add(p,v(-1,0,0)),r,q,j,0),.35),v(.02,.03,.03));}else C=v(.06,.07,.08);return C;}C=v(.72,.72,.70);}
else if(id==2)C=mul(v(.74,.72,.66),.97f+.06f*g);else if(id==3)C=v(.85,.85,.84);else if(id==4)C=mul(v(.05,.05,.05),.8f+.4f*g);else if(id==5)C=v(.45,.06,.06);
else if(id==6||id==7){int n=floorf((p.z+30000)/270);C=v(.15f+.6f*h3(n,1,1),.15f+.6f*h3(n,1,1),.18f+.6f*h3(n,1,1));if(id==7&&p.y>95)C=v(.05,.06,.07);if(id==6&&p.y<35)C=v(.04,.04,.04);}else C=mul(mixv(v(.55,.45,.35),v(.30,.35,.38),mn(1,mx(0,g*4-1.5f))),.8f+.4f*g3);
int j;float sh=trace(add(p,mul(N,.3f)),L,&j)>0?0:1;float ao=mn(1,map(add(p,mul(N,25)),&j)/25*.6f+.4f);return mul(C,.32f*ao+1.1f*sh*mx(0,dt(N,L)));}
int main(int c,char**a){int k=atoi(a[1]),H=getenv("LONG")?atoi(getenv("LONG")):960,W=H*3/4;L=nz(v(-.75,.62,.35));float F=.80f*960*H/960.f;if(getenv("F35"))F*=atof(getenv("F35"))/27.692f;float y0=atof(a[2])*M_PI/180,p0=atof(a[3])*M_PI/180,q0=atof(a[4])*M_PI/180;V o=v(atof(a[5]),atof(a[6]),atof(a[7])),f=v(sinf(y0)*cosf(p0),sinf(p0),-cosf(y0)*cosf(p0)),R=v(cosf(y0),0,sinf(y0)),D=cr(f,R),r=add(mul(R,cosf(q0)),mul(D,sinf(q0))),u=mul(add(mul(D,cosf(q0)),mul(R,-sinf(q0))),-1);
unsigned char*im=malloc(W*H*3);float*Z=malloc(W*H*4);V*B=malloc(W*H*sizeof(V));double lum=0;
#pragma omp parallel for schedule(dynamic,8) reduction(+:lum)
for(int y=0;y<H;y++)for(int x=0;x<W;x++){V s=v(0,0,0);for(int q=0;q<4;q++){V d=nz(add(f,add(mul(r,(x+(q%2+.5f)/2-W/2.f)/F),mul(u,-(y+(q/2+.5f)/2-H/2.f)/F))));int id;float t=trace(o,d,&id);if(!q)Z[y*W+x]=t<0?0:t*dt(d,f);s=add(s,shade(o,d,t,id,1));}s=mul(s,.25f);B[y*W+x]=s;lum+=sqrtf(mn(1.5,(s.x+s.y+s.z)/3));}
float gain=powf(.47f/(lum/W/H),2)*atof(a[8]);for(int i=0;i<W*H;i++){float q[3]={B[i].x,B[i].y,B[i].z};for(int j=0;j<3;j++)im[i*3+j]=mx(0,mn(255,255*powf(mn(1,q[j]*gain),1/2.2f)+(q[j]*gain<1?(h3(i,j,k)-.5f)*6:0)));}
char fn[99];sprintf(fn,"/tmp/room/%d.ppm",k);FILE*g=fopen(fn,"wb");fprintf(g,"P6 %d %d 255\n",W,H);fwrite(im,3,W*H,g);fclose(g);sprintf(fn,"/tmp/room/%d.gt",k);g=fopen(fn,"wb");fwrite(Z,4,W*H,g);fclose(g);}
