import { wgslConfig } from '../config.js';
export const viewWGSL = wgslConfig + /* wgsl */`
struct View { vp: mat4x4f, prevVp: mat4x4f, planes: array<vec4f,4>, eye: vec4f, right: vec4f, up: vec4f, fwd: vec4f, lod: vec4f, range: vec4u, hzb: vec2f, pixelScale: f32, mobile: f32 }
struct Tree { p: vec3f, s: f32, rot: f32, v: u32, tint: f32 }
fn tileOrigin(t: u32) -> vec2f { return vec2f(f32(t%TILES),f32(t/TILES))*TILE-HALF; }
fn unpackTree(i: u32, d: vec2u) -> Tree { let o=tileOrigin(i/SLOTS); let l=vec2f(f32(d.x&4095u),f32((d.x>>12u)&4095u))/4095.*TILE;
  return Tree(vec3f(o.x+l.x,f32(d.y&65535u)/65535.*3200.-200.,o.y+l.y), f32((d.y>>16u)&255u)/255.*1.3+.2, f32(d.y>>24u)/255.*6.2831853,(d.x>>24u)&3u,f32(d.x>>26u)/63.); }
// Clumps wanted for a tree: keeps projected clump area constant, independent of distance
fn treePx(V: View, t: Tree) -> f32 { let d=select(distance(V.eye.xyz,t.p+vec3f(0.,t.s*TREE_H*.5,0.)),1.,V.eye.w>.5); return t.s*TREE_H*V.lod.x/max(d,2.); }
// Far half of a crown is hidden behind the near half, so it gets a coarser cut of the same data
fn facing(V: View, t: Tree, c: vec3f) -> f32 { let o=c.xz/max(length(c.xz),.05); let w=vec2f(cos(t.rot)*o.x-sin(t.rot)*o.y,sin(t.rot)*o.x+cos(t.rot)*o.y); let e=normalize(select(V.eye.xz-t.p.xz,-V.fwd.xz,V.eye.w>.5)); return mix(.34,1.,smoothstep(-.45,.15,dot(w,e))); }
// Keep the transition from a solid crown to separate branches at a stable
// screen size. Only larger trees respond to changes in the frame budget.
fn wanted(px: f32, V: View) -> f32 {
  let scale=V.pixelScale;
  let tgt=select(mix(5.*scale,V.lod.y,smoothstep(25.*scale,44.*scale,px)),V.lod.y,V.eye.w>.5);
  return min(1.44*px*px/(tgt*tgt),f32(FULL)); }
`;
export const cullWGSL = viewWGSL + /* wgsl */`
struct Tile { lo: f32, hi: f32, count: u32, first: u32 }
@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage,read> tiles: array<Tile>;
@group(0) @binding(2) var<storage,read> trees: array<vec2u>;
@group(0) @binding(3) var<storage,read_write> chunks: array<u32>;
@group(0) @binding(4) var<storage,read_write> cnt: array<atomic<u32>,16>;   // 0 chunks, 1 near trees, 2..8 bins, 10 occluded
@group(0) @binding(5) var<storage,read_write> list: array<u32>;
@group(0) @binding(6) var<storage,read_write> nearT: array<u32>;
@group(0) @binding(7) var<storage,read> bounds: array<vec4f>;
@group(0) @binding(8) var hzb: texture_2d<f32>;

fn inFrustum(c: vec3f, r: f32) -> bool { for(var i=0;i<4;i++){ if(dot(V.planes[i].xyz,c)+V.planes[i].w<-r){return false;} } return V.eye.w>.5 || dot(c-V.eye.xyz,V.fwd.xyz)>-r; }
// Conservative box test against last frame's depth pyramid (static world, so only parallax can lag, by one frame)
fn occluded(lo: vec3f, hi: vec3f) -> bool {
  if(V.lod.z<.5){return false;}
  // Bound screen-space displacement about the projected center. Subtract
  // the center ray before taking absolute values to keep off-axis boxes tight.
  let center=V.prevVp*vec4f((lo+hi)*.5,1.);
  let halfSize=(hi-lo)*.5;
  let w=center.w-dot(abs(vec3f(V.prevVp[0].w,V.prevVp[1].w,V.prevVp[2].w)),halfSize);
  if(w<V.lod.w*2.){return false;}
  let q=center.xy/center.w;
  let radius=(abs(V.prevVp[0].xy-q*V.prevVp[0].w)*halfSize.x+
              abs(V.prevVp[1].xy-q*V.prevVp[1].w)*halfSize.y+
              abs(V.prevVp[2].xy-q*V.prevVp[2].w)*halfSize.z)/w;
  let a=q-radius; let b=q+radius;
  // Leave a subpixel margin for subpixel movement and never extrapolate
  // previous-frame depth into newly visible areas.
  let u0=(vec2f(a.x,-b.y)*.5+.5)*V.hzb.xy-.25;
  let u1=(vec2f(b.x,-a.y)*.5+.5)*V.hzb.xy+.25;
  if(any(u0<vec2f(0.))||any(u1>=V.hzb.xy)){return false;}
  // Finest mip that fits the entire box in four taps, including
  // boxes that straddle a mip boundary.
  let start=vec2u(u0); let end=vec2u(u1); let span=end-start;
  var l=firstLeadingBit(max(1u,max(span.x,span.y)));
  var c0=start>>vec2u(l); var c1=end>>vec2u(l);
  if(any(c1-c0>vec2u(1))){ l++; c0>>=vec2u(1); c1>>=vec2u(1); }
  let z=min(min(textureLoad(hzb,c0,l).x,textureLoad(hzb,c1,l).x),min(textureLoad(hzb,vec2u(c0.x,c1.y),l).x,textureLoad(hzb,vec2u(c1.x,c0.y),l).x));
  return V.lod.w/w<z;
}
@compute @workgroup_size(64) fn cullTiles(@builtin(global_invocation_id) id: vec3u) {
  let t=id.x+V.range.x; if(t>=V.range.y){return;} let k=tiles[t]; if(k.count==0u){return;}
  let o=tileOrigin(t); let lo=vec3f(o.x-5.,k.lo-1.,o.y-5.); let hi=vec3f(o.x+TILE+5.,k.hi+1.,o.y+TILE+5.); let c=(lo+hi)*.5; let e=(hi-lo)*.5;
  for(var i=0;i<4;i++){ let p=V.planes[i]; if(dot(p.xyz,c)+p.w<-dot(abs(p.xyz),e)){return;} }
  if(V.eye.w<.5){ if(dot(c-V.eye.xyz,V.fwd.xyz)<-dot(abs(V.fwd.xyz),e)){return;} if(occluded(lo,hi)){atomicAdd(&cnt[10],k.count); return;} }
  let n=(k.count+127u)/128u; let at=atomicAdd(&cnt[0],n); for(var i=0u;i<n;i++){ if(at+i<CHUNK_CAP){chunks[at+i]=t*4u+i;} }
}
fn push(b: u32, x: u32) { let at=atomicAdd(&cnt[2u+b],1u); if(at<BIN_CAP[b]){list[BIN_OFF[b]+at]=x;} }
@compute @workgroup_size(128) fn cullTrees(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let ch=chunks[wg.x]; let t=ch>>2u; let k=(ch&3u)*128u+li; if(k>=tiles[t].count){return;}
  let i=t*SLOTS+k; let tr=unpackTree(i,trees[i]); let h=tr.s*TREE_H; let c=tr.p+vec3f(0.,h*.5,0.);
  if(!inFrustum(c,h*.56)){return;}
  let px=treePx(V,tr);
  // Thin subpixel-width crowns gradually with a stable per-tree threshold.
  // Keep full coverage nearby and in the baked and dynamic shadow maps.
  // The widest triangular silhouette is 2.24 * 2.7 / 14 of its height.
  // On desktop, thin only below one pixel of projected crown width.
  let cutoff=select(2.3,4.,V.mobile>.5);
  if(V.eye.w<.5 && px<cutoff){
    let rank=f32((i*2654435769u)>>16u)/65536.;
    let floorDensity=select(.45,.18,V.mobile>.5);
    if(rank>mix(floorDensity,1.,smoothstep(.6,cutoff,px))){return;}
  }
  let r=tr.s*3.3; if(occluded(tr.p+vec3f(-r,-.5,-r),tr.p+vec3f(r,h+.5,r))){atomicAdd(&cnt[10],1u); return;}

  let N=wanted(px,V);
  if(N>f32(MID)){ let at=atomicAdd(&cnt[1],1u); if(at<NEAR_CAP){nearT[at]=i;} return; }
  if(N>256.){push(1u,i);} else if(N>128.){push(2u,i);} else if(N>64.){push(3u,i);} else if(N>34.){push(4u,i);} else if(px>select(11.*V.pixelScale,V.lod.y*2.6,V.eye.w>.5)){push(5u,i);} else {push(6u,i);}
}
@compute @workgroup_size(128) fn cullNear(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let i=nearT[wg.x]; let tr=unpackTree(i,trees[i]); let N=wanted(treePx(V,tr),V); let lvl=li%LEVELS; let sec=li/LEVELS; let b=bounds[tr.v*SECTIONS+sec];
  if(f32(lvl*CLUSTER)>=max(N*facing(V,tr,b.xyz),f32(MID))/f32(SECTIONS)){return;} let cs=vec2f(cos(tr.rot),sin(tr.rot)); let c=tr.p+tr.s*vec3f(cs.x*b.x-cs.y*b.z,b.y,cs.y*b.x+cs.x*b.z); let r=b.w*tr.s;
  if(!inFrustum(c,r)){return;} if(occluded(c-r,c+r)){return;}
  push(0u,i|(li<<24u));
}`;
export const argsWGSL = wgslConfig + /* wgsl */`
@group(0) @binding(0) var<storage,read> cnt: array<u32,16>; @group(0) @binding(1) var<storage,read_write> args: array<u32>;
@compute @workgroup_size(1) fn argsTrees() { args[0]=min(cnt[0],CHUNK_CAP); args[1]=1u; args[2]=1u; }
@compute @workgroup_size(1) fn argsNear() { args[4]=min(cnt[1],NEAR_CAP); args[5]=1u; args[6]=1u; }
const IDX=array<u32,7>(384u,3072u,1536u,768u,384u,480u,192u);
@compute @workgroup_size(1) fn argsDraw() { for(var b=0u;b<7u;b++){ let o=8u+b*5u; args[o]=IDX[b]; args[o+1u]=(min(cnt[2u+b],BIN_CAP[b])+BIN_BATCH[b]-1u)/BIN_BATCH[b]; args[o+2u]=0u; args[o+3u]=0u; args[o+4u]=0u; }
  // One triangle per bulb, one instance per tree
  for(var b=0u;b<5u;b++){ let o=43u+b*4u; args[o]=BULBS[b]*3u; args[o+1u]=min(cnt[1u+select(b+1u,0u,b==0u)],select(BIN_CAP[b],NEAR_CAP,b==0u)); args[o+2u]=0u; args[o+3u]=0u; } }`;
export const hzbWGSL = /* wgsl */`
@group(0) @binding(0) var depth: texture_depth_2d; @group(0) @binding(1) var dst: texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8) fn hzbFirst(@builtin(global_invocation_id) id: vec3u) { let d=textureDimensions(dst); if(any(id.xy>=d)){return;} let s=vec2f(textureDimensions(depth)); let a=vec2i(floor(vec2f(id.xy)/vec2f(d)*s)); let b=min(vec2i(ceil(vec2f(id.xy+1u)/vec2f(d)*s)),vec2i(s)); var z=1.; for(var y=a.y;y<b.y;y++){for(var x=a.x;x<b.x;x++){z=min(z,textureLoad(depth,vec2i(x,y),0));}} textureStore(dst,id.xy,vec4f(z)); }
@group(0) @binding(0) var src: texture_2d<f32>;
@compute @workgroup_size(8,8) fn hzbNext(@builtin(global_invocation_id) id: vec3u) { let m=vec2i(textureDimensions(src))-1; let c=vec2i(id.xy)*2; let z=min(min(textureLoad(src,min(c,m),0).x,textureLoad(src,min(c+vec2i(1,0),m),0).x),min(textureLoad(src,min(c+vec2i(0,1),m),0).x,textureLoad(src,min(c+vec2i(1,1),m),0).x)); textureStore(dst,id.xy,vec4f(z)); }`;

/** Per-frame uniforms, sky, fog and shadow lookups shared by every scene shader. */
export const frameWGSL = /* wgsl */`
struct Frame { vp: mat4x4f, prevVp: mat4x4f, eye: vec4f, right: vec4f, up: vec4f, fwd: vec4f, res: vec4f, misc: vec4f, casc: array<vec4f,4>, lr: vec4f, lu: vec4f, rider: vec4f, mb: vec4f, fx: vec4f, tk: vec4f }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var hT: texture_2d<f32>; @group(0) @binding(2) var nT: texture_2d<f32>; @group(0) @binding(3) var mT: texture_2d<f32>; @group(0) @binding(4) var noiseT: texture_2d<f32>;
@group(0) @binding(5) var smp: sampler; @group(0) @binding(6) var smpC: sampler_comparison; @group(0) @binding(7) var shT: texture_depth_2d_array; @group(0) @binding(8) var shW: texture_depth_2d; @group(0) @binding(9) var trackT: texture_2d<f32>;
const SUNC=vec3f(2.25,1.50,1.13); const SKYC=vec3f(.080,.108,.228); const BOUNCE=vec3f(.10,.085,.10);
const NEEDLE=vec3f(.021,.025,.020); const SNOW=vec3f(.86,.85,.86);
// Switching on the Christmas lights eases the scene to dusk (fx.y, 0 to 1), so the bulbs carry it.
fn sunC() -> vec3f { return SUNC*mix(1.,.07,F.fx.y); } fn skyC() -> vec3f { return SKYC*mix(1.,.42,F.fx.y); } fn bounceC() -> vec3f { return BOUNCE*mix(1.,.25,F.fx.y); }
fn skyColor(d: vec3f) -> vec3f { let s=normalize(SUN.xz); let hz=normalize(d.xz+vec2f(1e-5)); let a=saturate(dot(hz,s)*.5+.5); let y=max(d.y,0.);
  let horizon=mix(vec3f(.47,.32,.37),vec3f(.87,.46,.29),pow(a,2.8)); let top=mix(vec3f(.33,.25,.35),vec3f(.45,.255,.265),a*a); var c=mix(horizon,top,1.-exp(-y*3.4));
  let g=max(dot(d,SUN),0.); c+=vec3f(1.,.52,.24)*(pow(g,8.)*.08+pow(g,90.)*.16); return mix(c,c*vec3f(.13,.15,.30),F.fx.y); }
fn fogged(c: vec3f, p: vec3f) -> vec3f { let v=p-F.eye.xyz; let l=length(v); let d=v/l; let low=exp(-max(p.y-250.,0.)/420.); let g=pow(max(dot(normalize(d.xz),normalize(SUN.xz)),0.),4.);
  let k=1.-exp(-l*(.000022+.000034*low+.000022*g*low)); let f=skyColor(vec3f(d.x,.02,d.z))*mix(vec3f(.42,.56,1.0),vec3f(.84,.76,.80),g); return mix(c,f,k); }
fn layerOf(i: i32) -> i32 { return i32(select(select(F.lu.w,F.lr.w,i==1),F.eye.w,i==0)); }
fn lightUV(p: vec3f) -> vec3f { return vec3f(dot(p,F.lr.xyz),dot(p,F.lu.xyz),dot(p,SUN)); }
fn shadow1(p: vec3f, bias: f32) -> f32 { let l=lightUV(p);
  for(var i=0;i<3;i++){ let c=F.casc[i]; let q=(l.xy-c.xy)/(c.z*vec2f(1.,c.w)); if(max(abs(q.x),abs(q.y))<.985){ return textureSampleCompareLevel(shT,smpC,vec2f(q.x,-q.y)*.5+.5,layerOf(i),(l.z+bias*(1.+f32(i)*.9))/20000.+.5); } }
  let c=F.casc[3]; let q=(l.xy-c.xy)/(c.z*vec2f(1.,c.w)); return textureSampleCompareLevel(shW,smpC,vec2f(q.x,-q.y)*.5+.5,(l.z+3.)/20000.+.5); }
fn ign(p: vec2f) -> f32 { return fract(52.9829189*fract(dot(p+5.588238*(F.misc.y%64.),vec2f(.06711056,.00583715)))); }
fn shadowSoft(p: vec3f, px: vec2f) -> f32 { let l=lightUV(p); var i=0; var q=vec2f(0); for(;i<3;i++){ let c=F.casc[i]; q=(l.xy-c.xy)/(c.z*vec2f(1.,c.w)); if(max(abs(q.x),abs(q.y))<.97){break;} }
  let c=F.casc[min(i,3)]; if(i==3){q=(l.xy-c.xy)/(c.z*vec2f(1.,c.w));} let uv=vec2f(q.x,-q.y)*.5+.5; let z=(l.z+.12)/20000.+.5; let r=array<f32,4>(.22,.30,.75,2.2)[i]/(2.*c.z); let a=ign(px)*6.2831; var s=0.;
  for(var k=0;k<6;k++){ let an=a+f32(k)*2.39996; let o=vec2f(cos(an),sin(an)/c.w)*sqrt((f32(k)+.5)/6.)*r; if(i<3){s+=textureSampleCompareLevel(shT,smpC,uv+o,layerOf(i),z);}else{s+=textureSampleCompareLevel(shW,smpC,uv+o,z);} } return s/6.; }
fn terrainSun(p: vec2f) -> f32 { return textureSampleLevel(mT,smp,(p+HALF)/WORLD+.5/f32(HRES),0.).w; }
// Christmas lights. They switch on in a wave that spreads from the camera; fx.x is its radius.
fn lightsOn(p: vec3f) -> f32 { let d=distance(p,F.eye.xyz); return saturate((F.fx.x-d)/(d*.25+15.)); }
fn treeSeed(rot: f32, tint: f32) -> f32 { return fract(rot*17.31+tint*5.77); }
// Most strings are multicoloured, the rest are warm white or a single colour.
fn bulbColor(seed: f32, k: u32) -> vec3f {
  let c=array<vec3f,6>(vec3f(1.,.07,.035),vec3f(.06,.85,.12),vec3f(.07,.22,1.),vec3f(1.,.50,.05),vec3f(.95,.10,.60),vec3f(1.,.62,.28));
  if(seed>.72){ return c[5]; } if(seed>.60){ return c[u32(seed*997.)%5u]; } return c[(k+u32(seed*991.))%5u]; }
// Four circuits per string blink in turn, well below one flash per second.
fn blink(seed: f32, k: u32) -> f32 { let w=sin(6.2831853*(F.misc.x*(.35+.4*fract(seed*37.))+f32(k%4u)*.25+seed*19.)); return .10+.90*smoothstep(-.35,.45,w); }
struct FOut { @location(0) c: vec4f }
`;

/**
 * The board's track near the rider: r = depth pressed in, g = height of the snow pushed up beside it, in metres.
 * The map wraps round like a torus, so riding on only clears the strip that comes into view. Each slice is worked out once,
 * clumps and crumbled edges included, over the few texels it touches. Drawing then only has to read the result.
 */
export const TRACK = { size: 2048, half: 25.6, batch: 64 };
export const trackWGSL = /* wgsl */`
const N=2048; const PX=.025;
// a, b: slice centre and unit right vector. m: half widths at a and b, depth, berm. e.x: which side the edge is on.
struct Slice { a: vec4f, b: vec4f, m: vec4f, e: vec4f }
@group(0) @binding(0) var<uniform> B: vec4i; // first texel (world), number of slices
@group(0) @binding(1) var<storage,read> S: array<Slice>;
@group(0) @binding(2) var<storage,read_write> map: array<u32>;
fn at(q: vec2i) -> u32 { let c=vec2u(((q%N)+N)%N); return c.y*u32(N)+c.x; }
fn rnd(q: vec2i) -> f32 { var h=u32(q.x)*374761393u+u32(q.y)*668265263u; h=(h^(h>>13u))*1274126177u; return f32((h^(h>>16u))&65535u)/65535.; }
fn vn(p: vec2f) -> f32 { let i=vec2i(floor(p)); let f=fract(p); let u=f*f*(3.-2.*f);
  return mix(mix(rnd(i),rnd(i+vec2i(1,0)),u.x),mix(rnd(i+vec2i(0,1)),rnd(i+vec2i(1,1)),u.x),u.y); }
/** Rounded lumps with narrow gaps between them. */
fn lump(p: vec2f) -> f32 { let n=vn(p)*2.-1.; return 1.-n*n; }
fn cross2(a: vec2f, b: vec2f) -> f32 { return a.x*b.y-a.y*b.x; }
@compute @workgroup_size(8,8) fn wipe(@builtin(global_invocation_id) id: vec3u) { map[at(B.xy+vec2i(id.xy))]=0u; }
@compute @workgroup_size(8,8) fn press(@builtin(global_invocation_id) id: vec3u) {
  let q=B.xy+vec2i(id.xy); let p=(vec2f(q)+.5)*PX; let c=at(q); var o=unpack2x16float(map[c]); let was=o;
  for(var k=0;k<B.z;k++){
    let s=S[k]; let d=s.b.xy-s.a.xy; let e=p-s.a.xy; var t=.5; var x=0.;
    // Where the point lies along and across the slice. The slice fans out in a turn, hence the second round.
    for(var j=0;j<3;j++){ let r=normalize(mix(s.a.zw,s.b.zw,clamp(t,0.,1.))); let D=cross2(d,r); if(abs(D)<1e-4){ t=-9.; break; } t=cross2(e,r)/D; x=cross2(d,e)/D; }
    if(t<-.05||t>1.05){continue;} let w=mix(s.m.x,s.m.y,clamp(t,0.,1.)); let out=abs(x)-w; if(out>.9){continue;}
    let soft=smoothstep(.05,.2,s.m.z); let side=s.e.x; let turn=abs(side);
    // Deep snow crumbles in at the edge; a hard piste keeps a clean cut
    let edge=out+(vn(p*9.)-.5)*mix(.012,.09,soft)+(vn(p*27.)-.5)*mix(.008,.03,soft);
    // The working edge cuts deepest; the far edge barely touches
    let tilt=mix(1.,.35+.65*saturate(.5-.5*x/w*sign(side)),turn);
    let depth=s.m.z*tilt*(1.-smoothstep(-.035-.04*soft,.03+.07*soft,edge))*(1.-.16*soft*lump(p*6.5));
    let heap=mix(1.,.25+1.1*saturate(.5+.5*sign(x)*sign(side)),turn); let b=(edge-.07)/select(.13+.05*soft,.055,edge<.07);
    let clod=.16+.52*lump(p*7.3)+.34*lump(p*17.+5.)+.12*vn(p*41.);
    // The faint skirt tells the terrain shader that a track is close by
    o=max(o,vec2f(depth,max(s.m.w*heap*exp(-b*b)*clod,1e-4*(1.-smoothstep(.7,.9,out)))));
  }
  if(any(o!=was)){ map[c]=pack2x16float(o); }
}
`;
/** Reads that track for the terrain and the distant ribbon. */
export const trackReadWGSL = /* wgsl */`
fn trackIn(p: vec2f) -> f32 { let q=abs(p-F.tk.xy)/F.tk.z; return F.tk.w*(1.-smoothstep(.86,.98,max(q.x,q.y))); }
fn trackAt(p: vec2f) -> vec2f { return textureSampleLevel(trackT,smp,p/(F.tk.z*2.),0.).xy; }
fn trackH(p: vec2f) -> f32 { let t=trackAt(p); return t.y*(1.-smoothstep(0.,.02,t.x))-t.x; }
`;
