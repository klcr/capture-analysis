// 合成サンプル: 家具のある部屋（内寸400×240×300cm）。壁を背に、対面を見ながら一周する32枚。単位cm。
// 使い方: scene_room 番号 → /tmp/room/番号.ppm と .gt（深度）、.pose（位置3、右3、下3、奥3）。番号32以降は位置を変えた2周目と3周目
// 環境変数LONGで360°用の長辺の画素数、VIGで四隅の暗さ（0～1）を変える
// 環境変数F35で焦点距離（35mm換算、既定27.7mm）を変える
// 任意の視点: scene_room 番号 ex ey ez tx ty tz（撮影位置と注視点）。サンプルの33〜40枚目はこの形式で描いた
// 360°写真用（縦長）: scene_room 番号 方位 仰角 傾き ex ey ez 露出。tools/pano_sample.js から呼ぶ
// 明暗差の大きい部屋: 環境変数HDR=1で、正面の壁に明るい窓を付け、後ろ側を暗くする。EQ=横幅 を付けると、撮影位置から見た全方位の光の量（float、RGB）を /tmp/room/番号.eq へ書く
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
static float map(V p,int*id){float d=-(box(sb(p,v(0,120,0)),v(200,120,150),0)),e;*id=p.y<1.5f?0:1; /* 部屋の内側 */
#define T(E,I) e=E;if(e<d){d=e;*id=I;}
T(box(sb(p,v(-130,70,-110)),v(60,3,35),.5),5) T(box(sb(p,v(-185,34,-110)),v(3,34,30),.5),5) T(box(sb(p,v(-75,34,-110)),v(3,34,30),.5),5)
T(box(sb(p,v(172,90,40)),v(25,90,60),.5),3) T(box(sb(p,v(60,22,120)),v(80,22,28),4),4) T(box(sb(p,v(60,55,142)),v(80,35,8),3),4) T(sqrtf(dt(sb(p,v(120,25,-105)),sb(p,v(120,25,-105))))-25,2)
return d;}
static V nor(V p){int i;float e=.1;return nz(v(map(add(p,v(e,0,0)),&i)-map(sb(p,v(e,0,0)),&i),map(add(p,v(0,e,0)),&i)-map(sb(p,v(0,e,0)),&i),map(add(p,v(0,0,e)),&i)-map(sb(p,v(0,0,e)),&i)));}
static float trace(V o,V d,int*id){float t=0;for(int i=0;i<200;i++){float e=map(add(o,mul(d,t)),id);if(e<.02)return t;t+=e;if(t>900)break;}return -1;}
static V mixv(V a,V b,float t){return add(mul(a,1-t),mul(b,t));}
// 窓の外: 空、雲、建物。室内の数倍から十数倍の光の量
static int pane(V w){ return w.z<-148.5f&&fabsf(w.x)<78&&w.y>82&&w.y<198&&fabsf(w.x)>2.5f&&fabsf(w.y-142)>2; }
static V outside(V w){ float u=w.x*.06f,t=w.y*.06f; V sky=mixv(v(.50,.72,1.05),v(1.25,1.25,1.22),mn(1,mx(0,fb(v(u*.9f,t*1.7f,3))*3-1.1f))); float h=6.2f+2.6f*h3((int)floorf(u/1.1f),3,7); if(t>h)return mul(sky,7); int wx=(int)floorf(u*4),wy=(int)floorf(t*4); float k=(wx&1)&&(wy&1)?.35f:1; return mul(mixv(v(.55,.42,.34),v(.72,.70,.66),h3((int)floorf(u/1.1f),9,2)),4.5f*k*(.75f+.5f*ns(v(u*9,t*9,1)))); }
static int HDRi=0; static V light(V C,V w){ if(!HDRi)return C; if(pane(w))return outside(w); float k=.30f+.70f*mn(1,mx(0,(60-w.z)/150)); if(w.z>20)k*=1-.72f*mn(1,(w.z-20)/90); return mul(C,k); }
int main(int c,char**a){HDRi=getenv("HDR")!=0;int k=atoi(a[1]),W=960,H=720;int lap=k/32;float th=(k+lap*.37f)*2*M_PI/32;V o=v(-(95-12*lap)*sinf(th),150+12*sinf(k*1.7f)-lap*14,-(70-9*lap)*cosf(th)),f=nz(v(sinf(th),lap==1?-.02:lap==2?-.75:-.36,cosf(th)));if(c>7){o=v(atof(a[2]),atof(a[3]),atof(a[4]));f=nz(sb(v(atof(a[5]),atof(a[6]),atof(a[7])),o));}V r=nz(cr(f,v(0,1,0))),u=cr(r,f);float F=.80f*W;if(getenv("F35"))F*=atof(getenv("F35"))/27.692f;if(c==9){float y=atof(a[2])*M_PI/180,p=atof(a[3])*M_PI/180,q=atof(a[4])*M_PI/180;H=getenv("LONG")?atoi(getenv("LONG")):960;W=H*3/4;F*=H/960.f;o=v(atof(a[5]),atof(a[6]),atof(a[7]));f=v(sinf(y)*cosf(p),sinf(p),-cosf(y)*cosf(p));V R=v(cosf(y),0,sinf(y)),D=cr(f,R);r=add(mul(R,cosf(q)),mul(D,sinf(q)));u=mul(add(mul(D,cosf(q)),mul(R,-sinf(q))),-1);}V L=nz(v(-.5,.9,.45)); int EQ=getenv("EQ")?atoi(getenv("EQ")):0; if(EQ){W=EQ;H=EQ/2;}
float vig=getenv("VIG")?atof(getenv("VIG")):0;unsigned char*im=malloc(W*H*3);float*E=EQ?malloc(W*H*12):0;float*Z=malloc(W*H*4);
#pragma omp parallel for schedule(dynamic,8)
for(int y=0;y<H;y++)for(int x=0;x<W;x++){float gain=c==9?atof(a[8]):1;if(vig>0)gain*=1-vig*((x-W/2.f)*(x-W/2.f)+(y-H/2.f)*(y-H/2.f))/(W*W/4.f+H*H/4.f);V s=v(0,0,0);for(int q=0;q<9;q++){V d=nz(add(f,add(mul(r,(x+(q%3+.5f)/3-W/2.f)/F),mul(u,-(y+(q/3+.5f)/3-H/2.f)/F))));if(EQ){float A=((x+(q%3+.5f)/3)/W-.5f)*2*M_PI,B=(.5f-(y+(q/3+.5f)/3)/H)*M_PI;d=v(sinf(A)*cosf(B),sinf(B),-cosf(A)*cosf(B));}int id;float t=trace(o,d,&id);V C=v(.62,.72,.76);if(q==4)Z[y*W+x]=t<0?0:t*dt(d,f);
if(t>0){V p=add(o,mul(d,t)),N=nor(p);V w=p;p=mul(p,.13f);float g=fb(mul(p,1.3)),g2=fb(add(mul(p,.35),v(40,3,9))),g3=ns(mul(p,5));
if(id==0)C=mul(mixv(v(.50,.34,.20),v(.66,.48,.30),mn(1,mx(0,g2*4-1.5))),.55+.8*g*(.6+.8*g3));
else if(id==1)C=mul(mixv(v(.80,.76,.66),v(.46,.52,.50),mn(1,mx(0,g2*3-1))),.6+.7*g*(.7+.6*g3));
else if(id==2)C=mul(mixv(v(.80,.35,.20),v(.93,.72,.42),mn(1,mx(0,g*5-2))),.75+.4*g3);
else if(id==3)C=mul(mixv(v(.25,.42,.55),v(.70,.74,.70),mn(1,mx(0,g*5-2.2))),.7+.5*g3);
else if(id==4)C=mul(v(.56,.55,.56),.35+1.3*g*(.7+.6*g3)); else C=mul(mixv(v(.55,.33,.16),v(.82,.60,.34),.5+.5*sinf(p.y*3+6*g)),.7+.5*g3);
int j;float sh=.25f;float ao=mn(1,map(add(w,mul(N,20)),&j)/20*.6+.4);C=mul(C,.62*ao+.5*(.5+.5*dt(N,L)));C.x*=1.06;C=light(C,w);}
s=add(s,C);}s=mul(s,1/9.f);float q[3]={s.x,s.y,s.z};if(E){for(int i=0;i<3;i++)E[(y*W+x)*3+i]=q[i];}for(int i=0;i<3;i++)im[(y*W+x)*3+i]=255*powf(mn(1,q[i]*gain),1/2.0f)+(((x*7919+y*104729+i*31+k*977)%7)-3)*.7f*(q[i]>.02&&q[i]*gain<.97);}
char fn[99];sprintf(fn,"/tmp/room/%d.ppm",k);FILE*g;if(E){char e[99];sprintf(e,"/tmp/room/%d.eq",k);g=fopen(e,"wb");fwrite(E,12,W*H,g);fclose(g);return 0;}g=fopen(fn,"wb");fprintf(g,"P6 %d %d 255\n",W,H);fwrite(im,3,W*H,g);fclose(g);sprintf(fn,"/tmp/room/%d.gt",k);g=fopen(fn,"wb");fwrite(Z,4,W*H,g);fclose(g);sprintf(fn,"/tmp/room/%d.pose",k);g=fopen(fn,"w");fprintf(g,"%f %f %f %f %f %f %f %f %f %f %f %f\n",o.x,o.y,o.z,r.x,r.y,r.z,-u.x,-u.y,-u.z,f.x,f.y,f.z);fclose(g);}
