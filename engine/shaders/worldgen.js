import { wgslConfig } from '../config.js';
const noise = /* wgsl */`
fn h2(p: vec2i) -> vec2f { var v=vec2u(p); v=v*1664525u+1013904223u; v.x+=v.y*1664525u; v.y+=v.x*1664525u; v=v^(v>>vec2u(16u)); v.x+=v.y*1664525u; v.y+=v.x*1664525u; v=v^(v>>vec2u(16u)); return vec2f(v&vec2u(0xffffu))/65535.0; }
fn gn(p: vec2f) -> f32 { let i=vec2i(floor(p)); let f=fract(p); let u=f*f*f*(f*(f*6.-15.)+10.);
  let a=dot(h2(i)*2.-1.,f); let b=dot(h2(i+vec2i(1,0))*2.-1.,f-vec2f(1,0)); let c=dot(h2(i+vec2i(0,1))*2.-1.,f-vec2f(0,1)); let d=dot(h2(i+vec2i(1,1))*2.-1.,f-1.);
  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y)*1.5; }
fn fbm(p0: vec2f, o: i32) -> f32 { var p=p0; var a=0.5; var s=0.; for(var i=0;i<o;i++){ s+=a*gn(p); p=mat2x2f(1.6,1.2,-1.2,1.6)*p+17.3; a*=.5; } return s; }
fn ridged(p0: vec2f, o: i32) -> f32 { var p=p0; var a=0.5; var s=0.; var w=1.; for(var i=0;i<o;i++){ var n=1.-abs(gn(p))*1.6; n=n*n*w; w=clamp(n*1.6,0.,1.); s+=a*n; p=mat2x2f(1.6,1.2,-1.2,1.6)*p+9.1; a*=.5; } return s; }
`;
export const heightWGSL = wgslConfig + noise + /* wgsl */`
@group(0) @binding(0) var<storage,read_write> outH: array<f32>;
@group(0) @binding(1) var<uniform> band: vec4u;
fn peak(p: vec2f, c: vec2f, r: f32, h: f32, w: vec2f) -> vec2f { let q=p-c+w; let m=max(1.-length(q)/r,0.); return vec2f(h*(pow(m,1.55)*.8+m*.2), m); }
// Foreground spur of the opening shot: x = distance along, y = signed offset to its right
fn spurUV(p: vec2f) -> vec2f { let a=vec2f(-375.,1540.); let b=vec2f(255.,370.); let d=normalize(b-a); let q=p-a; return vec2f(dot(q,d)/length(b-a),dot(q,vec2f(-d.y,d.x))); }
fn base(p: vec2f) -> vec2f {
  let w=vec2f(fbm(p/1500.+3.1,4),fbm(p/1500.+41.7,4))*620.;
  var h=300.+p.y*.085+fbm(p/1700.+7.,5)*210.+fbm(p/420.+2.,3)*34.;
  let a=peak(p,vec2f(-3450.,-900.),2350.,2050.,w); let b=peak(p,vec2f(-3900.,2100.),1900.,900.,w); let d=peak(p,vec2f(3900.,-3300.),1500.,520.,w);
  h+=a.x+b.x+d.x;
  var rock=max(a.y*1.35,b.y);
  let rid=ridged((p+w*.5)/1050.+5.,6);
  h+=(rid-.45)*520.*smoothstep(.05,.55,a.y)+(rid-.45)*260.*smoothstep(.1,.6,b.y);
  // Right-hand ridge the run starts from
  let rx=abs(p.x-(3150.+280.*sin(p.y/1000.))+w.x*.35)/1850.; let rz=smoothstep(-2100.,900.,p.y);
  let rr=max(1.-rx,0.)*rz; h+=980.*rr*rr*(3.-2.*rr)+(ridged(p/700.+1.,5)-.45)*170.*smoothstep(.45,.95,rr); rock=max(rock,rr*.75);
  { let u=spurUV(p+vec2f(fbm(p/90.+4.,3),0.)*26.); let env=smoothstep(-.55,.1,u.x)*(1.-smoothstep(.50,.90,u.x)); let cl=smoothstep(-118.,-12.,u.y); h+=env*300.*pow(cl,1.5)*(1.-smoothstep(120.,1000.,u.y)); }
  { let q=p-vec2f(1640.,60.)+w*.22; let m=max(1.-length(q*vec2f(1.,.82))/1120.,0.); h+=1150.*m*m*(2.1-1.1*m); }
  { let q=p-vec2f(-130.,-260.)+w*.05; let m=max(1.-length(q*vec2f(1.,.8))/250.,0.); h+=170.*m; rock=max(rock,m*.8); }
  let e=smoothstep(3300.,5000.,max(abs(p.x),abs(p.y))); h+=e*(330.+fbm(p/900.+77.,5)*420.);
  return vec2f(h,rock);
}
// Directional gullies laid along the slope (erosion-filter style)
fn gully(p: vec2f, dir: vec2f) -> vec3f { let ip=vec2i(floor(p)); let fp=fract(p); var va=vec3f(0); var wt=0.;
  for(var i=-2;i<=1;i++){ for(var j=-2;j<=1;j++){ let o=vec2f(f32(i),f32(j)); let pp=fp+o-h2(ip-vec2i(i,j))*.5; let w=exp(-dot(pp,pp)*2.); wt+=w; let m=dot(pp,dir)*6.2831; va+=vec3f(cos(m),-sin(m)*dir)*w; } } return va/wt; }
@compute @workgroup_size(16,16) fn genHeight(@builtin(global_invocation_id) id: vec3u) {
  let px=vec2u(id.x,id.y+band.x); let p=vec2f(px)*CELL-HALF; let e=14.;
  let b=base(p); let g=vec2f(base(p+vec2f(e,0)).x-b.x,base(p+vec2f(0,e)).x-b.x)/e; let slope=length(g);
  let steep=smoothstep(.12,.75,slope); var amp=mix(5.,60.,steep*smoothstep(.02,.4,b.y)); var h=b.x; var f=1./330.; var d=vec2f(0);
  let dir0=vec2f(g.y,-g.x)/max(slope,.25)*1.1;
  for(var i=0;i<6;i++){ let n=gully(p*f,dir0+vec2f(d.y,-d.x)*1.3); h+=n.x*amp; d+=n.yz*amp*f*2.2; amp*=.47; f*=1.95; }
  outH[id.x+(id.y)*u32(HRES)]=h;
}`;

export const surfaceWGSL = wgslConfig + noise + /* wgsl */`
@group(0) @binding(0) var hT: texture_2d<f32>;
@group(0) @binding(1) var pisteT: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.,0.,1.); }
fn H(c: vec2i) -> f32 { return textureLoad(hT,clamp(c,vec2i(0),vec2i(HRES-1)),0).x; }
fn Hb(p: vec2f) -> f32 { let g=clamp((p+HALF)/CELL,vec2f(0),vec2f(f32(HRES)-1.001)); let i=vec2i(g); let f=fract(g); return mix(mix(H(i),H(i+vec2i(1,0)),f.x),mix(H(i+vec2i(0,1)),H(i+vec2i(1,1)),f.x),f.y); }
fn spurUV(p: vec2f) -> vec2f { let a=vec2f(-375.,1540.); let b=vec2f(255.,370.); let d=normalize(b-a); let q=p-a; return vec2f(dot(q,d)/length(b-a),dot(q,vec2f(-d.y,d.x))); }
struct O { @location(0) n: vec2f, @location(1) m: vec4f }
@fragment fn fs(@builtin(position) q: vec4f) -> O {
  let c=vec2i(q.xy); let p=vec2f(c)*CELL-HALF; let h=H(c);
  let g=vec2f(H(c+vec2i(1,0))-H(c-vec2i(1,0)),H(c+vec2i(0,1))-H(c-vec2i(0,1)))/(2.*CELL);
  let wide=vec2f(H(c+vec2i(5,0))-H(c-vec2i(5,0)),H(c+vec2i(0,5))-H(c-vec2i(0,5)))/(10.*CELL);
  let lap=(H(c+vec2i(4,0))+H(c-vec2i(4,0))+H(c+vec2i(0,4))+H(c-vec2i(0,4))-4.*h)*.1;
  // Positive weights mark the run. Negative weights control forest density.
  let weight=textureLoad(pisteT,c,0).x; let piste=max(weight,0.);
  let s=length(g); let n=fbm(p/60.+9.,4);
  var rock=smoothstep(1.32,1.90,s*.75+length(wide)*.25+n*.7+fbm(vec2f(p.x+p.y,p.x-p.y)/vec2f(23.,140.),3)*.5-lap*.07); rock*=1.-smoothstep(.2,.8,piste);
  let big=fbm(p/520.+31.,4); let alt=h+big*420.+n*90.;
  var f=1.-smoothstep(880.,1120.,alt);
  f*=1.-smoothstep(.62,.86,length(wide)+n*.2);
  f*=1.-smoothstep(.16,.24,big-.02+n*.12);
  { let q=fbm(p/170.+63.,3)+fbm(p/900.+13.,2)*.8; f*=1.-smoothstep(.27,.33,q+.05*(1.-smoothstep(900.,1300.,length(p-vec2f(-250.,500.)))))*step(p.y,1150.); }   // valley glades
  // Opening-shot ridge: bare crest and near snowfield; the forest starts at a ragged front facing the camera, so its shadows rake towards it
  { let u=spurUV(p); let v=u.y+n*30.+fbm(p/24.+17.,2)*34.; let crest=1.-smoothstep(24.,44.,abs(v-8.)); let m=vec2f(u.x*1329.,u.y); let front=(1.-smoothstep(440.,462.,m.x+n*46.+fbm(p/30.+3.,2)*40.-max(m.y-60.,0.)*.35))*step(-40.,v)*(1.-smoothstep(330.,380.,v));
    let near=1.-smoothstep(14.,30.,length((m-vec2f(405.,92.))*vec2f(1.,.62))+n*20.); let field=front*(1.-near); f*=mix(1.,.50+.5*smoothstep(-.1,.25,fbm(p/27.+51.,2)),step(0.,u.x)*step(u.x,.75)*step(-10.,v)); f*=1.-max(crest,field)*step(-.2,u.x)*step(u.x,1.05); }
  // Stands along ledge roads (packed below -2) grow in clumps whatever the slope
  { let st=saturate(-weight-2.); f=max(f,st*.55*smoothstep(.02,.30,fbm(p/64.+71.,3))); if(weight<-1.9){ rock*=.6*smoothstep(.12,.32,n); } }
  f*=1.-smoothstep(.02,.5,piste+n*.25*step(.001,piste));
  f*=1.-smoothstep(.1,.5,rock);
  // Baked terrain sun visibility with a soft penumbra
  var vis=1.; var t=5.; let sl=SUN.xz; for(var i=0;i<150;i++){ let y=h+1.5+SUN.y*t; if(y>2700.){break;} let k=(y-Hb(p+sl*t)); vis=min(vis,.5+k/(t*.022+1.)); if(vis<=0.){break;} t+=max(4.,min(abs(k)*.9,60.)+t*.012); if(t>9000.){break;} }
  return O(g,vec4f(rock,f,piste,clamp(vis,0.,1.)));
}
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment fn mip(@builtin(position) q: vec4f) -> @location(0) vec4f { let c=vec2i(q.xy)*2; return (textureLoad(src,c,0)+textureLoad(src,c+vec2i(1,0),0)+textureLoad(src,c+vec2i(0,1),0)+textureLoad(src,c+vec2i(1,1),0))*.25; }`;

export const placeWGSL = wgslConfig + noise + /* wgsl */`
@group(0) @binding(4) var pisteT: texture_2d<f32>;
struct Tile { lo: f32, hi: f32, count: u32, first: u32 }
@group(0) @binding(0) var hT: texture_2d<f32>; @group(0) @binding(1) var mT: texture_2d<f32>;
@group(0) @binding(2) var<storage,read_write> tiles: array<Tile>; @group(0) @binding(3) var<storage,read_write> trees: array<vec2u>;
fn H(c: vec2i) -> f32 { return textureLoad(hT,clamp(c,vec2i(0),vec2i(HRES-1)),0).x; }
fn Hb(p: vec2f) -> f32 { let g=clamp((p+HALF)/CELL,vec2f(0),vec2f(f32(HRES)-1.001)); let i=vec2i(g); let f=fract(g); return mix(mix(H(i),H(i+vec2i(1,0)),f.x),mix(H(i+vec2i(0,1)),H(i+vec2i(1,1)),f.x),f.y); }
@compute @workgroup_size(64) fn place(@builtin(global_invocation_id) id: vec3u) {
  let t=id.x; if(t>=TILES*TILES){return;} let o=vec2f(f32(t%TILES),f32(t/TILES))*TILE-HALF; var n=0u; var lo=1e9; var hi=-1e9; let step=TILE/f32(SIDE);
  for(var k=0u;k<SLOTS;k++){
    let cell=vec2u(k%SIDE,k/SIDE); let gc=vec2i(vec2u(t%TILES,t/TILES)*SIDE+cell); let r=h2(gc); let r2=h2(gc+vec2i(9173,3301));
    let lp=(vec2f(cell)+.08+r*.84)*step; let p=o+lp; let m=textureLoad(mT,vec2i((p+HALF)/CELL),0);
    let patchv=fbm(p/85.,2); let dens=m.y*(1.10+patchv*1.1+fbm(p/23.+5.,2)*.5)*(1.-.62*smoothstep(.0,.55,-textureLoad(pisteT,vec2i((p+HALF)/CELL),0).x));
    if(r2.x>dens){continue;}
    // Mix of mature trees, understory and edge saplings
    var s=mix(.62,1.18,pow(r2.y,.8))*(1.+patchv*.35); let h3=h2(gc+vec2i(77,-1234)); if(h3.x<.13){s*=.45;} s*=mix(.55,1.,smoothstep(.15,.8,m.y));
    s=clamp(s,.2,1.45); let y=Hb(p)-.25;
    let v=u32(h3.y*3.999); let q=vec2u(lp/TILE*4095.);
    trees[t*SLOTS+n]=vec2u(q.x|(q.y<<12u)|(v<<24u)|(u32(h3.x*63.)<<26u), u32(clamp((y+200.)/3200.,0.,1.)*65535.)|(u32((s-.2)/1.3*255.)<<16u)|(u32(fract(r.x*7.31+r2.x*3.)*255.)<<24u));
    n++; lo=min(lo,y); hi=max(hi,y+s*TREE_H);
  }
  tiles[t]=Tile(lo,hi,n,0u);
}`;
