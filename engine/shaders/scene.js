import { viewWGSL, frameWGSL, trackReadWGSL } from './common.js';
export const treeVS = /* wgsl */`
@group(1) @binding(0) var<uniform> V: View; @group(1) @binding(1) var<storage,read> trees: array<vec2u>; @group(1) @binding(2) var<storage,read> clumps: array<Clump>; @group(1) @binding(3) var<storage,read> list: array<u32>; @group(1) @binding(4) var<storage,read> cnt: array<u32,16>; @group(1) @binding(5) var<storage,read> bounds: array<vec4f>;
struct Clump { pos: vec3f, len: f32, dir: vec3f, k: u32 }
override BIN: u32 = 0u; override VPC: u32 = 6u;
struct P { p: vec3f, n: vec3f, uv: vec2f, m: vec4f, base: vec3f }
fn clumpVert(tr: Tree, c: Clump, idx: f32, lim: f32, N: f32, vi: u32) -> P {
  let wid=f32(c.k&255u)/255.; let trunk=(c.k>>31u)==1u; let rnd=f32((c.k>>24u)&127u)/127.;
  if(idx>=lim&&!trunk){ return P(vec3f(0.,-1e5,0.),vec3f(0.,1.,0.),vec2f(0.),vec4f(0.),vec3f(0.)); }
  // Survivors grow as detail drops so covered area is preserved; the newest clumps fade in from nothing
  let g=select(pow(f32(FULL)/N,.5)*mix(1.0,.86,saturate(1.-N/512.))*saturate((lim-idx)/(lim*.3)),1.,trunk);
  var t: f32; var x: f32;
  if(VPC==6u){ t=array<f32,6>(0.,.3,.36,.74,.68,1.)[vi]; x=array<f32,6>(0.,-1.,1.,-.86,.82,0.)[vi]; } else { t=array<f32,4>(0.,.5,.56,1.)[vi]; x=array<f32,4>(0.,-1.,1.,0.)[vi]; }
  let d=c.dir; var side: vec3f; var up: vec3f; var pos: vec3f; let cs=vec2f(cos(tr.rot),sin(tr.rot));
  if(trunk){ let toE=select(V.eye.xyz-tr.p,-V.fwd.xyz,V.eye.w>.5); let e=normalize(vec2f(toE.x*cs.x+toE.z*cs.y,-toE.x*cs.y+toE.z*cs.x)); side=vec3f(-e.y,0.,e.x); up=vec3f(e.x,0.,e.y); let xx=select(select(-1.,1.,x>0.),0.,x==0.); pos=c.pos+d*(t-.5)*c.len+side*xx*wid; }
  else { side=normalize(cross(d,vec3f(0.,1.,0.))); let roll=(rnd-.5)*1.5; up=cross(side,d); let s2=side*cos(roll)+up*sin(roll); up=up*cos(roll)-side*sin(roll); side=s2; let gl=min(g,3.2); let gw=g*g/gl; let L=c.len*gl; pos=c.pos+d*(t-.42)*L+side*x*wid*gw*select(.70,.55,VPC==6u)-up*(x*x*.46*wid*gw+(t-.35)*(t-.35)*L*.42); }
  let ol=vec2f(c.pos.x,c.pos.z); let outw=vec3f(ol.x,.9,ol.y)/max(length(ol),.6);
  var n=normalize(up*.70+side*x*.80+d*(t-.4)*.95+normalize(outw)*.70); if(trunk){n=normalize(up+side*x*.8);}
  let q=pos*tr.s; let w=tr.p+vec3f(cs.x*q.x-cs.y*q.z,q.y,cs.y*q.x+cs.x*q.z);
  return P(w,vec3f(cs.x*n.x-cs.y*n.z,n.y,cs.y*n.x+cs.x*n.z),vec2f(t,x),vec4f(f32((c.k>>8u)&255u)/255.,f32((c.k>>16u)&255u)/255.,rnd+select(0.,2.,trunk),tr.tint),tr.p);
}
fn meshVert(vi: u32, ii: u32) -> P {
  let e=list[BIN_OFF[BIN]+ii];
  if(BIN==0u){ let i=e&0xffffffu; let li=e>>24u; let tr=unpackTree(i,trees[i]); let N=max(wanted(treePx(V,tr),V)*facing(V,tr,bounds[tr.v*SECTIONS+li/LEVELS].xyz),f32(MID)); let k=vi/VPC; let lvl=li%LEVELS; let c=clumps[tr.v*FULL+(li/LEVELS)*LEVELS*CLUSTER+lvl*CLUSTER+k]; return clumpVert(tr,c,f32(lvl*CLUSTER+k),max(N/f32(SECTIONS),1.)*1.0,N,vi%VPC); }
  let tr=unpackTree(e,trees[e]); let N=wanted(treePx(V,tr),V); let k=vi/VPC; let c=clumps[VARIANTS*FULL+tr.v*MID+k]; return clumpVert(tr,c,f32(k/SECTIONS),N/f32(SECTIONS),N,vi%VPC);
}
fn farVert(vi: u32, ii: u32) -> P {
  let nv=select(3u,7u,BIN==5u); let slot=ii*BIN_BATCH[BIN]+vi/nv; if(slot>=min(cnt[2u+BIN],BIN_CAP[BIN])){ return P(vec3f(0.,-1e5,0.),vec3f(0,1,0),vec2f(0),vec4f(0),vec3f(0)); }
  let e=list[BIN_OFF[BIN]+slot]; let tr=unpackTree(e,trees[e]); let k=vi%nv; var y: f32; var x: f32;
  if(nv==3u){ y=array<f32,3>(.03,.03,1.)[k]; x=array<f32,3>(-1.12,1.12,0.)[k]; } else { y=array<f32,7>(.03,.03,.36,.33,.7,.66,1.)[k]; x=array<f32,7>(-.86,.86,-.80,.74,-.40,.46,0.)[k]; }
  let R=array<f32,4>(2.5,2.2,2.7,2.35)[tr.v]*tr.s; let toE=normalize(select(V.eye.xyz-tr.p,-V.fwd.xyz,V.eye.w>.5)); let side=normalize(vec3f(toE.z,0.,-toE.x));
  let h=vec3f(toE.x,0.,toE.z)/max(length(toE.xz),.01);
  return P(tr.p+side*x*R+vec3f(0.,y*tr.s*TREE_H,0.)+h*R*(1.-y)*.35,vec3f(h.x,.25,h.z),vec2f(y,x),vec4f(.7,.7,tr.rot,tr.tint),tr.p);
}
fn clip(p: vec3f) -> vec4f { return V.vp*vec4f(p,1.); }
`;
const head = viewWGSL + 'struct Dummy { x: f32 }\n';
export const depthWGSL = head + treeVS + /* wgsl */`
@vertex fn dMesh(@builtin(vertex_index) v: u32,@builtin(instance_index) i: u32) -> @builtin(position) vec4f { return clip(meshVert(v,i).p); }
@vertex fn dProp(@location(0) p: vec3f) -> @builtin(position) vec4f { return clip(p); }
@vertex fn dFar(@builtin(vertex_index) v: u32,@builtin(instance_index) i: u32) -> @builtin(position) vec4f { return clip(farVert(v,i).p); }`;
export const treeWGSL = viewWGSL + frameWGSL + treeVS + /* wgsl */`
override VSH: bool = false;
struct VO { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) @interpolate(flat) m: vec4f, @location(4) sh: f32 }
fn out(p: P) -> VO { var o: VO; o.pos=clip(p.p); o.w=p.p; o.n=p.n; o.uv=p.uv; o.m=p.m; o.sh=0.; if(p.p.y>-9e4){ o.sh=terrainSun(p.base.xz+SUN.xz*6.); if(VSH&&o.sh>.01){o.sh*=shadow1(p.p,.35);} } return o; }
@vertex fn vMesh(@builtin(vertex_index) v: u32,@builtin(instance_index) i: u32) -> VO { return out(meshVert(v,i)); }
@vertex fn vFar(@builtin(vertex_index) v: u32,@builtin(instance_index) i: u32) -> VO { return out(farVert(v,i)); }
fn lit(alb: vec3f, n: vec3f, sh: f32, ao: f32, wrap: f32) -> vec3f { let nl=max((dot(n,SUN)+wrap)/(1.+wrap),0.); return alb*(sunC()*nl*sh+(skyC()*(.62+.38*n.y)+bounceC()*(.5-.5*n.y)*.5)*ao); }
const GLOW=vec3f(1.,.50,.26);
@fragment fn fMesh(i: VO,@builtin(front_facing) ff: bool) -> FOut {
  let rnd=fract(i.m.z); let d=distance(i.w,F.eye.xyz);
  let nz=textureSample(noiseT,smp,vec2f(i.uv.x*.16,i.uv.y*.10)+vec2f(rnd*7.31,rnd*3.17+i.m.w)); let ns=textureSample(noiseT,smp,vec2f(i.uv.x*.95,i.uv.y*.42)+rnd*5.);
  var n=normalize(i.n+vec3f(nz.x-.5,0.,nz.y-.5)*1.1);
  if(i.m.z>=2.){ let bark=vec3f(.026,.020,.018)*(.6+nz.z); return FOut(vec4f(fogged(lit(bark,n,i.sh,.4,0.),i.w),1.)); }
  let rim=max(abs(i.uv.y),abs(i.uv.x*2.-1.)*.9); var s=smoothstep(.36,.70,i.m.x*.74+(nz.z-.5)*.8+(ns.w-.5)*.5+(ns.z-.5)*.35-rim*.30+n.y*.14);
  // Up close each clump becomes a twig: swept side shoots carrying separate pillows of snow, needles showing between and at the tips
  if(!VSH){ let k=1.-smoothstep(16.,42.,d); if(k>0.){
    let ax=abs(i.uv.y); let ph=i.uv.x*(2.6+rnd*1.4)-ax*.9+rnd*3.+select(0.,.45,i.uv.y<0.)+(nz.w-.5)*1.1+(ns.z-.5)*.7; let lobe=abs(fract(ph)-.5)*2.; let grow=1.-lobe*lobe;
    let edge=ax*(.86+.42*lobe)+max(i.uv.x-.55,0.)*.9*lobe+(ns.w-.5)*.55+(ns.z-.5)*.4; if(edge>mix(1.3,.95,k)){discard;}
    let pillow=saturate(grow*1.25-ax*.35+(nz.z-.5)*.7+(i.m.x-.5)*.9+n.y*.25); s=mix(s,smoothstep(.30,.84,pillow),k*.65);
    let sl=(fract(ph)-.5)*2.; let side=normalize(cross(i.n,vec3f(0.,1.,0.))+vec3f(1e-4)); n=normalize(n+(side*sl*.55*sign(i.uv.y)+vec3f(0.,.30,0.)*(grow-.5))*k+vec3f(ns.x-.5,0.,ns.y-.5)*.5*k); } }
  let needle=NEEDLE*(.7+ns.w*1.1)*mix(vec3f(1.),vec3f(1.2,1.05,.85),i.m.w); let alb=mix(needle,SNOW,s*.82); var sh=i.sh; if(!VSH && sh>.01){sh*=shadow1(i.w+n*.05,.22);}
  let ao=i.m.y*i.m.y; var c=lit(alb,n,sh*smoothstep(.02,.45,i.m.y),ao*.95+.05,mix(.05,.30,s)); if(F.fx.x>0.){ c+=alb*GLOW*(.012+.05*ao)*lightsOn(i.w); } return FOut(vec4f(fogged(c,i.w),1.)); }
// Bulbs on a silhouette: a jittered grid over the crown, with fewer rows as
// the tree shrinks. Below a few pixels one blinking bulb stands for the string.
fn farBulbs(y: f32, x: f32, dy: f32, seed: f32) -> vec3f {
  let k0=u32(seed*4093.); let whole=bulbColor(seed,k0)*blink(seed,k0)*.20; let detail=1.-smoothstep(.16,.34,dy); if(detail<=0.){return whole;}
  let rows=select(select(3.,5.,dy<.11),8.,dy<.06); let cols=max(1.,floor(rows*.55*(1.-y)+.6));
  let g=vec2f((x*.5+.5)*cols,y*rows); let id=vec2u(max(g,vec2f(0.))); let k=id.x*3u+id.y*7u+k0; let h=fract(vec2f(f32(k)*.7548,f32(k)*.5698));
  let q=fract(g)-.3-.4*h; return mix(whole,bulbColor(seed,k)*blink(seed,k)*1.5*exp(-dot(q,q)*22.),detail); }
@fragment fn fFar(i: VO) -> FOut {
  let k=i.uv.y/max(1.-i.uv.x,.05); let side=vec3f(i.n.z,0.,-i.n.x); var n=normalize(vec3f(i.n.x,0.,i.n.z)*sqrt(max(1.-k*k*.8,.05))+side*k*.9+vec3f(0.,.42,0.));
  let nz=textureSample(noiseT,smp,vec2f(i.uv.y*.05,i.uv.x*.21)+vec2f(i.m.z*3.7,i.m.w)); n=normalize(n+vec3f(nz.x-.5,0.,nz.y-.5)*.8);
  let s=smoothstep(.36,.70,nz.z+.04); let alb=mix(NEEDLE,SNOW,s*.66+.03); var c=lit(alb,n,i.sh*(.32+.36*i.uv.x),.34+.22*i.uv.x,.12);
  if(F.fx.x>0.){ c+=farBulbs(i.uv.x,k,fwidth(i.uv.x),treeSeed(i.m.z,i.m.w))*lightsOn(i.w); } return FOut(vec4f(fogged(c,i.w),1.)); }
`;
/** Bulb sprites for near and mid trees, hung on the clumps that every detail level of a tree keeps. */
export const bulbWGSL = viewWGSL + frameWGSL + treeVS + /* wgsl */`
@group(1) @binding(6) var<storage,read> nearT: array<u32>;
struct BO { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) c: vec3f, @location(2) @interpolate(flat) core: vec2f }
@vertex fn vBulb(@builtin(vertex_index) vi: u32,@builtin(instance_index) ii: u32) -> BO {
  var o: BO; o.pos=vec4f(0.,0.,-1.,1.); let k=vi/3u;
  var e: u32; if(BIN==0u){e=nearT[ii];}else{e=list[BIN_OFF[BIN]+ii];}
  let tr=unpackTree(e,trees[e]); let on=lightsOn(tr.p); if(on<=0.){return o;}
  // Longer strings as the tree grows on screen; the newest bulbs fade in
  let want=clamp(treePx(V,tr)/V.pixelScale*select(.7,.4,V.mobile>.5),8.,f32(BULBS[BIN])); let fade=saturate((want-f32(k))/(want*.25)); if(fade<=0.){return o;}
  let c=clumps[VARIANTS*FULL+tr.v*MID+k]; if((c.k>>31u)==1u){return o;}
  let out=normalize(vec3f(c.pos.x,.4,c.pos.z)); let q=(c.pos+c.dir*c.len*.4+out*.10)*tr.s; let cs=vec2f(cos(tr.rot),sin(tr.rot));
  var w=tr.p+vec3f(cs.x*q.x-cs.y*q.z,q.y,cs.y*q.x+cs.x*q.z); let toE=F.eye.xyz-w; let d=length(toE);
  let ow=vec2f(cs.x*out.x-cs.y*out.z,cs.y*out.x+cs.x*out.z); if(dot(ow,normalize(toE.xz))<-.35){return o;}
  w+=toE/d*min(.22,d*.1);
  let f=V.lod.x/max(d,.5); let bulb=.05*f; let core=max(bulb,.85*V.pixelScale); let R=max(.36*f,2.2*V.pixelScale);
  let p=array<vec2f,3>(vec2f(0.,2.),vec2f(-1.7320508,-1.),vec2f(1.7320508,-1.))[vi%3u];
  o.pos=clip(w); o.pos=vec4f(o.pos.xy+p*R*2.*F.res.zw*o.pos.w,o.pos.zw); o.q=p; o.core=vec2f(R/core,pow(bulb/core,.35));
  let seed=treeSeed(tr.rot,tr.tint); let fog=exp(-d*.00005); o.c=bulbColor(seed,k)*blink(seed,k)*fade*on*fog; return o; }
@fragment fn fBulb(i: BO) -> FOut { let r=dot(i.q,i.q); if(r>=1.){discard;} let h=1.-r; let g=exp(-r*i.core.x*i.core.x);
  return FOut(vec4f((i.c+vec3f(.12)*g*dot(i.c,vec3f(.4)))*(g*7.*i.core.y+h*h*h*.28),0.)); }
`;
export const terrainWGSL = viewWGSL + frameWGSL + trackReadWGSL + /* wgsl */`
override PATCH: f32 = 48.;
// Grid vertices always land on height texels, including the clamped border.
fn gridHeight(p: vec2f) -> f32 {
  return textureLoad(hT,clamp(vec2i((p+HALF)/CELL),vec2i(0),vec2i(HRES-1)),0).x;
}
struct VO { @builtin(position) pos: vec4f, @location(0) w: vec3f }
@vertex fn vs(@location(0) g: vec2f,@location(1) inst: vec4f) -> VO {
  let s=inst.z; let p=inst.xy+g*s;
  // A ring ends 3..5 patches from the eye. Its parent must still be
  // unmorphed there (at most 2.5 parent patches). Keep xz fixed and
  // interpolate heights onto the parent edge or its anti-diagonal.
  let d=max(abs(p.x-F.eye.x),abs(p.y-F.eye.z))/s;
  let m=smoothstep(2.5*PATCH+1.,3.*PATCH-1.,d)*inst.w;
  var h=gridHeight(p);
  let delta=fract(g*.5)*vec2f(2.,-2.)*s;
  if(m>0. && any(delta!=vec2f(0.))){
    h=mix(h,.5*(gridHeight(p-delta)+gridHeight(p+delta)),m);
  }
  let xz=clamp(p,vec2f(-HALF),vec2f(HALF-CELL));
  let w=vec3f(xz.x,h,xz.y); return VO(F.vp*vec4f(w,1.),w); }
@fragment fn fs(i: VO) -> FOut {
  let p=i.w.xz; let uv=(p+HALF)/WORLD+.5/f32(HRES); var g=textureSample(nT,smp,uv).xy; let m=textureSample(mT,smp,uv); let d=distance(i.w,F.eye.xyz);
  let pr=vec2f(p.x*.829-p.y*.559,p.x*.559+p.y*.829); let ps=vec2f(p.x*.423+p.y*.906,p.y*.423-p.x*.906); let a=textureSample(noiseT,smp,pr/61.); let b=textureSample(noiseT,smp,ps/vec2f(9.3,14.1)); let c=textureSample(noiseT,smp,vec2f(p.x*.94+p.y*.34,p.y*.94-p.x*.34)/vec2f(7.4,2.3)); let e=textureSample(noiseT,smp,p/410.);
  let near=1.-smoothstep(60.,240.,d); let rn=a.z*.5+b.z*.3+e.z*.45-.62;
  var rock=smoothstep(.40,.62,m.x+rn*.75*smoothstep(.02,.35,m.x));
  // Snow lies in wide, round cushions, carved into ripples by the wind in patches and smooth between them. Rock keeps all of its detail.
  let windy=.035+.17*smoothstep(.50,.66,a.z*.6+b.z*.4);
  g+=(a.xy-.5)*mix(.13,.9,rock)+(b.xy-.5)*mix(.055,.7,rock)*(1.-smoothstep(300.,1400.,d))+(c.xy-.5)*mix(windy*(1.-smoothstep(50.,220.,d)),.16*near,rock);
  // Board track: real depth, so the view slides across the groove and the low sun shades its walls
  var press=0.; var sunk=0.; let tw=trackIn(p)*(1.-smoothstep(30.,55.,d));
  if(tw>0.&&any(trackAt(p)>vec2f(0.))){
    let v=(i.w-F.eye.xyz)/d; let slide=v.xz/max(-v.y,.16); var q=p-slide*trackH(p); q=p-slide*trackH(q);
    let e=.03+d*.0009; let x0=trackH(q-vec2f(e,0.)); let x1=trackH(q+vec2f(e,0.)); let y0=trackH(q-vec2f(0.,e)); let y1=trackH(q+vec2f(0.,e));
    let h=(x0+x1+y0+y1)*.25; let grad=vec2f(x1-x0,y1-y0)/(2.*e);
    g=mix(g,g*(1.-.6*smoothstep(0.,.02,-h))+clamp(grad,vec2f(-1.6),vec2f(1.6)),tw); press=tw*smoothstep(0.,.14,-h);
    let along=normalize(SUN.xz); let rise=SUN.y/length(SUN.xz); var top=0.; for(var k=1;k<=4;k++){ let s=f32(k*k)*.035; top=max(top,trackH(q+along*s)-h-s*rise); } sunk=tw*smoothstep(0.,.035,top);
  }
  let n=normalize(vec3f(-g.x,1.,-g.y));
  let rc=mix(vec3f(.036,.043,.060),vec3f(.105,.112,.135),saturate(a.z*.8+b.w*.4))*(.7+.6*e.z); let ice=smoothstep(.60,.80,e.z*.6+a.w*.5)*smoothstep(1.1,1.7,length(g)); var alb=mix(SNOW*(.955+.05*b.z),mix(rc,vec3f(.17,.25,.34),ice*.55),rock);
  var sh=textureSampleBias(mT,smp,uv,1.6).w; if(sh>.01){ sh*=shadowSoft(i.w+n*.1,i.pos.xy); } sh*=1.-.85*sunk;
  // Rider's contact shadow: closest approach of the sun ray to a capsule
  { let q=F.rider.xyz-i.w; let t=dot(q,SUN); if(t>-.5&&t<14.&&F.rider.w>0.){ let v=q-SUN*t; sh*=smoothstep(.12,.55,length(v*vec3f(1.,.55,1.))); } }
  let nl0=max(dot(n,SUN),0.); let nl=1.2*nl0/(1.+.8*nl0); alb*=1.-.2*press; let canopy=m.y*.55; var col=alb*(sunC()*nl*sh+skyC()*(.8+.2*n.y)*clamp(1.+1.5*dot(n.xz,normalize(SUN.xz)),.68,1.8)*(1.-canopy)+bounceC()*.25*(1.-canopy));
  // Lit trees warm the snow around them, following the baked canopy density
  if(F.fx.x>0.){ col+=alb*vec3f(1.,.50,.26)*m.y*.07*lightsOn(i.w); }
  // Snow glints
  let gl=textureSample(noiseT,smp,p*2.7).w*textureSample(noiseT,smp,p*3.9+.37).w; if(near>.01&&rock<.5){ col+=sunC()*sh*near*smoothstep(.80,.92,gl)*.5; }
  return FOut(vec4f(fogged(col,i.w),1.)); }
struct SO { @builtin(position) pos: vec4f, @location(0) q: vec2f }
@vertex fn vsky(@builtin(vertex_index) i: u32) -> SO { let q=vec2f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.); return SO(vec4f(q,0.,1.),q); }
@fragment fn fsky(i: SO) -> FOut { let d=normalize(F.fwd.xyz+F.right.xyz*i.q.x+F.up.xyz*i.q.y); var c=skyColor(d); let u=d.xz/(d.y+.16)*.022; let n=textureSample(noiseT,smp,u).z*.6+textureSample(noiseT,smp,u*2.7+.3).z*.4; c=mix(c,c*1.10+vec3f(.045,.02,.035),smoothstep(.52,.80,n)*smoothstep(.06,.4,d.y)); return FOut(vec4f(c,1.)); }
`;
export const actorWGSL = viewWGSL + frameWGSL + trackReadWGSL + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) c: vec4f }
@vertex fn vAct(@location(0) p: vec3f,@location(1) n: vec3f,@location(2) c: vec4f) -> VO { return VO(F.vp*vec4f(p,1.),p,n,c); }
@fragment fn fAct(i: VO) -> FOut { let n=normalize(i.n); let sh=terrainSun(i.w.xz)*shadow1(i.w,.3); return FOut(vec4f(i.c.rgb*(sunC()*max(dot(n,SUN),0.)*sh+skyC()*(.8+.3*n.y)),0.)); }
@fragment fn fProp(i: VO) -> FOut { var n=normalize(i.n); if(dot(n,F.eye.xyz-i.w)<0.){n=-n;} let nz=textureSample(noiseT,smp,i.w.xz*.21+i.w.y*.13); if(i.c.a>1.5){ return FOut(vec4f(fogged(i.c.rgb*2.6,i.w),1.)); }
  var alb=i.c.rgb*(.75+.5*nz.w); if(i.c.a>.5){ alb=mix(alb,SNOW,smoothstep(.30,.55,n.y+(nz.z-.5)*.5)); }
  let sh=terrainSun(i.w.xz)*shadow1(i.w+n*.12,.25); return FOut(vec4f(fogged(alb*(sunC()*max(dot(n,SUN),0.)*sh+skyC()*(.75+.35*n.y)+bounceC()*(.6-.4*n.y)),i.w),1.)); }
@fragment fn fTrail(i: VO) -> FOut { let sh=terrainSun(i.w.xz)*shadow1(i.w,.3); return FOut(vec4f(SNOW*(sunC()*.16*sh+skyC()*.72)*(.86+.3*i.c.r*i.c.r),i.c.a*(1.-smoothstep(.75,1.,abs(i.c.r)))*(1.-smoothstep(90.,320.,distance(i.w,F.eye.xyz)))*(1.-i.c.g*trackIn(i.w.xz)))); }
struct SO { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) a: f32, @location(2) l: vec3f }
@vertex fn vPuff(@builtin(vertex_index) v: u32,@location(0) p: vec4f,@location(1) a: f32) -> SO { let q=vec2f(f32(v&1u),f32(v>>1u))*2.-1.; let w=p.xyz+normalize(F.right.xyz)*q.x*p.w+normalize(F.up.xyz)*q.y*p.w; let sh=terrainSun(p.xz)*shadow1(p.xyz,.3); return SO(F.vp*vec4f(w,1.),q,a*smoothstep(p.w*3.,p.w*3.+3.,distance(p.xyz,F.eye.xyz)),SNOW*(sunC()*.45*sh+skyC()*1.1)); }
@fragment fn fPuff(i: SO) -> FOut { let r=1.-dot(i.q,i.q); if(r<=0.){discard;} return FOut(vec4f(i.l,r*r*i.a)); }
`;
export const postWGSL = viewWGSL.replace(/@group[^\n]*/g, '') + frameWGSL.replace(/@group\(0\) @binding\((?:[1-9]|10)\)[^\n]*\n/g, '').replace(/fn lightUV[\s\S]*?(?=struct FOut)/, '') + /* wgsl */`
@group(0) @binding(1) var A: texture_2d<f32>; @group(0) @binding(2) var B: texture_2d<f32>; @group(0) @binding(3) var D: texture_depth_2d; @group(0) @binding(4) var smp: sampler;
struct SO {
  @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) @interpolate(flat) wx: vec3f, @location(2) @interpolate(flat) wy: vec3f
}
// The reconstruction kernel is separable and identical for every pixel.
fn kernel(j: f32) -> vec3f {
  let d=vec3f(-1.,0.,1.)-j; let w=exp(-2.2*d*d);
  return w/(w.x+w.y+w.z);
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> SO {
  let q=vec2f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.);
  return SO(vec4f(q,0.,1.),vec2f(q.x,-q.y)*.5+.5,kernel(F.mb.z),kernel(F.mb.w));
}
fn world(uv: vec2f, z: f32) -> vec3f { let q=vec2f(uv.x*2.-1.,1.-uv.y*2.); return F.eye.xyz+(F.fwd.xyz+F.right.xyz*q.x+F.up.xyz*q.y)*(F.misc.z/max(z,1e-6)); }
fn prevUV(p: vec3f) -> vec2f { let c=F.prevVp*vec4f(p,1.); return vec2f(c.x,-c.y)/c.w*.5+.5; }
fn tm(c: vec3f) -> vec3f { return c/(1.+max(c.r,max(c.g,c.b))); } fn itm(c: vec3f) -> vec3f { return c/max(1.-max(c.r,max(c.g,c.b)),.002); }
// History alpha carries two things: 0 for the rider, else 1 for far surfaces down to .6 for near ones.
fn farness(z: f32) -> f32 { return 1.-smoothstep(.0002,.0015,z); }
@fragment fn taa(i: SO) -> @location(0) vec4f {
  let c=vec2i(i.pos.xy); let mx=vec2i(F.res.xy)-1; var m1=vec3f(0); var m2=vec3f(0); var cur=vec3f(0); var a=1.; var z=0.;
  for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){ let q=clamp(c+vec2i(x,y),vec2i(0),mx); let s=textureLoad(A,q,0); let t=tm(s.rgb); m1+=t; m2+=t*t; cur+=t*(i.wx[x+1]*i.wy[y+1]); if(x==0&&y==0){a=s.a;} z=max(z,textureLoad(D,q,0)); }}
  m1/=9.; let sd=sqrt(max(m2/9.-m1*m1,vec3f(0))); let far=farness(z); let keep=a*(.6+.4*far); let p=prevUV(world(i.uv,z)); if(F.misc.w<.5||any(p<vec2f(0))||any(p>vec2f(1))){return vec4f(itm(cur),keep);}
  // Catmull-Rom history (5 taps) keeps distant trees crisp in motion
  let sp=p*F.res.xy; let t1=floor(sp-.5)+.5; let f=sp-t1; let w0=f*(-.5+f*(1.-.5*f)); let w1=1.+f*f*(-2.5+1.5*f); let w2=f*(.5+f*(2.-1.5*f)); let w3=f*f*(-.5+.5*f); let w12=w1+w2; let t0=(t1-1.)*F.res.zw; let t3=(t1+2.)*F.res.zw; let t12=(t1+w2/w12)*F.res.zw;
  var h=textureSampleLevel(B,smp,vec2f(t12.x,t0.y),0.).rgb*w12.x*w0.y+textureSampleLevel(B,smp,vec2f(t0.x,t12.y),0.).rgb*w0.x*w12.y+textureSampleLevel(B,smp,t12,0.).rgb*w12.x*w12.y+textureSampleLevel(B,smp,vec2f(t3.x,t12.y),0.).rgb*w3.x*w12.y+textureSampleLevel(B,smp,vec2f(t12.x,t3.y),0.).rgb*w12.x*w3.y;
  h=tm(max(h/(w12.x*w0.y+w0.x*w12.y+w12.x*w12.y+w3.x*w12.y+w12.x*w3.y),vec3f(0)));
  // A subpixel tree or window can miss every sample in the current
  // neighborhood. Allow a small residual in tone-mapped history at distance.
  // At dusk that residual would leave bulb trails on the dark sky, so drop it there.
  // Something near that has just moved off a far surface must not leave that residual behind as a ghost.
  let left=far-(textureSampleLevel(B,smp,p,0.).a-.6)/.4;
  let farWeight=far*select(1.,1.-F.fx.y,z<=0.)*(1.-smoothstep(.05,.3,left));
  let band=sd*(1.15+.45*farWeight)+.032*farWeight*(1.-.5*F.fx.y);
  h=clamp(h,m1-band,m1+band); let k=mix(.09-.025*farWeight,.35,1.-a); return vec4f(itm(mix(h,cur,k)),keep); }
@fragment fn down(i: SO) -> @location(0) vec4f { let t=1./vec2f(textureDimensions(A)); var c=vec3f(0); for(var k=0u;k<4u;k++){ let o=vec2f(f32(k&1u),f32(k>>1u))*2.-1.; let s=textureSampleLevel(A,smp,i.uv+o*t,0.).rgb; c+=min(s,vec3f(6.)); } return vec4f(c*.25,1.); }
@fragment fn upb(i: SO) -> @location(0) vec4f { let t=1./vec2f(textureDimensions(A)); var c=vec3f(0); for(var k=0u;k<4u;k++){ let o=(vec2f(f32(k&1u),f32(k>>1u))*2.-1.)*.75; c+=textureSampleLevel(A,smp,i.uv+o*t,0.).rgb; } return vec4f(c*.25,.5); }
fn aces(x: vec3f) -> vec3f { return saturate((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)); }
fn hash(p: vec2f) -> f32 { let q=fract(vec3f(p.xyx)*.1031); let r=q+dot(q,q.yzx+33.33); return fract((r.x+r.y)*r.z); }
@fragment fn final_(i: SO) -> @location(0) vec4f {
  let c0=textureLoad(A,vec2i(i.pos.xy),0); let z=textureLoad(D,vec2i(i.pos.xy),0); var v=(i.uv-prevUV(world(i.uv,z)))*F.mb.x; let l=length(v*F.res.xy); v*=min(1.,F.mb.y/max(l,.001)); var c=c0.rgb;
  if(F.misc.w>.5&&l>1.&&c0.a>.5){ let j=hash(i.pos.xy+F.misc.y%17.*7.3)-.5; var s=c; var w=1.; // Short streaks need fewer taps. Keep the full kernel for fast motion.
    let taps=select(select(3,5,l>3.),9,l>5.);
    for(var k=0;k<taps;k++){ let t=(f32(k)+.5+j)/f32(taps)-.5; let q=textureSampleLevel(A,smp,i.uv+v*t,0.); let m=smoothstep(0.,.6,q.a); s+=q.rgb*m; w+=m; } c=s/w; }
  // Restore fine contrast after temporal filtering, outside the history
  // feedback loop. Limit the correction at bright snow and dark tree edges.
  if(l<2.){
    let dx=vec2f(F.res.z,0.); let dy=vec2f(0.,F.res.w);
    let avg=(textureSampleLevel(A,smp,i.uv-dx,0.).rgb+textureSampleLevel(A,smp,i.uv+dx,0.).rgb+
             textureSampleLevel(A,smp,i.uv-dy,0.).rgb+textureSampleLevel(A,smp,i.uv+dy,0.).rgb)*.25;
    let limit=c0.rgb*.16;
    c+=clamp((c0.rgb-avg)*.55,-limit,limit)*(1.-smoothstep(.5,2.,l));
  }
  let e=i.uv-.5;
  c+=(textureSampleLevel(B,smp,i.uv,0.).rgb-c)*.07; c*=1.-dot(e,e)*.62;
  c=aces(c*.80); let y=dot(c,vec3f(.3,.59,.11)); c=max(mix(vec3f(y),c,1.20),vec3f(0.)); c=pow(c,vec3f(1./2.2)); c=mix(c,c*c*(3.-2.*c),.28); c=mix(c,vec3f(.12,.16,.42),.07*(1.-y)*(1.-y)); c+=(hash(i.pos.xy+F.misc.y%31.)-.5)*.016; return vec4f(c,1.); }
`;
