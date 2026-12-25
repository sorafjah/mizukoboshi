import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {Sim,CUP,DT,SPACING,TPOKE} from './sim.js';
const $=id=>document.getElementById(id);
const stage=$('stage');
const R=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
R.autoClear=false;R.outputColorSpace=THREE.LinearSRGBColorSpace;R.toneMapping=THREE.NoToneMapping;
stage.prepend(R.domElement);
const gl=R.getContext();
const FT=gl.getExtension('EXT_color_buffer_float')?THREE.FloatType:THREE.HalfFloatType;
gl.getExtension('EXT_color_buffer_half_float');
const cam=new THREE.PerspectiveCamera(36,1,.3,60);
const ctl=new OrbitControls(cam,R.domElement);
ctl.enableDamping=true;ctl.dampingFactor=.08;ctl.minDistance=2.2;ctl.maxDistance=15;ctl.maxPolarAngle=1.5;
ctl.enablePan=true;ctl.zoomToCursor=true;

const sim=new Sim();
const MAXP=8192;
// ---- 共通GLSL ----
const ENV=`
vec3 env(vec3 d){ // 窓のある明るい部屋
  float u=d.y*.5+.5;
  vec3 c=mix(vec3(.30,.25,.21),vec3(.62,.66,.70),smoothstep(.35,.75,u));
  c=mix(c,vec3(.80,.83,.86),smoothstep(.75,1.,u));
  // 壁に並んだ窓
  float az=atan(-d.z,-d.x),el=asin(clamp(d.y,-1.,1.));
  if(az>-.12&&az<2.32&&el>.2){float q=(az-.08)/.6,k=fract(q)-.5;vec2 p=vec2(k*.6,el-.62);
    vec2 a=smoothstep(vec2(.155,.225),vec2(.13,.2),abs(p));
    float bars=smoothstep(.006,.018,abs(p.x))*smoothstep(.006,.018,abs(p.y-.03));
    c+=vec3(3.9,3.85,3.7)*a.x*a.y*bars*step(0.,q)*step(q,4.);}
  float s=smoothstep(.93,.97,dot(d,normalize(vec3(.8,.35,.5))));
  c+=vec3(.7,.72,.8)*s;
  return c;
}
vec3 tone(vec3 c){c*=1.02;c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(1./2.2));}
`;
// ---- 床 ----
function wood(){
  const c=document.createElement('canvas');c.width=c.height=1024;const g=c.getContext('2d');
  let s=5;const r=()=>(s=(s*16807)%2147483647)/2147483647;
  const rows=6,h=1024/rows;
  for(let i=0;i<rows;i++){const off=r()*1024;
    for(let k=0;k<2;k++){const X=(off+k*512)%1024,l=33+r()*9,hu=23+r()*5;
      for(const xx of[X,X-1024]){g.save();g.beginPath();g.rect(xx,i*h,512,h);g.clip();
        g.fillStyle=`hsl(${hu} 27% ${l}%)`;g.fillRect(xx,i*h,512,h);
        const s0=s;s=1000+i*97+k*31;
        const cy=i*h+h*(.2+.6*r()),w=60+r()*120,cx=xx+r()*512;
        for(let n=0;n<46;n++){const y=i*h+h*n/46+r()*3;g.strokeStyle=`hsla(${hu-5} 34% ${15+r()*14}% / ${.05+r()*.17})`;g.lineWidth=.6+r()*1.9;
          g.beginPath();for(let x=0;x<=512;x+=16){const d=(xx+x-cx)/w,b=Math.exp(-d*d)*16*Math.sign(y-cy);const Y=y+b+Math.sin(x*.011+n*.13)*2.4;x?g.lineTo(xx+x,Y):g.moveTo(xx+x,Y)}g.stroke()}
        for(let n=0;n<110;n++){g.fillStyle=`hsla(${hu-6} 35% 12% / ${.08+r()*.14})`;g.fillRect(xx+r()*512,i*h+r()*h,6+r()*26,1)}
        g.fillStyle='rgba(22,12,6,.6)';g.fillRect(xx,i*h,1.6,h);g.restore();s=s0;}}
    g.fillStyle='rgba(22,12,6,.65)';g.fillRect(0,i*h,1024,2);g.fillStyle='rgba(255,240,215,.10)';g.fillRect(0,i*h+2,1024,1.4);
  }
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=R.capabilities.getMaxAnisotropy();t.colorSpace=THREE.SRGBColorSpace;return t;
}
// 床の水たまり(R:水の高さ)と影(G)を入れる格子
const GX=288,GZ=256,CS=.031,X0=-3.4,Z0=-GZ*CS/2;
const hgt=new Float32Array(GX*GZ),raw=new Float32Array(GX*GZ),shw=new Float32Array(GX*GZ),shs=new Float32Array(GX*GZ),wet=new Float32Array(GX*GZ);
const gd=new Uint16Array(GX*GZ*4);
const gtex=new THREE.DataTexture(gd,GX,GZ,THREE.RGBAFormat,THREE.HalfFloatType);
gtex.minFilter=gtex.magFilter=THREE.LinearFilter;
const gridU={tG:{value:gtex},gB:{value:new THREE.Vector4(X0,Z0,GX*CS,GZ*CS)}};
const bgScene=new THREE.Scene();
const floor=new THREE.Mesh(new THREE.PlaneGeometry(80,80).rotateX(-Math.PI/2),new THREE.ShaderMaterial({
  uniforms:{map:{value:wood()},...gridU},
  vertexShader:`varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
  fragmentShader:ENV+`varying vec3 w;uniform sampler2D map,tG;uniform vec4 gB;
  void main(){
    vec3 a=texture2D(map,w.xz/4.6).rgb;
    vec3 v=normalize(w-cameraPosition);
    float l=.85+.75*exp(-dot(w.xz-vec2(-.2,-.8),w.xz-vec2(-.2,-.8))*.035);
    vec2 g=(w.xz-gB.xy)/gB.zw;vec4 q=texture2D(tG,g);
    vec2 e=smoothstep(vec2(0.),vec2(.05),g)*smoothstep(vec2(0.),vec2(.05),1.-g);q*=e.x*e.y;
    float we=clamp(q.b,0.,1.);
    a*=1.-.2*we;
    vec3 c=a*l*(1.-.5*q.g);
    float f=.035+.5*pow(1.-max(-v.y,0.),5.);
    vec3 rd=reflect(v,vec3(0,1,0));
    c+=mix(vec3(.55,.56,.58),vec3(1.5,1.45,1.38),smoothstep(.72,1.,dot(rd,normalize(vec3(-.6,.6,-.5)))))*f*.6;
    float d=length(w.xz-cameraPosition.xz*.0);
    c=mix(c,vec3(.63,.60,.57),smoothstep(9.,24.,d));
    gl_FragColor=vec4(c,1.);}`}));
bgScene.add(floor);bgScene.background=new THREE.Color().setRGB(.63,.60,.57);
// ---- ガラスのコップ ----
const {H,Rb,Rt,wall,base}=CUP;
function cupGeo(){const p=[],v=(x,y)=>p.push(new THREE.Vector2(x,y)),ro=y=>Rb+(Rt-Rb)*y/H;
  v(1e-4,.012);v(Rb*.8,.012);v(Rb*.88,0);v(Rb-.03,0);v(Rb-.012,.005);v(Rb-.002,.02);v(ro(.04),.04);
  for(let i=1;i<=10;i++)v(ro(H*i/10*.985),H*i/10*.985);
  for(let i=1;i<=5;i++){const a=Math.PI*i/6;v(ro(H)-wall/2+Math.cos(a)*wall/2,H-.017+Math.sin(a)*.017)}
  for(let i=10;i>=1;i--){const y=base+.05+(H-base-.07)*i/10;v(ro(y)-wall,y)}
  v(ro(.08)-wall-.006,base+.02);v(ro(.08)-wall-.03,base);v(1e-4,base);
  const g=new THREE.LatheGeometry(p,72),c=g.attributes.position.count,a=new Float32Array(c);for(let i=0;i<c;i++)a[i]=i%p.length>=22?1:0;g.setAttribute('inr',new THREE.BufferAttribute(a,1));return g}
const gVS=`attribute float inr;varying float iv;varying vec3 n,w;void main(){iv=inr;vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;n=mat3(modelMatrix)*normal;gl_Position=projectionMatrix*viewMatrix*p;}`;
const gFS=ENV+`varying float iv;varying vec3 n,w;uniform float hdr;
 void main(){vec3 v=normalize(w-cameraPosition),N=normalize(n);if(dot(N,v)>0.)N=-N;
  float c=max(dot(-v,N),0.),f=.04+.96*pow(1.-c,5.);
  float edge=pow(1.-c,4.5);
  vec3 e=env(reflect(v,N));
  float k=(1.-.85*clamp(iv,0.,1.))*(hdr>.5?.25:1.);f*=k;edge*=mix(1.,.5,iv);vec3 col=e*f+vec3(.32,.40,.40)*edge*.55;
  float a=clamp(f+edge*.5+.03,0.,1.);
  if(hdr>.5)gl_FragColor=vec4(col,a);
  else gl_FragColor=vec4(tone(col/max(a,.03))*a,a);}`;
const gm=(side,hdr)=>new THREE.ShaderMaterial({vertexShader:gVS,fragmentShader:gFS,uniforms:{hdr:{value:hdr}},side,transparent:true,depthWrite:false,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor});
const cg=cupGeo(),cupB=new THREE.Mesh(cg,gm(THREE.BackSide,1)),cupF=new THREE.Mesh(cg,gm(THREE.FrontSide,0));
cupB.matrixAutoUpdate=cupF.matrixAutoUpdate=false;cupB.frustumCulled=cupF.frustumCulled=false;bgScene.add(cupB);
const fgScene=new THREE.Scene();fgScene.add(cupF);
// ---- つつく指 ----  原点=指先、+x がつつく向き
const V=(x,y,z)=>new THREE.Vector3(x,y,z);
// 手: たくさんの丸みをなめらかに溶け合わせた1つの面として作る（親指が上、手の甲がこちら向き）
const roll=-.5,cr=Math.cos(roll),sr=Math.sin(roll),Q=(x,y,z)=>[x<-.55?x-.17:x,y*cr-z*sr,y*sr+z*cr];
const tube=(p,r)=>p.slice(1).map((q,i)=>[...p[i],...q,r[i],r[i+1]]);
const smin=(a,b,k)=>{const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25};
const PALM=[
  ...tube([Q(-.84,.05,0),Q(-1.42,.03,-.05)],[.135,.17]),...tube([Q(-.85,-.11,.015),Q(-1.42,-.02,-.04)],[.14,.17]),
  ...tube([Q(-.89,-.26,0),Q(-1.42,-.07,-.05)],[.132,.165]),...tube([Q(-.95,-.39,-.03),Q(-1.42,-.11,-.06)],[.118,.155]),
  ...tube([Q(-1.0,.1,-.14),Q(-1.38,.0,-.1)],[.13,.16]),
  ...tube([Q(-1.4,-.03,-.05),[-1.95,.13,0],[-2.47,.38,0]],[.175,.165,.18])];
const FING=[
  tube([Q(-.84,.05,0),Q(-.52,.045,.012),Q(-.27,.025,.006),[-.08,0,0]],[.128,.108,.096,.08]),
  tube([Q(-.86,-.11,.01),Q(-.6,-.12,-.1),Q(-.66,-.12,-.32),Q(-.86,-.11,-.3)],[.128,.112,.1,.088]),
  tube([Q(-.9,-.26,0),Q(-.66,-.275,-.1),Q(-.71,-.27,-.31),Q(-.9,-.25,-.29)],[.122,.107,.096,.085]),
  tube([Q(-.95,-.39,-.03),Q(-.75,-.41,-.11),Q(-.79,-.4,-.28),Q(-.94,-.38,-.27)],[.11,.095,.086,.077]),
  tube([Q(-1.3,.05,-.1),Q(-1.06,.14,-.14),Q(-.84,.16,-.17),Q(-.66,.11,-.185)],[.15,.12,.102,.088])];
const segs=(S,k,x,y,z)=>{let d=9;for(const s of S){const ax=s[3]-s[0],ay=s[4]-s[1],az=s[5]-s[2],px=x-s[0],py=y-s[1],pz=z-s[2];
  let h=(px*ax+py*ay+pz*az)/(ax*ax+ay*ay+az*az);h=h<0?0:h>1?1:h;
  const X=px-h*ax,Y=py-h*ay,Z=pz-h*az,e=Math.sqrt(X*X+Y*Y+Z*Z)-s[6]-(s[7]-s[6])*h;d=d>8?e:smin(d,e,k)}return d};
const sdf=(x,y,z)=>{let f=segs(FING[0],.012,x,y,z);for(let i=1;i<5;i++)f=smin(f,segs(FING[i],.1,x,y,z),i===1?.07:i===4?.06:.13);return smin(f,segs(PALM,.2,x,y,z),.17)};
function skin(){ // サーフェスネット法で面にする
  const s=.024,o=[-2.38,-.8,-.72],N=[102,66,56],id=(i,j,k)=>(k*N[1]+j)*N[0]+i,F=new Float32Array(N[0]*N[1]*N[2]),I=new Int32Array(F.length).fill(-1),P=[],T=[];
  for(let k=0;k<N[2];k++)for(let j=0;j<N[1];j++)for(let i=0;i<N[0];i++)F[id(i,j,k)]=sdf(o[0]+i*s,o[1]+j*s,o[2]+k*s);
  const C=[];for(let c=0;c<8;c++)C.push([c&1,c>>1&1,c>>2&1]);
  const E=[];for(let a=0;a<8;a++)for(const b of[1,2,4])if(!(a&b))E.push([a,a|b]);
  for(let k=0;k<N[2]-1;k++)for(let j=0;j<N[1]-1;j++)for(let i=0;i<N[0]-1;i++){
    const v=C.map(c=>F[id(i+c[0],j+c[1],k+c[2])]);let n=0,x=0,y=0,z=0;
    for(const[a,b]of E)if(v[a]<0!==v[b]<0){const t=v[a]/(v[a]-v[b]);n++;x+=C[a][0]+t*(C[b][0]-C[a][0]);y+=C[a][1]+t*(C[b][1]-C[a][1]);z+=C[a][2]+t*(C[b][2]-C[a][2])}
    if(n){I[id(i,j,k)]=P.length/3;P.push(o[0]+(i+x/n)*s,o[1]+(j+y/n)*s,o[2]+(k+z/n)*s)}}
  const D=[[1,0,0],[0,1,0],[0,0,1]];
  for(let k=1;k<N[2]-1;k++)for(let j=1;j<N[1]-1;j++)for(let i=1;i<N[0]-1;i++)for(let a=0;a<3;a++){
    const p=F[id(i,j,k)]<0,d=D[a];if(p===F[id(i+d[0],j+d[1],k+d[2])]<0)continue;
    const u=D[(a+1)%3],w=D[(a+2)%3],g=(m,n)=>I[id(i-m*u[0]-n*w[0],j-m*u[1]-n*w[1],k-m*u[2]-n*w[2])];
    const q=[g(1,1),g(0,1),g(0,0),g(1,0)];if(q.some(e=>e<0))continue;
    p?T.push(q[0],q[1],q[2],q[0],q[2],q[3]):T.push(q[0],q[2],q[1],q[0],q[3],q[2])}
  const nr=[],e=.012;
  for(let i=0;i<P.length;i+=3){let[x,y,z]=[P[i],P[i+1],P[i+2]],gx,gy,gz,l;
    for(let t=0;t<2;t++){gx=sdf(x+e,y,z)-sdf(x-e,y,z);gy=sdf(x,y+e,z)-sdf(x,y-e,z);gz=sdf(x,y,z+e)-sdf(x,y,z-e);l=Math.hypot(gx,gy,gz)||1;
      const d=sdf(x,y,z);x-=d*gx/l;y-=d*gy/l;z-=d*gz/l}
    P[i]=x;P[i+1]=y;P[i+2]=z;nr.push(gx/l,gy/l,gz/l)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(nr,3));g.setIndex(T);return g;
}
// そで: ふちが丸く折り返した筒
const sleeve=new THREE.LatheGeometry([[.17,.12],[.19,.03],[.225,0],[.262,.02],[.28,.08],[.282,.2],[.272,.27],[.262,.3],[.272,.34],[.29,.5],[.34,1.7]].map(p=>new THREE.Vector2(...p)),48)
  .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0,1,0),V(-.52,.25,0).normalize())).translate(-1.89,.103,0);
const hm=(col,sh)=>new THREE.ShaderMaterial({side:THREE.DoubleSide,uniforms:{col:{value:new THREE.Color().setRGB(...col)},sh:{value:new THREE.Color().setRGB(...sh)}},
 vertexShader:`varying vec3 n,w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;n=mat3(modelMatrix)*normal;gl_Position=projectionMatrix*viewMatrix*p;}`,
 fragmentShader:ENV+`varying vec3 n,w;uniform vec3 col,sh;void main(){vec3 N=normalize(n),v=normalize(w-cameraPosition);if(dot(N,v)>0.)N=-N;
  float d=smoothstep(-.6,1.,dot(N,normalize(vec3(-.5,.8,.1)))),rim=pow(1.-max(dot(-v,N),0.),3.);
  vec3 c=mix(sh,col,d)+col*rim*.12;gl_FragColor=vec4(tone(c),1.);}`});
const finger=new THREE.Group();finger.add(new THREE.Mesh(skin(),hm([.6,.335,.225],[.23,.095,.058])),new THREE.Mesh(sleeve,hm([.09,.17,.27],[.03,.06,.11])));
finger.visible=false;fgScene.add(finger);
const PY=1.08, PX=CUP.x0-(Rb+(Rt-Rb)*PY/H)-wall*.2; // つつく位置
const ease=a=>{a=Math.max(0,Math.min(1,a));return a*a*(3-2*a)};
function moveFinger(){
  const t=sim.t;finger.visible=sim.tipping&&t<1.45;if(!finger.visible)return;
  let d,up=0; // d: 指先とコップのすきま
  if(t<.34){d=1.5-1.32*ease(t/.34);up=.35*(1-ease(t/.34))}
  else if(t<.54)d=.18+.1*ease((t-.34)/.2);                 // いったん引いて
  else if(t<TPOKE){const a=(t-.54)/(TPOKE-.54);d=.28*(1-a*a)} // つん
  else if(t<TPOKE+.07)d=-.13*ease((t-TPOKE)/.07);
  else{const a=ease((t-TPOKE-.2)/.6);d=-.13+1.9*a;up=.5*a}
  finger.position.set(PX-d,PY+up,0);
}
// ---- 粒子 ----
const pg=new THREE.BufferGeometry(),pos=new Float32Array(MAXP*3),siz=new Float32Array(MAXP);
pg.setAttribute('position',new THREE.BufferAttribute(pos,3).setUsage(THREE.DynamicDrawUsage));
pg.setAttribute('s',new THREE.BufferAttribute(siz,1).setUsage(THREE.DynamicDrawUsage));
const VH={value:1},CD={value:5};
const ptVS=`attribute float s;varying vec3 vp;varying float r;uniform float vh;void main(){vec4 p=viewMatrix*vec4(position,1.);vp=p.xyz;r=s;gl_Position=projectionMatrix*p;gl_PointSize=s<=.001?0.:max(1.5,s*vh*projectionMatrix[1][1]/-p.z);if(s<=.001)gl_Position=vec4(9.,9.,9.,1.);}`;
const puVS=`varying vec3 w;void main(){w=position;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;
const puFS=`varying vec3 w;uniform sampler2D tG;uniform vec4 gB;
 float hh(vec2 p){vec2 s=vec2(${GX}.,${GZ}.),q=(p-gB.xy)/gB.zw*s-.5,f=fract(q);q-=f;
 vec2 a=f*f,b=a*f,w0=(1.-3.*f+3.*a-b)/6.,w1=(4.-6.*a+3.*b)/6.,w3=b/6.,w2=1.-w0-w1-w3,g0=w0+w1,g1=w2+w3,h0=(q-.5+w1/g0)/s,h1=(q+1.5+w3/g1)/s;
 return g0.y*(g0.x*texture2D(tG,h0).r+g1.x*texture2D(tG,vec2(h1.x,h0.y)).r)+g1.y*(g0.x*texture2D(tG,vec2(h0.x,h1.y)).r+g1.x*texture2D(tG,h1).r);}`;
const dScene=new THREE.Scene(),tScene=new THREE.Scene();
const pD=new THREE.Points(pg,new THREE.ShaderMaterial({uniforms:{vh:VH,cd:CD},vertexShader:ptVS,
 fragmentShader:`varying vec3 vp;varying float r;uniform float cd;uniform mat4 projectionMatrix;void main(){vec2 q=gl_PointCoord*2.-1.;q.y=-q.y;float d=dot(q,q);if(d>1.)discard;
 float z=vp.z+r*sqrt(1.-d);vec4 c=projectionMatrix*vec4(vp.xy+q*r,z,1.);gl_FragDepth=c.z/c.w*.5+.5;gl_FragColor=vec4(z+cd,1.,0.,1.);}`}));
const TM={value:1};
const pT=new THREE.Points(pg,new THREE.ShaderMaterial({uniforms:{vh:VH,tm:TM},vertexShader:ptVS.replace('float r;','float r;uniform float tm;').replace('r=s;','r=s*tm;').replace('s*vh','s*tm*vh'),depthTest:false,depthWrite:false,transparent:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
 fragmentShader:`varying float r;varying vec3 vp;void main(){vec2 q=gl_PointCoord*2.-1.;float d=dot(q,q);if(d>1.)discard;gl_FragColor=vec4(r*(1.-d)*.62);}`}));
const plg=new THREE.PlaneGeometry(GX*CS,GZ*CS).rotateX(-Math.PI/2).translate(X0+GX*CS/2,0,0);
const uD=new THREE.Mesh(plg,new THREE.ShaderMaterial({uniforms:{...gridU,cd:CD},vertexShader:puVS,
 fragmentShader:puFS+`uniform float cd;uniform mat4 projectionMatrix;void main(){float h=hh(w.xz);if(h<.0035)discard;vec3 d=cameraPosition-w;vec3 p=w+d*(h/max(d.y,.05*length(d)));vec4 v=viewMatrix*vec4(p,1.);vec4 c=projectionMatrix*v;gl_FragDepth=c.z/c.w*.5+.5;gl_FragColor=vec4(v.z+cd,1.,0.,1.);}`}));
const uT=new THREE.Mesh(plg,new THREE.ShaderMaterial({uniforms:gridU,vertexShader:puVS,depthTest:false,depthWrite:false,transparent:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
 fragmentShader:puFS+`void main(){float h=hh(w.xz);if(h<.0035)discard;vec3 d=normalize(cameraPosition-w);gl_FragColor=vec4(h/max(d.y,.35));}`}));
for(const o of[pD,pT,uD,uT])o.frustumCulled=false;
// 静かな水面: 倒れはじめるまでは平らな水のかたまりを重ね、傾くと沈めて粒子へ引き渡す
const bodyLv={value:.9};
const body=new THREE.Mesh(new THREE.LatheGeometry([[1e-4,0],[1,0],[1,.25],[1,.5],[1,.75],[1,1],[1e-4,1]].map(a=>new THREE.Vector2(...a)),64),new THREE.ShaderMaterial({uniforms:{cd:CD,lv:bodyLv},side:THREE.DoubleSide,
 vertexShader:`uniform float lv;varying float z;void main(){float y=mix(${(base+.004).toFixed(3)},lv,position.y);float r=${Rb.toFixed(3)}+${((Rt-Rb)/H).toFixed(5)}*y-${(wall+.004).toFixed(3)};vec4 p=viewMatrix*modelMatrix*vec4(position.x*r,y,position.z*r,1.);z=p.z;gl_Position=projectionMatrix*p;}`,
 fragmentShader:`uniform float cd;varying float z;void main(){gl_FragColor=vec4(z+cd,1.,1.,1.);}`}));
body.matrixAutoUpdate=false;body.frustumCulled=false;let lv0=.9;
dScene.add(pD,uD,body);tScene.add(pT,uT);
// ---- 画面空間の処理 ----
const nz={minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter};
const bgRT=new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,samples:4,generateMipmaps:false});
const dA=new THREE.WebGLRenderTarget(4,4,{type:FT,...nz}),dB=new THREE.WebGLRenderTarget(4,4,{type:FT,...nz,depthBuffer:false});
const tRT=new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,depthBuffer:false});
const fsq=new THREE.Mesh(new THREE.PlaneGeometry(2,2));fsq.frustumCulled=false;const fScene=new THREE.Scene();fScene.add(fsq);const ocam=new THREE.Camera();
const qVS=`varying vec2 uv_;void main(){uv_=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
const blurM=new THREE.ShaderMaterial({uniforms:{t:{value:null},dir:{value:new THREE.Vector2()},cd:CD,ps:{value:1},wr:{value:.1}},vertexShader:qVS,depthTest:false,depthWrite:false,
 fragmentShader:`uniform sampler2D t;uniform vec2 dir;uniform float cd,ps,wr;
 void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 c=texelFetch(t,p,0);if(c.g<.5){gl_FragColor=vec4(0.);return;}
  float z=c.r,R=clamp(wr*ps/max(cd-z,.5),1.,22.);int n=int(ceil(R));float s=z,w=1.,sg=R*.5,lo=z-.13,hi=z+.05;ivec2 D=ivec2(dir),S=textureSize(t,0);
  for(int i=1;i<=22;i++){if(i>n)break;float g=exp(-float(i*i)/(2.*sg*sg));
   ivec2 pa=p+D*i,pb=p-D*i;
   vec4 a=texelFetch(t,clamp(pa,ivec2(0),S-1),0),b=texelFetch(t,clamp(pb,ivec2(0),S-1),0);
   bool oa=a.g>.5&&a.r>lo&&a.r<z+.13,ob=b.g>.5&&b.r>lo&&b.r<z+.13;
   if(oa&&ob){s+=g*(min(a.r,hi)+min(b.r,hi));w+=2.*g;}
   else if(oa!=ob){s+=g*.0;}
  }
  gl_FragColor=vec4(s/w,1.,c.b,1.);}`});
const compM=new THREE.ShaderMaterial({uniforms:{tD:{value:null},tT:{value:tRT.texture},tB:{value:bgRT.texture},cd:CD,iP:{value:new THREE.Matrix4()},P:{value:new THREE.Matrix4()},iV:{value:new THREE.Matrix4()},rs:{value:new THREE.Vector2()}},vertexShader:qVS,depthFunc:THREE.AlwaysDepth,
 fragmentShader:ENV+`varying vec2 uv_;uniform sampler2D tD,tT,tB;uniform float cd;uniform mat4 iP,P,iV;uniform vec2 rs;
 vec3 vpos(vec2 u,float z){vec2 n=u*2.-1.;return vec3(n.x*iP[0][0],n.y*iP[1][1],-1.)*(-z);}
 vec2 dz(ivec2 p){vec4 c=texelFetch(tD,clamp(p,ivec2(0),textureSize(tD,0)-1),0);return vec2(c.r-cd,c.g);}
 void main(){
  vec3 bg=texture2D(tB,uv_).rgb;ivec2 p=ivec2(uv_*rs);vec2 c=dz(p);
  if(c.y<.5){gl_FragColor=vec4(tone(bg),1.);gl_FragDepth=1.;return;}
  vec2 px=1./rs;vec3 o=vpos(uv_,c.x);
  vec2 r=dz(p+ivec2(1,0)),l=dz(p-ivec2(1,0)),u=dz(p+ivec2(0,1)),d=dz(p-ivec2(0,1));
  vec3 a1=vpos(uv_+vec2(px.x,0),r.x)-o,a2=o-vpos(uv_-vec2(px.x,0),l.x),b1=vpos(uv_+vec2(0,px.y),u.x)-o,b2=o-vpos(uv_-vec2(0,px.y),d.x);
  bool ra=r.y>.5,la=l.y>.5,ub=u.y>.5,db=d.y>.5;
  vec3 dx=(ra&&la)?(abs(a1.z-a2.z)<.02?(a1+a2)*.5:abs(a1.z)<abs(a2.z)?a1:a2):ra?a1:la?a2:vec3(px.x,0,0);
  vec3 dy=(ub&&db)?(abs(b1.z-b2.z)<.02?(b1+b2)*.5:abs(b1.z)<abs(b2.z)?b1:b2):ub?b1:db?b2:vec3(0,px.y,0);
  vec3 n=normalize(cross(dx,dy)),v=normalize(o);
  if(dot(n,v)>0.)n=normalize(n-v*dot(n,v)*1.02);
  float bd=texelFetch(tD,p,0).b,th=max(texture2D(tT,uv_).r,.22*bd);
  float cs=clamp(dot(-v,n),0.,1.),F=.02+.98*pow(1.-cs,5.);
  // 屈折: 水面で曲がった視線が水の厚みぶん進んだ先を見る
  vec3 rf=refract(v,n,1./1.33);vec3 q=o+rf*min(th,.9)*1.1;vec4 qc=P*vec4(q,1.);vec2 ru=clamp(qc.xy/qc.w*.5+.5,vec2(.002),vec2(.998));
  vec3 re=texture2D(tB,ru).rgb;
  vec3 ab=exp(-vec3(.72,.24,.15)*th*1.15);
  vec3 body=re*ab+vec3(.10,.20,.24)*(1.-exp(-th*th*2.))*.5;
  vec3 N=mat3(iV)*n,V=mat3(iV)*v;vec3 rr=reflect(V,N);
  vec3 er=env(rr);er=er/(1.+max(er-1.,0.)*.05);vec3 col=mix(body,er,F);
  float ed=smoothstep(.002,.03,th);col=mix(bg,col,ed);
  gl_FragColor=vec4(tone(col),1.);
  vec4 cl=P*vec4(o,1.);gl_FragDepth=cl.z/cl.w*.5+.5;}`});
// ---- 格子の更新 ----
const cupPts=[];{const N=1500;for(let i=0;i<N;i++){const a=i*2.39996,f=(i+.5)/N;if(i%8===0){const r=Rb*Math.sqrt((i/8%180)/180);cupPts.push(r*Math.cos(a),.03,r*Math.sin(a))}else{const y=H*f,r=Rb+(Rt-Rb)*f;cupPts.push(r*Math.cos(a),y,r*Math.sin(a))}}}
const LX=.42,LZ=.4; // 影ののびる向き(高さ1あたり)
const toH=THREE.DataUtils.toHalfFloat;
const RK=SPACING*2.6,RC=Math.ceil(RK/CS);
function grid(k){
  raw.fill(0);shw.fill(0);const n=sim.n,{x,y,z,st}=sim;
  const sh=(X,Z,w)=>{const u=(X-X0)/CS-.5,v=(Z-Z0)/CS-.5,i=u|0,j=v|0;if(i<1||j<1||i>GX-3||j>GZ-3)return;const a=u-i,b=v-j,o=j*GX+i;shw[o]+=w*(1-a)*(1-b);shw[o+1]+=w*a*(1-b);shw[o+GX]+=w*(1-a)*b;shw[o+GX+1]+=w*a*b};
  for(let p=0;p<n;p++){
    const Y=y[p];if(Y>.03)sh(x[p]+Y*LX,z[p]+Y*LZ,.16);
    if(st[p]===1||Y>.19)continue;
    const m=Y<.07?1:1-(Y-.07)/.12;
    const u=(x[p]-X0)/CS-.5,v=(z[p]-Z0)/CS-.5,i0=Math.round(u),j0=Math.round(v);
    if(i0<RC+1||j0<RC+1||i0>GX-RC-2||j0>GZ-RC-2)continue;
    for(let j=j0-RC;j<=j0+RC;j++)for(let i=i0-RC;i<=i0+RC;i++){const a=(i-u)*CS,b=(j-v)*CS,q=1-(a*a+b*b)/(RK*RK);if(q>0)raw[j*GX+i]+=m*q*q}
  }
  for(let t=0;t<2;t++){
    for(let j=1;j<GZ-1;j++)for(let o=j*GX+1,e=j*GX+GX-1;o<e;o++)shs[o]=(raw[o-1]+2*raw[o]+raw[o+1])*.25;
    for(let j=1;j<GZ-1;j++)for(let o=j*GX+1,e=j*GX+GX-1;o<e;o++)raw[o]=(shs[o-GX]+2*shs[o]+shs[o+GX])*.25;}
  const M=sim.M;for(let p=0;p<cupPts.length;p+=3){const a=cupPts[p],b=cupPts[p+1],c=cupPts[p+2];const Y=M[3]*a+M[4]*b+M[5]*c+M[10];sh(M[0]*a+M[1]*b+M[2]*c+M[9]+Y*LX,M[6]*a+M[7]*b+M[8]*c+M[11]+Y*LZ,.36)}
  moveFinger();
  if(finger.visible){const f=finger.position;for(const[a,b,c,q]of[[-.1,0,0,.5],[-.3,.03,0,.6],[-.55,.08,0,.6],[-.8,0,.1,1.4],[-.8,0,.35,1.2],[-1.1,.1,.15,1.8],[-1.45,.25,.18,1.6],[-1.85,.45,.18,1.6],[-2.3,.65,.18,1.6]]){const Y=f.y+b;sh(f.x+a+Y*LX,f.z+c+Y*LZ,q)}}
  for(let t=0;t<2;t++){ // 影をぼかす
    for(let j=1;j<GZ-1;j++)for(let o=j*GX+2,e=j*GX+GX-2;o<e;o++)shs[o]=(shw[o-2]+2*shw[o-1]+2*shw[o]+2*shw[o+1]+shw[o+2])*.125;
    for(let j=2;j<GZ-2;j++)for(let o=j*GX+2,e=j*GX+GX-2;o<e;o++)shw[o]=(shs[o-2*GX]+2*shs[o-GX]+2*shs[o]+2*shs[o+GX]+shs[o+2*GX])*.125;
  }
  for(let o=0,g=0;o<GX*GZ;o++,g+=4){
    const s=raw[o];let h=s>.3?.06*Math.sqrt(1-Math.exp(-(s-.3)*2.6))+Math.min(.05,Math.max(0,s-4.5)*.006):-.02*(.3-s)/.3;
    h=hgt[o]+=(h-hgt[o])*k;
    {const a=h<=0?0:h>.03?1:h/.03;wet[o]=a>wet[o]?a:Math.max(a,wet[o]*(1-.05*k));}
    const G=shw[o];
    gd[g]=toH(h>.003?h:Math.max(0,h));gd[g+1]=toH(G>0?1-Math.exp(-G*1.5):0);gd[g+2]=toH(wet[o]);
  }
  gtex.needsUpdate=true;
  const rr=SPACING*1.02,calm=sim.tipping?Math.min(1,.4+sim.th*4):.4;
  for(let p=0,q=0;p<n;p++,q+=3){pos[q]=x[p];pos[q+1]=y[p];pos[q+2]=z[p];
    let s=rr*(.86+.2*sim.rad[p]);if(st[p]===0){const nn=sim.nn[p];if(nn<6)s*=.55+.45*nn/6;
      const f=(y[p]-.05)/.07;s*=f<=0?0:f<1?f:1}else s*=calm;
    siz[p]=s}
  TM.value=sim.th<.3?1/calm:1;
  pg.attributes.position.needsUpdate=pg.attributes.s.needsUpdate=true;pg.setDrawRange(0,n);
  const m=cupB.matrix;m.set(M[0],M[1],M[2],M[9],M[3],M[4],M[5],M[10],M[6],M[7],M[8],M[11],0,0,0,1);cupF.matrix.copy(m);body.matrix.copy(m);body.matrixWorldNeedsUpdate=true;if(!sim.tipping){lv0=0;for(let i=0;i<n;i++)if(y[i]>lv0)lv0=y[i];lv0+=SPACING*.75}bodyLv.value=lv0-.5*sim.th;body.visible=sim.th<.6;cupB.matrixWorldNeedsUpdate=cupF.matrixWorldNeedsUpdate=true;
}
// ---- 描画 ----
let W=1,Hh=1,scale=1;
function resize(){
  W=stage.clientWidth;Hh=stage.clientHeight;const dpr=Math.min(devicePixelRatio||1,2)*scale;R.setPixelRatio(dpr);R.setSize(W,Hh);
  const w=Math.floor(W*dpr),h=Math.floor(Hh*dpr);bgRT.setSize(w,h);const q=Math.min(1,900/Math.max(w,h)*1.0+.0),k=Math.max(q,.7);
  const a=Math.max(2,Math.round(w*k)),b=Math.max(2,Math.round(h*k));dA.setSize(a,b);dB.setSize(a,b);tRT.setSize(a>>1,b>>1);compM.uniforms.rs.value.set(a,b);
  cam.aspect=W/Hh;cam.updateProjectionMatrix();
}
const C0=new THREE.Color(0,0,0);
function pass(sc,rt,c){R.setRenderTarget(rt);R.setClearColor(C0,0);R.clear();R.render(sc,c)}
function draw(){
  cam.updateMatrixWorld();CD.value=cam.position.distanceTo(ctl.target);
  pass(bgScene,bgRT,cam);
  VH.value=dA.height;pass(dScene,dA,cam);
  blurM.uniforms.ps.value=dA.height*cam.projectionMatrix.elements[5]*.5;
  fsq.material=blurM;
  for(let i=0;i<3;i++){blurM.uniforms.wr.value=[.2,.14,.07][i];
    blurM.uniforms.t.value=dA.texture;blurM.uniforms.dir.value.set(1,0);pass(fScene,dB,ocam);
    blurM.uniforms.t.value=dB.texture;blurM.uniforms.dir.value.set(0,1);R.setRenderTarget(dA);R.render(fScene,ocam);}
  VH.value=tRT.height;pass(tScene,tRT,cam);
  const u=compM.uniforms;u.tD.value=dA.texture;u.iP.value.copy(cam.projectionMatrixInverse);u.P.value.copy(cam.projectionMatrix);u.iV.value.copy(cam.matrixWorld);
  fsq.material=compM;R.setRenderTarget(null);R.clear();R.render(fScene,ocam);R.render(fgScene,cam);
}
// ---- 操作 ----
function home(){
  const a=W/Hh,wide=a>1.25;
  ctl.target.set(wide?.55:.5,.2,.1);
  const d=wide?8.5:a>.95?9:a>.8?9.5:a>.65?10.8:11.6;
  cam.position.copy(ctl.target).add(new THREE.Vector3(...(wide?[.2,.75,.9]:[.7,.85,.65])).normalize().multiplyScalar(d));ctl.update();
}
let state='ready',acc=0,last=0,speed=.5,dirty=true;
const btn=$('play');
function setState(s){state=s;btn.textContent={ready:'▶ 再生',run:'❚❚ 一時停止',pause:'▶ つづき',done:'↺ もう一度'}[s];btn.dataset.s=s;dirty=true}
function reset(){sim.push=+$('push').value;sim.splash=+$('splash').value;sim.init(+$('fill').value);wet.fill(0);hgt.fill(0);acc=0;grid(1);setState('ready')}
btn.onclick=()=>{if(state==='run')return setState('pause');if(state==='done')reset();if(state==='ready'){sim.push=+$('push').value;sim.start_()}setState('run')};
$('reset').onclick=reset;
// コップを直接タップしても「つん」できる
let down=null;
R.domElement.addEventListener('pointerdown',e=>down={x:e.clientX,y:e.clientY,t:performance.now()});
R.domElement.addEventListener('pointerup',e=>{
  if(!down||state!=='ready'||Math.hypot(e.clientX-down.x,e.clientY-down.y)>8||performance.now()-down.t>500)return;
  const b=R.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2),cam);
  if(ray.ray.intersectsBox(new THREE.Box3(V(CUP.x0-Rt-.15,0,-Rt-.15),V(CUP.x0+Rt+.15,H+.15,Rt+.15))))btn.onclick();
});$('view').onclick=()=>{home();dirty=true};
const names={push:v=>v<2.2?'そっと':v<4.2?'ふつう':v<6?'強め':'おもいきり',fill:v=>Math.round(v*100)+'%',splash:v=>v<.25?'ひかえめ':v<.65?'ふつう':'はげしい',speed:v=>v>=.99?'実際の速さ':(+v).toFixed(2).replace(/0$/,'')+'倍'};
for(const k in names){const e=$(k),o=$(k+'_');const f=()=>{o.textContent=names[k](+e.value);if(k==='splash')sim.splash=+e.value;if(k==='speed')speed=+e.value;if(k==='push'&&state==='ready')sim.push=+e.value};e.oninput=f;f();if(k==='fill')e.onchange=reset}
$('fold').onclick=()=>{const c=document.body.classList.toggle('fold');$('fold').textContent=c?'調整をひらく':'調整をとじる';$('fold').setAttribute('aria-expanded',!c);resize();dirty=true};
ctl.addEventListener('change',()=>dirty=true);
new ResizeObserver(()=>{resize();dirty=true}).observe(stage);
let slow=0;
function frame(now){
  requestAnimationFrame(frame);if(window.__manual)return;
  const dt=Math.min(.05,(now-last)/1000);last=now;ctl.update();
  if(state==='run'){acc+=dt*speed;const t0=performance.now();let k=0;
    while(acc>=DT){sim.step();acc-=DT;k++;if(performance.now()-t0>15){acc=Math.min(acc,DT);break}}
    if(k){grid(1-Math.pow(.72,k));dirty=true}
    if(sim.t>9.6)setState('done');
    // 重い端末では解像度を下げる
    if(dt>.034)slow++;else slow=Math.max(0,slow-1);if(slow>40&&scale>.6){scale*=.8;slow=0;resize()}
  }
  if(dirty){dirty=false;draw()}
}
resize();home();reset();$('load').remove();requestAnimationFrame(t=>{last=t;frame(t)});
window.__cup={finger,get state(){return state},cupB,cupF,dScene,sim,grid,draw,cam,ctl,reset,adv(n){for(let i=0;i<n;i++){sim.step();if(i%3===2)grid(1-Math.pow(.72,3))}draw()}};
