import{c as W,J as _,K as j,Q as C,N as B,n as O,M as X,P as Y,S as Z,q as ee,f as $,g as T,l as te,t as se}from"./marble.js";import{T as oe,P as ae,b as le,c as U}from"./app.js";class V{cols;rows;heat;next;openFor;set;setAge;diffusion;cooling;openAt;setAfter;deposit;radius;openCells=0;setCells=0;lastDeposit=0;lastSet=0;longest=0;fed=!1;constructor(e){this.cols=e.cols,this.rows=e.rows;const u=e.cols*e.rows;this.heat=new Float32Array(u),this.next=new Float32Array(u),this.openFor=new Float32Array(u),this.set=new Uint8Array(u),this.setAge=new Float32Array(u),this.diffusion=e.diffusion??3.2,this.cooling=e.cooling??.18,this.openAt=e.openAt??1,this.setAfter=e.setAfter??3,this.deposit=e.deposit??24,this.radius=e.radius??5.2}reset(){this.heat.fill(0),this.openFor.fill(0),this.set.fill(0),this.setAge.fill(0),this.openCells=0,this.setCells=0,this.longest=0}touch(e,u,A,d,m=1){const t=1/(1+A/22*(A/22)),l=this.deposit*t*m*d;if(l<=0)return 0;const o=this.radius,x=o*o,i=Math.max(0,Math.floor(e-o)),n=Math.min(this.cols-1,Math.ceil(e+o)),S=Math.max(0,Math.floor(u-o)),R=Math.min(this.rows-1,Math.ceil(u+o));let r=0;for(let s=S;s<=R;s++)for(let g=i;g<=n;g++){const h=g-e,a=s-u,b=h*h+a*a;if(b>x)continue;const y=Math.exp(-b/(x*.35)),M=s*this.cols+g;this.heat[M]+=l*y,r+=l*y}return this.lastDeposit=r,this.fed=r>0,r}step(e){const{cols:u,rows:A,heat:d,next:m,openFor:t,set:l,setAge:o}=this,x=Math.min(.24,this.diffusion*e),i=this.cooling*e;let n=0,S=0,R=0;for(let r=0;r<A;r++){const s=r>0?r-1:r,g=r<A-1?r+1:r;for(let h=0;h<u;h++){const a=r*u+h,b=h>0?a-1:a,y=h<u-1?a+1:a,M=d[b]+d[y]+d[s*u+h]+d[g*u+h]-4*d[a];let v=d[a]+x*M;l[a]?(v=Math.max(v-i,this.openAt*1.05),o[a]+=e,S++,n++):(v=v>i?v-i:0,v>this.openAt?(n++,this.fed?(t[a]+=e,t[a]>=this.setAfter&&(l[a]=1,R++),t[a]>this.longest&&(this.longest=t[a])):t[a]=Math.max(0,t[a]-e*.6)):t[a]=0),m[a]=v>4?4:v}}d.set(m),this.openCells=n,this.setCells=S,this.lastSet=R,this.lastDeposit=0,this.fed=!1}}const ie=`
${ee}
precision highp float;
uniform sampler2D uState; uniform vec2 uGrid; uniform vec2 uRes; uniform float uTime;
uniform vec2 uPointer; uniform float uDwell; uniform float uPointerOn; uniform float uHue; uniform float uSat; uniform float uSetHue;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float heatAt(vec2 uv) { return texture2D(uState, uv).r * 4.0; }
void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uGrid;
  vec4 st = texture2D(uState, uv);
  float h = st.r * 4.0;
  float setAge = st.g * 8.0;
  float isSet = step(0.001, st.g);
  // Gradient of heat : the slope of the pool, used as refraction.
  float gx = heatAt(uv + vec2(texel.x, 0.0)) - heatAt(uv - vec2(texel.x, 0.0));
  float gy = heatAt(uv + vec2(0.0, texel.y)) - heatAt(uv - vec2(0.0, texel.y));
  float aspect = uRes.x / uRes.y;
  vec2 muv = vec2(uv.x * aspect, uv.y) * 0.62 + vec2(0.1, 0.15);
  // Liquid marble moves slowly ; set marble is still.
  float still = smoothstep(0.0, 1.2, setAge);
  vec2 flow = vec2(sin(uTime * 0.11 + uv.y * 4.0), cos(uTime * 0.09 + uv.x * 3.0)) * 0.006 * (1.0 - still);
  vec2 refr = vec2(gx, gy) * 0.05 * (1.0 - still);
  vec3 liquid = marble(muv + flow + refr, uHue + uSetHue * still, uSat);
  // The frozen sheet : near black, grained, with the marble barely showing.
  float grain = hash(floor(uv * uRes * 0.5)) * 0.018;
  vec3 ghost = marble(muv, uHue, uSat * 0.4);
  float thin = smoothstep(0.25, 0.9, h);
  vec3 frost = vec3(0.02, 0.02, 0.022) + grain + ghost * (0.05 + 0.22 * thin);
  float open = smoothstep(0.9, 1.08, h);
  vec3 col = mix(frost, liquid, open);
  // A pale rim where the ice is thinnest, like the whitening of worked material.
  float rim = smoothstep(0.62, 0.98, h) * (1.0 - smoothstep(0.98, 1.25, h));
  col = mix(col, vec3(0.86, 0.85, 0.82), rim * 0.55 * (1.0 - isSet));
  // Set pools : a fine hairline at their boundary, and a little more light.
  float nb = step(0.001, texture2D(uState, uv + vec2(0.0, texel.y)).g) + step(0.001, texture2D(uState, uv - vec2(0.0, texel.y)).g)
           + step(0.001, texture2D(uState, uv + vec2(texel.x, 0.0)).g) + step(0.001, texture2D(uState, uv - vec2(texel.x, 0.0)).g);
  float edgeMask = isSet * step(0.5, 4.0 - nb);
  col = mix(col, vec3(0.92, 0.91, 0.88), edgeMask * 0.8 * still);
  col += liquid * 0.12 * still;
  // Pointer : a hairline ring that fills as the dwell approaches commitment.
  vec2 px = (uv - uPointer) * uRes;
  float d = length(px);
  float ring = smoothstep(1.2, 0.4, abs(d - 13.0));
  float ang = atan(px.y, px.x) / 6.2831853 + 0.5;
  float arc = step(ang, uDwell) * smoothstep(1.6, 0.6, abs(d - 17.5));
  float dot = smoothstep(2.2, 1.2, d);
  col = mix(col, vec3(0.93), (ring * 0.55 + arc + dot) * uPointerOn);
  gl_FragColor = vec4(col, 1.0);
}`,ne="varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";function ce(f){const e=W(f.stage,{clear:197379,fov:30}),{scene:u,renderer:A}=e,d={value:null},m=f.coarse?6:7;let t=Math.min(260,Math.max(60,Math.round(e.width/m))),l=Math.min(180,Math.max(40,Math.round(e.height/m))),o=new V({cols:t,rows:l}),x=new Uint8Array(t*l*4),i=new _(x,t,l,j);i.magFilter=C,i.minFilter=C,i.colorSpace=B;const n={uMarble:d,uState:{value:i},uGrid:{value:new O(t,l)},uRes:{value:new O(e.width,e.height)},uTime:{value:0},uPointer:{value:new O(-1,-1)},uDwell:{value:0},uPointerOn:{value:0},uHue:{value:oe.delay.hue},uSat:{value:1.7},uSetHue:{value:-70}},S=new X(new Y(2,2),new Z({uniforms:n,vertexShader:ne,fragmentShader:ie,depthTest:!1}));S.frustumCulled=!1,u.add(S);const R=()=>{t=Math.min(260,Math.max(60,Math.round(e.width/m))),l=Math.min(180,Math.max(40,Math.round(e.height/m))),o=new V({cols:t,rows:l}),x=new Uint8Array(t*l*4),i.dispose(),i=new _(x,t,l,j),i.magFilter=C,i.minFilter=C,i.colorSpace=B,n.uState.value=i,n.uGrid.value.set(t,l),n.uRes.value.set(e.width,e.height)};e.onResize=(c,p)=>{Math.abs(c-n.uRes.value.x)>2||Math.abs(p-n.uRes.value.y)>140?R():n.uRes.value.set(c,p)};const r=new ae(f.stage);let s=null,g="pointer",h=0;const a=c=>{const p=c.shiftKey?24:9;s||(s={x:e.width/2,y:e.height/2,hold:!1});let w=!0;switch(c.key){case"ArrowLeft":s.x-=p;break;case"ArrowRight":s.x+=p;break;case"ArrowUp":s.y-=p;break;case"ArrowDown":s.y+=p;break;case" ":case"Enter":s.hold=!s.hold,f.announce(s.hold?"Resting on the sheet.":"Lifted.");break;case"r":case"R":b();break;default:w=!1}w&&(c.preventDefault(),g="key",h=performance.now(),s.x=T(s.x,0,e.width),s.y=T(s.y,0,e.height))};f.stage.addEventListener("keydown",a),r.on(()=>{g="pointer"});const b=()=>{o.reset(),U.freeze(),f.announce("Refrozen.")};f.setControls([le("Refreeze",b)]);let y=0;const M=1/60;let v=0,G=0,L=0;return e.onFrame=(c,p)=>{const w=r.update(p);let P=-1,D=-1,E=0,F=!1,H=1;g==="key"&&s?(P=s.x,D=s.y,F=s.hold||p-h<1500,E=p-h<120?60:0,H=s.hold?1.4:1):w.present&&(!w.touch||w.down)&&(P=w.x,D=w.y,F=!0,E=w.speed,H=w.down?1.6:1),y+=c;let q=0;for(;y>=M&&q<4;){F&&o.touch(P/e.width*t,(1-D/e.height)*l,E/m,M,H);const k=o.lastDeposit;o.step(M),o.lastSet>0&&v<=0&&(U.settle(),v=.35,f.announce("Set.")),U.simmer(F?Math.min(1,k*.4):0),y-=M,q++}v-=c,q===4&&(y=0);const{heat:K,setAge:I,set:J}=o;for(let k=0,z=0;k<K.length;k++,z+=4)x[z]=Math.min(255,K[k]*63.75),x[z+1]=J[k]?Math.min(255,8+I[k]*31.9):0;i.needsUpdate=!0,n.uTime.value=p/1e3,n.uPointer.value.set(P/e.width,1-D/e.height),n.uPointerOn.value=$(n.uPointerOn.value,F&&(g==="key"||!w.touch)?1:0,20,c);const Q=T(Math.round(P/e.width*t),0,t-1),N=T(Math.round((1-D/e.height)*l),0,l-1)*t+Q;n.uDwell.value=F?o.set[N]?1:T(o.openFor[N]/o.setAfter,0,1):0,G=$(G,o.openCells/(t*l)*100,6,c),L=$(L,o.setCells/(t*l)*100,6,c),f.setStatus(`open ${G.toFixed(1).padStart(4,"0")}% · set ${L.toFixed(1).padStart(4,"0")}% · longest dwell ${o.longest.toFixed(1)} s`)},te(A).then(c=>{d.value=c}),e.start(),f.setStatus("Rest on the sheet."),se("dwell",{get thaw(){return o},cell:m}),{dispose(){f.stage.removeEventListener("keydown",a),r.dispose(),U.simmer(0),i.dispose(),e.dispose()}}}export{ce as mount};
