// 長さの単位: 1 = 10cm / 時間: 秒  （重力 9.8m/s^2 = 98）
export const CUP={H:1.3,Rb:.36,Rt:.45,wall:.035,base:.075,x0:-1.15};
const G=98, D=.0475, HR=D*1.95, H2=HR*HR, PR=D*.5, MAXN=56;
export const SPACING=D, DT=1/200, TPOKE=.62;
const {H,Rb,Rt,wall,base,x0}=CUP;
const rout=y=>Rb+(Rt-Rb)*y/H, rin=y=>rout(y)-wall;
const alpha=Math.atan((Rt-Rb)/H), LAP=Rb/Math.sin(alpha), TMAX=Math.PI/2-alpha;
const TCRIT=Math.atan(Rb/.5);
const W=r=>{const q=1-r*r/H2;return q>0?q*q*q:0};           // poly6
const GW=r=>{const q=1-r/HR;return q>0?q*q:0};               // spiky の傾き(大きさ)
const NX=100,NY=28,NZ=92,OX=-3.9,OZ=-4.3,NC=NX*NY*NZ;
let seed=7;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
// 静かな水の密度で正規化
let RHO0=0,GSUM=0,FS=0;
for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)for(let k=-3;k<=3;k++){const r=D*Math.sqrt(i*i+j*j+k*k);RHO0+=W(r);}
for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)for(let k=-3;k<=3;k++){const r=D*Math.sqrt(i*i+j*j+k*k);if(r>0)GSUM+=(GW(r)/HR*6/RHO0)**2;}
FS=6/HR/RHO0;
// 平らな壁の向こう側が水で満ちているとみなしたときの密度の補い
const WT=new Float32Array(65);
for(let n=0;n<65;n++){const d=n/64*HR;let s=0;for(let j=1;j<=4;j++)for(let i=-3;i<=3;i++)for(let k=-3;k<=3;k++)s+=W(Math.hypot(i*D,k*D,d+PR+(j-1)*D));WT[n]=s/RHO0;}
const wallRho=d=>d>=HR?0:WT[Math.max(0,d/HR*64)|0];

export class Sim{
  constructor(){this.push=3;this.splash=.5;this.init(.75)}
  init(fill){
    this.fill=fill;seed=7;
    const P=[],top=base+fill*(H-base-.06);
    // 六方格子で詰める
    const a=D*1.122,rowz=a*.866,lay=a*.816;let l=0;
    for(let y=base+PR;y<top;y+=lay,l++){const R=rin(y)-PR;let row=0;
      for(let z=-Math.floor(R/rowz)*rowz-(l%2?rowz/3:0);z<=R;z+=rowz,row++)
        for(let x=-Math.ceil(R/a)*a+(row%2?a/2:0);x<=R;x+=a)if(x*x+z*z<=R*R)P.push(x+(rnd()-.5)*D*.1,y,z+(rnd()-.5)*D*.1);}
    const n=this.n=P.length/3;
    const F=()=>new Float32Array(n);
    for(const k of['x','y','z','px','py','pz','vx','vy','vz','lx','ly','lz','lam','dx','dy','dz','ax','ay','az','rad'])this[k]=F();
    this.st=new Uint8Array(n);      // 1=コップの中
    this.cell=new Int32Array(n);this.start=new Int32Array(NC+1);
    this.nb=new Int32Array(n*MAXN);this.nn=new Int32Array(n);
    for(let i=0;i<n;i++){this.x[i]=P[3*i]+x0;this.y[i]=P[3*i+1];this.z[i]=P[3*i+2];this.st[i]=1;this.rad[i]=rnd()}
    this.t=0;this.th=0;this.om=0;this.phi=0;this.vphi=0;this.sl=0;this.vsl=0;this.hits=0;this.tipping=false;this.landT=-1;
    this.M=this.pose();this.M0=this.M;
    for(let s=0;s<50;s++){this.step();if(s<40)for(let i=0;i<n;i++){this.vx[i]*=.8;this.vy[i]*=.8;this.vz[i]*=.8}}
    this.t=0;
  }
  start_(){this.tipping=true}
  pose(){ // コップ座標→世界座標 [R(9), T(3)]
    const c=Math.cos(this.th),s=Math.sin(this.th),psi=-this.phi/Math.sin(alpha),cp=Math.cos(psi),sp=Math.sin(psi);
    // Rz(-th)*Ry(psi)
    let r=[c*cp,s,c*sp, -s*cp,c,-s*sp, -sp,0,cp];
    let tx=Rb-Rb*c,ty=Rb*s,tz=0;                    // 支点(底のふち)まわり
    const cf=Math.cos(this.phi),sf=Math.sin(this.phi),ax=Rb-LAP;
    const m=new Float64Array(12);
    for(let k=0;k<3;k++){m[k]=cf*r[k]+sf*r[6+k];m[3+k]=r[3+k];m[6+k]=-sf*r[k]+cf*r[6+k]}
    const ux=tx-ax;m[9]=ax+cf*ux+sf*tz+x0+this.sl;m[10]=ty;m[11]=-sf*ux+cf*tz;return m;
  }
  moveCup(dt){
    if(!this.tipping)return;
    if(this.t<TPOKE)return;
    if(this.landT<0||this.om!==0){
      const k=G/(1.35*.62),om0=6.76+.2*(this.push-1.2),since=this.t-TPOKE;
      if(since<.03&&this.hits===0)this.om=om0*Math.min(1,(since+dt)/.02); // つん、と一瞬だけ押す
      else this.om+=k*Math.sin(this.th-TCRIT)*dt; // 重心が支点を越えるまでは戻ろうとする
      this.th+=this.om*dt;
      if(this.th>=TMAX){this.th=TMAX;const v=this.om;
        if(this.hits===0){this.landT=this.t;this.vphi=.1+.028*v;this.vsl=.1*v+.12*this.push}
        this.hits++;this.om=v>1.2&&this.hits<5?-v*.24:0;}
    }
    if(this.landT>=0){
      this.vphi*=Math.exp(-dt*1.5);this.vphi-=Math.sign(this.vphi)*Math.min(Math.abs(this.vphi),dt*.12);this.phi+=this.vphi*dt;
      this.vsl-=Math.min(this.vsl,dt*14);this.sl+=this.vsl*dt;
    }
  }
  // コップ・床との衝突
  collide(i){
    const M=this.M,px=this.px,py=this.py,pz=this.pz;
    let hit=0,wx=px[i]-M[9],wy=py[i]-M[10],wz=pz[i]-M[11];
    if(wx*wx+wy*wy+wz*wz<2.4){
      let a=M[0]*wx+M[3]*wy+M[6]*wz,b=M[1]*wx+M[4]*wy+M[7]*wz,c=M[2]*wx+M[5]*wy+M[8]*wz;
      const r=Math.sqrt(a*a+c*c);let nr=r,nb=b,h=0;
      if(this.st[i]===1){
        if(b<base+PR){nb=base+PR;h=1}
        if(b<H){const m=rin(nb)-PR;if(r>m){nr=m;h=1}}
      }else if(b>-PR&&b<H+PR*.5){
        const o=rout(b)+PR,ii=rin(b)-PR;
        if(r<o&&r>ii){h=1;
          if(b>H-PR&&this.ly[i]>=H-PR)nb=H+PR*.5;
          else if(b<base&&this.ly[i]<0)nb=-PR;
          else nr=o;
        }else if(r<=ii&&b<base+PR){h=1;nb=b<base*.5?-PR:base+PR}
      }
      if(h){const k=r>1e-6?nr/r:1;a*=k;c*=k;b=nb;hit=1;
        px[i]=M[0]*a+M[1]*b+M[2]*c+M[9];py[i]=M[3]*a+M[4]*b+M[5]*c+M[10];pz[i]=M[6]*a+M[7]*b+M[8]*c+M[11];}
    }
    if(py[i]<PR){py[i]=PR;hit|=2}
    return hit;
  }
  sort(){
    const{n,cell,start,px,py,pz}=this;start.fill(0);
    for(let i=0;i<n;i++){
      let a=((px[i]-OX)/HR)|0,b=(py[i]/HR)|0,c=((pz[i]-OZ)/HR)|0;
      a=a<1?1:a>NX-2?NX-2:a;b=b<1?1:b>NY-2?NY-2:b;c=c<1?1:c>NZ-2?NZ-2:c;
      start[cell[i]=(c*NX+a)*NY+b]++;}
    let s=0;for(let k=0;k<=NC;k++){s+=start[k];start[k]=s}
    const o=this.ord||(this.ord=new Int32Array(8192));if(o.length<n)this.ord=new Int32Array(n);
    const ord=this.ord;for(let i=n-1;i>=0;i--)ord[--start[cell[i]]]=i;
    const tmp=this.tmp&&this.tmp.length>=n?this.tmp:(this.tmp=new Float32Array(Math.max(n,8192)));
    for(const k of['x','y','z','px','py','pz','vx','vy','vz','lx','ly','lz','rad','st']){const A=this[k];for(let i=0;i<n;i++)tmp[i]=A[ord[i]];for(let i=0;i<n;i++)A[i]=tmp[i]}
    {for(let i=0;i<n;i++)tmp[i]=cell[ord[i]];for(let i=0;i<n;i++)cell[i]=tmp[i]}
  }
  neighbors(){
    const{n,cell,start,px,py,pz,nb,nn}=this,R2=H2*1.1;
    for(let i=0;i<n;i++){let c=0;const o=i*MAXN,X=px[i],Y=py[i],Z=pz[i],ce=cell[i];
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
        const q=ce+(dz*NX+dx)*NY,e=start[q+2];
        for(let j=start[q-1];j<e;j++){if(j===i)continue;const a=px[j]-X,b=py[j]-Y,d=pz[j]-Z;
          if(a*a+b*b+d*d<R2&&c<MAXN)nb[o+c++]=j;}}
      nn[i]=c;}
  }
  step(){
    const dt=DT,{x,y,z,px,py,pz,vx,vy,vz,lx,ly,lz,lam,dx,dy,dz,nb,nn,st,n,rad}=this;
    // 直前のコップ座標での位置を記録し、中/外を判定
    let M=this.M;
    for(let i=0;i<n;i++){
      const wx=x[i]-M[9],wy=y[i]-M[10],wz=z[i]-M[11];
      const a=lx[i]=M[0]*wx+M[3]*wy+M[6]*wz,b=ly[i]=M[1]*wx+M[4]*wy+M[7]*wz,c=lz[i]=M[2]*wx+M[5]*wy+M[8]*wz;
      st[i]=(b>base*.5&&b<H&&Math.sqrt(a*a+c*c)<rin(b)+wall*.5)?1:0;
      vy[i]-=G*dt;
      const air=1-.25*dt;vx[i]*=air;vy[i]*=air;vz[i]*=air;
      px[i]=x[i]+vx[i]*dt;py[i]=y[i]+vy[i]*dt;pz[i]=z[i]+vz[i]*dt;
    }
    this.moveCup(dt);this.M=M=this.pose();
    this.sort();this.neighbors();
    for(let i=0;i<n;i++)this.collide(i);
    const eps=GSUM*.12;
    for(let it=0;it<4;it++){
      for(let i=0;i<n;i++){
        let rho=1,gx=0,gy=0,gz=0,s2=0;const o=i*MAXN,X=px[i],Y=py[i],Z=pz[i];
        for(let k=0;k<nn[i];k++){const j=nb[o+k],a=X-px[j],b=Y-py[j],c=Z-pz[j],r2=a*a+b*b+c*c;
          if(r2<H2){const q=1-r2/H2;rho+=q*q*q;const r=Math.sqrt(r2)+1e-7,g=1-r/HR,f=FS*g*g/r;
            const ex=f*a,ey=f*b,ez=f*c;gx+=ex;gy+=ey;gz+=ez;s2+=ex*ex+ey*ey+ez*ez;}}
        rho/=RHO0;
        // 壁・床ぎわの密度の補い
        if(st[i]===1){const wx=X-M[9],wy=Y-M[10],wz=Z-M[11],b=M[1]*wx+M[4]*wy+M[7]*wz;
          const a=M[0]*wx+M[3]*wy+M[6]*wz,c=M[2]*wx+M[5]*wy+M[8]*wz;
          rho+=wallRho(rin(b)-PR-Math.sqrt(a*a+c*c))+wallRho(b-base-PR);
        }else if(Y<HR)rho+=wallRho(Y-PR);
        const C=rho-1;lam[i]=C>0?-C/(gx*gx+gy*gy+gz*gz+s2+eps):0;
      }
      for(let i=0;i<n;i++){
        let ax=0,ay=0,az=0;const o=i*MAXN,X=px[i],Y=py[i],Z=pz[i],L=lam[i];
        for(let k=0;k<nn[i];k++){const j=nb[o+k],l=L+lam[j];if(l===0)continue;const a=X-px[j],b=Y-py[j],c=Z-pz[j],r2=a*a+b*b+c*c;
          if(r2<H2){const r=Math.sqrt(r2)+1e-7,g=1-r/HR,f=l*FS*g*g/r;ax-=f*a;ay-=f*b;az-=f*c}}
        dx[i]=ax;dy[i]=ay;dz[i]=az;
      }
      for(let i=0;i<n;i++){
        let a=-dx[i],b=-dy[i],c=-dz[i];
        const m=Math.sqrt(a*a+b*b+c*c),mx=D*.35;if(m>mx){const k=mx/m;a*=k;b*=k;c*=k}
        px[i]-=a;py[i]-=b;pz[i]-=c;this.collide(i);
      }
    }
    // 速度・摩擦・はね返り
    const idt=1/dt,spl=this.splash;
    for(let i=0;i<n;i++){
      const hit=this.collide(i);
      const ovy=vy[i];
      if(hit&1){const a=lx[i],b=ly[i],c=lz[i],mu=.03; // コップの動きに少し引きずられる
        px[i]+=mu*(M[0]*a+M[1]*b+M[2]*c+M[9]-px[i]);py[i]+=mu*(M[3]*a+M[4]*b+M[5]*c+M[10]-py[i]);pz[i]+=mu*(M[6]*a+M[7]*b+M[8]*c+M[11]-pz[i]);}
      vx[i]=(px[i]-x[i])*idt;vy[i]=(py[i]-y[i])*idt;vz[i]=(pz[i]-z[i])*idt;
      const s=Math.sqrt(vx[i]*vx[i]+vy[i]*vy[i]+vz[i]*vz[i]);if(s>22){const k=22/s;vx[i]*=k;vy[i]*=k;vz[i]*=k}
      if(st[i]===0&&py[i]<PR*1.6){
        if(ovy<-3&&y[i]>PR*2.2){const r=rnd(),q=-ovy*spl; // 床にたたきつけられた粒
          if(r<.55){const jet=r<(nn[i]<22?.34:.12);vy[i]=q*(jet?.7+1.6*rnd():.15+.5*rnd()*rnd());const an=rnd()*6.283,k=q*(jet?.75:.35)*rnd();vx[i]+=Math.cos(an)*k;vz[i]+=Math.sin(an)*k}}
        else{const sp=Math.sqrt(vx[i]*vx[i]+vz[i]*vz[i]),few=nn[i]<10?1.6:1; // 薄い水ほど床に引き止められる
          let k=Math.exp(-dt*7*few);const sub=dt*2.2*few;k*=sp>sub?1-sub/sp:0;vx[i]*=k;vz[i]*=k}
      }
      x[i]=px[i];y[i]=py[i];z[i]=pz[i];
    }
    // 粘性(XSPH) + 表面張力のような引き合い
    for(let i=0;i<n;i++){
      let a=0,b=0,c=0,w=0,ca=0,cb=0,cc=0;const o=i*MAXN;
      for(let k=0;k<nn[i];k++){const j=nb[o+k],ex=x[j]-x[i],ey=y[j]-y[i],ez=z[j]-z[i],r2=ex*ex+ey*ey+ez*ez;
        if(r2<H2){const q=1-r2/H2,g=q*q*q;a+=g*(vx[j]-vx[i]);b+=g*(vy[j]-vy[i]);c+=g*(vz[j]-vz[i]);w+=g;
          const r=Math.sqrt(r2);if(r>D*1.0){const f=(r-D)*(HR-r)/(r*D*D);ca+=f*ex;cb+=f*ey;cc+=f*ez}}}
      const v=.05/(1),co=dt*40;dx[i]=v*a+co*ca/D*.06;dy[i]=v*b+co*cb/D*.06;dz[i]=v*c+co*cc/D*.06;
    }
    for(let i=0;i<n;i++){vx[i]+=dx[i];vy[i]+=dy[i];vz[i]+=dz[i]}
    this.t+=dt;
  }
}
