import * as THREE from "three"
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js"
import { RenderPass } from "three/addons/postprocessing/RenderPass.js"
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js"
import { OutputPass } from "three/addons/postprocessing/OutputPass.js"
import { m } from "../shared/assets.js"
import { calm, next } from "../shared/run.js"
import { keyboardPointer } from "../shared/keys.js"

// Lean : a fluid floor. Slow movement drags the surface and it settles back.
// Fast movement turns the surface over to a second material, and that stays.

const SIM = 384 // velocity grid
const DYE = 1024 // surface map and line buffer
const PN = 256 // PN * PN line particles
const HORIZON = 0.42 // in NDC y
const DEPTH_C = 0.6

const canvas = document.getElementById("stage")
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.autoClear = false

const VERT = `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const tri = new THREE.BufferGeometry()
tri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const quadScene = new THREE.Scene()
const quad = new THREE.Mesh(tri, null)
quad.frustumCulled = false
quadScene.add(quad)

const mat = (frag, uniforms) =>
  new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: "precision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 o;\n" + frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
  })

const target = (w, h, type, filter) => {
  const t = new THREE.WebGLRenderTarget(w, h, {
    type,
    format: THREE.RGBAFormat,
    minFilter: filter,
    magFilter: filter,
    depthBuffer: false,
    stencilBuffer: false,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  })
  t.texture.generateMipmaps = false
  return t
}
const pair = (w, h, type = THREE.HalfFloatType, filter = THREE.LinearFilter) => {
  const p = {
    read: target(w, h, type, filter),
    write: target(w, h, type, filter),
    swap() {
      const t = p.read
      p.read = p.write
      p.write = t
    },
  }
  return p
}
const run = (material, out) => {
  quad.material = material
  renderer.setRenderTarget(out)
  renderer.render(quadScene, cam)
}

const vel = pair(SIM, SIM)
const prs = pair(SIM, SIM)
const tmp = target(SIM, SIM, THREE.HalfFloatType, THREE.LinearFilter) // curl, then divergence
const state = pair(DYE, DYE) // rg : where each point of the surface came from, b : turned
const trail = pair(DYE, DYE)
const ppos = pair(PN, PN, THREE.FloatType, THREE.NearestFilter)

const texel = new THREE.Vector2(1 / SIM, 1 / SIM)

const mSplat = mat(
  `
uniform sampler2D uVel; uniform vec2 uA, uB, uForce; uniform float uRad, uTime, uAmb, uDt;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0); return length(pa - ba * h); }
void main() {
  vec2 v = texture(uVel, vUv).xy;
  float d = seg(vUv, uA, uB);
  v += uForce * exp(-d * d / (uRad * uRad));
  // A slow drift so the floor is never still.
  vec2 a = vec2(sin(vUv.y * 9.4 + uTime * 0.21) + 0.6 * sin(vUv.y * 18.8 + uTime * 0.13 + vUv.x * 4.0),
                sin(vUv.x * 7.5 - uTime * 0.17) + 0.6 * sin(vUv.x * 16.3 + uTime * 0.11 + vUv.y * 3.0));
  v += a * uAmb * uDt;
  // Soft walls.
  vec2 e = smoothstep(0.0, 0.03, vUv) * smoothstep(0.0, 0.03, 1.0 - vUv);
  v *= e.x * e.y;
  o = vec4(v, 0.0, 1.0);
}`,
  {
    uVel: { value: null },
    uA: { value: new THREE.Vector2() },
    uB: { value: new THREE.Vector2() },
    uForce: { value: new THREE.Vector2() },
    uRad: { value: 0.04 },
    uTime: { value: 0 },
    uAmb: { value: 0.05 },
    uDt: { value: 0.016 },
  },
)

const mCurl = mat(
  `
uniform sampler2D uVel; uniform vec2 uTexel;
void main() {
  float l = texture(uVel, vUv - vec2(uTexel.x, 0.0)).y, r = texture(uVel, vUv + vec2(uTexel.x, 0.0)).y;
  float b = texture(uVel, vUv - vec2(0.0, uTexel.y)).x, t = texture(uVel, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(0.5 * ((r - l) - (t - b)), 0.0, 0.0, 1.0);
}`,
  { uVel: { value: null }, uTexel: { value: texel } },
)

const mVort = mat(
  `
uniform sampler2D uVel, uCurl; uniform vec2 uTexel; uniform float uDt, uStrength;
void main() {
  float l = abs(texture(uCurl, vUv - vec2(uTexel.x, 0.0)).x), r = abs(texture(uCurl, vUv + vec2(uTexel.x, 0.0)).x);
  float b = abs(texture(uCurl, vUv - vec2(0.0, uTexel.y)).x), t = abs(texture(uCurl, vUv + vec2(0.0, uTexel.y)).x);
  float c = texture(uCurl, vUv).x;
  vec2 f = 0.5 * vec2(t - b, l - r);
  f = f / (length(f) + 1e-5) * uStrength * c;
  o = vec4(texture(uVel, vUv).xy + f * uDt, 0.0, 1.0);
}`,
  { uVel: { value: null }, uCurl: { value: null }, uTexel: { value: texel }, uDt: { value: 0.016 }, uStrength: { value: 0.012 } },
)

const mDiv = mat(
  `
uniform sampler2D uVel; uniform vec2 uTexel;
void main() {
  float l = texture(uVel, vUv - vec2(uTexel.x, 0.0)).x, r = texture(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture(uVel, vUv - vec2(0.0, uTexel.y)).y, t = texture(uVel, vUv + vec2(0.0, uTexel.y)).y;
  o = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`,
  { uVel: { value: null }, uTexel: { value: texel } },
)

const mPressure = mat(
  `
uniform sampler2D uP, uDiv; uniform vec2 uTexel;
void main() {
  float l = texture(uP, vUv - vec2(uTexel.x, 0.0)).x, r = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture(uP, vUv - vec2(0.0, uTexel.y)).x, t = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4((l + r + b + t - texture(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
  { uP: { value: null }, uDiv: { value: null }, uTexel: { value: texel } },
)

const mProject = mat(
  `
uniform sampler2D uP, uVel; uniform vec2 uTexel;
void main() {
  float l = texture(uP, vUv - vec2(uTexel.x, 0.0)).x, r = texture(uP, vUv + vec2(uTexel.x, 0.0)).x;
  float b = texture(uP, vUv - vec2(0.0, uTexel.y)).x, t = texture(uP, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(texture(uVel, vUv).xy - 0.5 * vec2(r - l, t - b), 0.0, 1.0);
}`,
  { uP: { value: null }, uVel: { value: null }, uTexel: { value: texel } },
)

const mAdvectVel = mat(
  `
uniform sampler2D uVel; uniform float uDt, uKeep;
void main() { vec2 c = vUv - uDt * texture(uVel, vUv).xy; o = vec4(texture(uVel, c).xy * uKeep, 0.0, 1.0); }`,
  { uVel: { value: null }, uDt: { value: 0.016 }, uKeep: { value: 0.99 } },
)

const mState = mat(
  `
uniform sampler2D uVel, uState; uniform vec2 uA, uB; uniform float uDt, uRad, uTurn, uReset;
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0); return length(pa - ba * h); }
void main() {
  vec2 v = texture(uVel, vUv).xy;
  vec4 s = texture(uState, vUv - uDt * v);
  float turned = s.b;
  // Speed turns the surface over : under the hand, and wherever the flow itself runs fast.
  float d = seg(vUv, uA, uB);
  turned += uTurn * exp(-d * d / (uRad * uRad));
  turned += smoothstep(0.55, 1.6, length(v)) * uDt * 2.2;
  turned = clamp(turned * (1.0 - 0.012 * uDt), 0.0, 1.0);
  // The surface eases back to where it lay, slowly once it has turned.
  vec2 src = mix(s.rg, vUv, clamp(uDt * mix(0.55, 0.02, smoothstep(0.0, 0.5, turned)), 0.0, 1.0));
  if (uReset > 0.5) { src = mix(src, vUv, 0.12); turned *= 0.86; }
  o = vec4(src, turned, 1.0);
}`,
  {
    uVel: { value: null },
    uState: { value: null },
    uA: { value: new THREE.Vector2() },
    uB: { value: new THREE.Vector2() },
    uDt: { value: 0.016 },
    uRad: { value: 0.04 },
    uTurn: { value: 0 },
    uReset: { value: 0 },
  },
)

const mInitState = mat(`void main() { o = vec4(vUv, 0.0, 1.0); }`, {})
const mInitPos = mat(
  `
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() { o = vec4(h(vUv), h(vUv + 3.1), h(vUv + 7.7) * 6.0, h(vUv + 11.3)); }`,
  {},
)

const mPos = mat(
  `
uniform sampler2D uPos, uVel; uniform float uDt, uTime;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec4 p = texture(uPos, vUv);
  p.xy += texture(uVel, p.xy).xy * uDt;
  p.z -= uDt;
  if (p.z < 0.0 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) {
    p.xy = vec2(h(vUv + uTime), h(vUv + uTime + 5.3));
    p.z = 2.0 + 5.0 * h(vUv + uTime + 9.1);
  }
  o = p;
}`,
  { uPos: { value: null }, uVel: { value: null }, uDt: { value: 0.016 }, uTime: { value: 0 } },
)

const mFade = mat(
  `
uniform sampler2D uTrail, uVel; uniform float uKeep, uDt;
void main() { o = vec4(texture(uTrail, vUv - uDt * texture(uVel, vUv).xy).r * uKeep, 0.0, 0.0, 1.0); }`,
  { uTrail: { value: null }, uVel: { value: null }, uKeep: { value: 0.95 }, uDt: { value: 0.016 } },
)

// Line particles, drawn as points into the trail buffer.
const refs = new Float32Array(PN * PN * 3)
for (let i = 0; i < PN * PN; i++) {
  refs[i * 3] = ((i % PN) + 0.5) / PN
  refs[i * 3 + 1] = (Math.floor(i / PN) + 0.5) / PN
}
const pGeo = new THREE.BufferGeometry()
pGeo.setAttribute("position", new THREE.BufferAttribute(refs, 3))
const mPoints = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  vertexShader: `precision highp float; precision highp sampler2D;
in vec3 position; uniform sampler2D uPos, uVel; out float vA;
void main() {
  vec4 p = texture(uPos, position.xy);
  float sp = length(texture(uVel, p.xy).xy);
  vA = smoothstep(0.02, 0.5, sp) * smoothstep(0.0, 0.4, p.z);
  gl_Position = vec4(p.xy * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0 + step(0.92, p.w);
}`,
  fragmentShader: `precision highp float; in float vA; out vec4 o; void main() { o = vec4(vA * 0.32, 0.0, 0.0, 1.0); }`,
  uniforms: { uPos: { value: null }, uVel: { value: null } },
  blending: THREE.AdditiveBlending,
  depthTest: false,
  depthWrite: false,
  transparent: true,
})
const points = new THREE.Points(pGeo, mPoints)
points.frustumCulled = false
const pointScene = new THREE.Scene()
pointScene.add(points)

// The room : a floor in perspective, and its reflection above the horizon.
const mShow = mat(
  `
uniform sampler2D uState, uTrail, uVel, uMatA, uMatB;
uniform vec2 uRes; uniform float uTime, uHorizon, uC, uFade;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 floorUV(vec2 ndc, out float depth) {
  float s = clamp((ndc.y + 1.0) / (uHorizon + 1.0), 0.0, 1.0);
  float d = 1.0 / (1.0 - uC * s), dmax = 1.0 / (1.0 - uC);
  depth = (d - 1.0) / (dmax - 1.0);
  return vec2(0.5 + ndc.x * 0.5 * d / dmax, depth);
}
vec3 surface(vec2 uv, float depth) {
  vec4 st = texture(uState, uv);
  vec2 m = st.rg;
  float turned = smoothstep(0.04, 0.55, st.b);
  vec3 a = texture(uMatA, m).rgb;
  float la = dot(a, vec3(0.2126, 0.7152, 0.0722));
  a = vec3(pow(la, 1.25)) * vec3(0.62, 0.64, 0.7);
  vec3 b = texture(uMatB, m * 0.85 + 0.07).rgb;
  float lb = dot(b, vec3(0.2126, 0.7152, 0.0722));
  b = clamp(mix(vec3(lb), b, 1.5), 0.0, 1.0);
  b = b * 0.92 / (1.0 + 0.35 * lb * lb);
  vec3 col = mix(a, b, turned);
  // Light off the moving surface.
  vec2 e = vec2(1.5 / 384.0, 0.0);
  float hx = length(texture(uVel, uv + e.xy).xy) - length(texture(uVel, uv - e.xy).xy);
  float hy = length(texture(uVel, uv + e.yx).xy) - length(texture(uVel, uv - e.yx).xy);
  vec3 n = normalize(vec3(-hx * 5.0, -hy * 5.0, 1.0));
  float spec = pow(max(dot(n, normalize(vec3(0.25, 0.6, 0.75))), 0.0), 24.0);
  col += spec * mix(0.05, 0.3, turned);
  // Flow lines.
  float t = texture(uTrail, uv).r;
  col += t * mix(vec3(0.5, 0.56, 0.66), b * 1.4 + 0.15, turned) * 0.9;
  // Edges of the floor fall away into the dark.
  vec2 ed = smoothstep(0.0, 0.06, uv) * smoothstep(0.0, 0.06, 1.0 - uv);
  col *= ed.x * ed.y;
  col *= mix(1.0, 0.3, depth * depth);
  return col;
}
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float depth; vec3 col;
  if (ndc.y < uHorizon) {
    vec2 uv = floorUV(ndc, depth);
    col = surface(uv, depth);
  } else {
    // The far wall holds a dim, softened reflection of the floor.
    float up = (ndc.y - uHorizon) / (1.0 - uHorizon);
    vec2 r = vec2(ndc.x, uHorizon - (ndc.y - uHorizon) * 1.6);
    vec2 uv = floorUV(r, depth);
    vec3 acc = vec3(0.0);
    for (int i = -2; i <= 2; i++) acc += surface(uv + vec2(float(i) * 0.004 * (1.0 + up * 4.0), 0.0), depth);
    col = acc / 5.0 * mix(0.42, 0.0, smoothstep(0.0, 1.0, up));
  }
  float hl = exp(-abs(ndc.y - uHorizon) * 60.0);
  col += hl * vec3(0.03, 0.035, 0.05);
  float vg = smoothstep(1.35, 0.35, length(ndc * vec2(0.82, 0.9)));
  col *= mix(0.25, 1.0, vg);
  col += (hash(vUv * uRes + uTime) - 0.5) * 0.012;
  o = vec4(col * uFade, 1.0);
}`,
  {
    uState: { value: null },
    uTrail: { value: null },
    uVel: { value: null },
    uMatA: { value: null },
    uMatB: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uHorizon: { value: HORIZON },
    uC: { value: DEPTH_C },
    uFade: { value: 0 },
  },
)

const showScene = new THREE.Scene()
const showQuad = new THREE.Mesh(tri, mShow)
showQuad.frustumCulled = false
showScene.add(showQuad)
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType }))
composer.addPass(new RenderPass(showScene, cam))
const bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.28, 0.6, 0.86)
composer.addPass(bloom)
composer.addPass(new OutputPass())

// Materials
const SETS = [
  { name: "Chrome over poured paint", a: m("lean/a1.jpg"), b: m("lean/b1.jpg") },
  { name: "Dark resin over oil film", a: m("lean/a2.jpg"), b: m("lean/b2.jpg") },
]
const loader = new THREE.TextureLoader()
const loadTex = (url) =>
  new Promise((res) =>
    loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping
      t.anisotropy = 8
      res(t)
    }),
  )
let setIndex = 0
let fadeTarget = 0
const cache = {}
async function useSet(i) {
  setIndex = i
  fadeTarget = 0
  const s = SETS[i]
  cache[i] ??= await Promise.all([loadTex(s.a), loadTex(s.b)])
  await new Promise((r) => setTimeout(r, 260))
  mShow.uniforms.uMatA.value = cache[i][0]
  mShow.uniforms.uMatB.value = cache[i][1]
  fadeTarget = 1
  document.querySelectorAll("[data-set]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.set) === i)))
}

// Screen position to a point on the floor.
function toFloor(clientX, clientY) {
  const r = canvas.getBoundingClientRect()
  const x = ((clientX - r.left) / r.width) * 2 - 1
  let y = -(((clientY - r.top) / r.height) * 2 - 1)
  if (y > HORIZON) y = HORIZON - (y - HORIZON) * 1.6
  const s = Math.min(1, Math.max(0, (y + 1) / (HORIZON + 1)))
  const d = 1 / (1 - DEPTH_C * s),
    dmax = 1 / (1 - DEPTH_C)
  return { x: 0.5 + x * 0.5 * (d / dmax), y: (d - 1) / (dmax - 1) }
}

const hand = { x: 0.5, y: 0.3, px: 0.5, py: 0.3, has: false, fresh: false, lastMove: 0 }
let speedShown = 0
let turnedOnce = false
const onMove = (e) => {
  const p = toFloor(e.clientX, e.clientY)
  if (!hand.has) {
    hand.px = p.x
    hand.py = p.y
  }
  hand.x = p.x
  hand.y = p.y
  hand.has = true
  hand.fresh = true
  hand.lastMove = performance.now()
}
canvas.addEventListener("pointermove", onMove)
canvas.addEventListener("pointerdown", onMove)
canvas.addEventListener("pointerleave", () => {
  hand.has = false
})

let resetFor = 0
document.getElementById("back").addEventListener("click", () => {
  resetFor = 1.6
})
document.querySelectorAll("[data-set]").forEach((b) => b.addEventListener("click", () => useSet(Number(b.dataset.set))))
keyboardPointer(canvas)
canvas.addEventListener("keydown", (e) => {
  if (e.key === "r" || e.key === "R") resetFor = 1.6
  if (e.key === "1") useSet(0)
  if (e.key === "2") useSet(1)
})

function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  composer.setSize(w, h)
  mShow.uniforms.uRes.value.set(w, h)
}
new ResizeObserver(resize).observe(canvas)
resize()

run(mInitState, state.read)
run(mInitPos, ppos.read)

const meter = document.getElementById("meter")
let last = performance.now(),
  time = 0,
  ghostT = 0

function step(dt) {
  time += dt
  // Hand motion as a stroke on the floor. With nobody there, a slow visitor passes now and then.
  let ax = hand.px,
    ay = hand.py,
    bx = hand.x,
    by = hand.y,
    active = hand.has && hand.fresh
  const idle = (performance.now() - hand.lastMove) / 1000
  if (!calm && !active && idle > 5) {
    ghostT += dt
    const g = ghostT * 0.22
    const gx = 0.5 + 0.34 * Math.sin(g * 1.7) * Math.cos(g * 0.6),
      gy = 0.34 + 0.26 * Math.sin(g * 1.1 + 1.0)
    if (hand.ghost) {
      ax = hand.gx
      ay = hand.gy
      bx = gx
      by = gy
      active = true
    }
    hand.gx = gx
    hand.gy = gy
    hand.ghost = true
  } else hand.ghost = false
  let vx = 0,
    vy = 0
  if (active) {
    vx = (bx - ax) / dt
    vy = (by - ay) / dt
  }
  const sp = Math.hypot(vx, vy)
  const cap = Math.min(1, 5 / (sp + 1e-6))
  vx *= cap
  vy *= cap
  const speed = Math.min(sp, 5)
  speedShown += (speed - speedShown) * Math.min(1, dt * 8)
  const rad = 0.03 + Math.min(0.03, speed * 0.008)

  mSplat.uniforms.uVel.value = vel.read.texture
  mSplat.uniforms.uA.value.set(ax, ay)
  mSplat.uniforms.uB.value.set(bx, by)
  mSplat.uniforms.uForce.value.set(vx * 0.55, vy * 0.55)
  mSplat.uniforms.uRad.value = active ? rad : 1e-4
  mSplat.uniforms.uTime.value = time
  mSplat.uniforms.uDt.value = dt
  run(mSplat, vel.write)
  vel.swap()

  mCurl.uniforms.uVel.value = vel.read.texture
  run(mCurl, tmp)
  mVort.uniforms.uVel.value = vel.read.texture
  mVort.uniforms.uCurl.value = tmp.texture
  mVort.uniforms.uDt.value = dt
  run(mVort, vel.write)
  vel.swap()

  mDiv.uniforms.uVel.value = vel.read.texture
  run(mDiv, tmp)
  mPressure.uniforms.uDiv.value = tmp.texture
  for (let i = 0; i < 18; i++) {
    mPressure.uniforms.uP.value = prs.read.texture
    run(mPressure, prs.write)
    prs.swap()
  }
  mProject.uniforms.uP.value = prs.read.texture
  mProject.uniforms.uVel.value = vel.read.texture
  run(mProject, vel.write)
  vel.swap()

  mAdvectVel.uniforms.uVel.value = vel.read.texture
  mAdvectVel.uniforms.uDt.value = dt
  mAdvectVel.uniforms.uKeep.value = Math.exp(-0.55 * dt)
  run(mAdvectVel, vel.write)
  vel.swap()

  const turn = active ? Math.min(1, Math.max(0, (speed - 0.8) / 1.6)) : 0
  if (turn > 0.3 && !hand.ghost) turnedOnce = true
  mState.uniforms.uVel.value = vel.read.texture
  mState.uniforms.uState.value = state.read.texture
  mState.uniforms.uA.value.set(ax, ay)
  mState.uniforms.uB.value.set(bx, by)
  mState.uniforms.uDt.value = dt
  mState.uniforms.uRad.value = rad * 1.25
  mState.uniforms.uTurn.value = turn * dt * 9
  mState.uniforms.uReset.value = resetFor > 0 ? 1 : 0
  resetFor = Math.max(0, resetFor - dt)
  run(mState, state.write)
  state.swap()

  mPos.uniforms.uPos.value = ppos.read.texture
  mPos.uniforms.uVel.value = vel.read.texture
  mPos.uniforms.uDt.value = dt
  mPos.uniforms.uTime.value = time % 97
  run(mPos, ppos.write)
  ppos.swap()

  mFade.uniforms.uTrail.value = trail.read.texture
  mFade.uniforms.uVel.value = vel.read.texture
  mFade.uniforms.uDt.value = dt
  mFade.uniforms.uKeep.value = Math.exp(-2.6 * dt)
  run(mFade, trail.write)
  mPoints.uniforms.uPos.value = ppos.read.texture
  mPoints.uniforms.uVel.value = vel.read.texture
  renderer.setRenderTarget(trail.write)
  renderer.render(pointScene, cam)
  trail.swap()

  hand.px = hand.x
  hand.py = hand.y
  hand.fresh = false
}

let held = false

function draw(dt) {
  step(dt)
  const u = mShow.uniforms
  u.uState.value = state.read.texture
  u.uTrail.value = trail.read.texture
  u.uVel.value = vel.read.texture
  u.uTime.value = time
  u.uFade.value += (fadeTarget - u.uFade.value) * Math.min(1, dt * 5)
  renderer.setRenderTarget(null)
  composer.render()
  meter.style.transform = `scaleX(${Math.min(1, speedShown / 2.4)})`
  meter.classList.toggle("is-fast", speedShown > 0.8)
}

function frame(now) {
  if (held) return
  const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000))
  last = now
  draw(dt)
  next(frame)
}

// For recording : stop the live loop, then advance one fixed step at a time with the pointer at a screen position.
window.__lean = {
  toFloor,
  step,
  state: () => ({ speed: speedShown, set: setIndex }),
  pause() {
    held = true
  },
  tick(x, y, has = true) {
    if (has) onMove({ clientX: x, clientY: y })
    else hand.has = false
    hand.lastMove = performance.now()
    mShow.uniforms.uFade.value = fadeTarget
    draw(1 / 60)
  },
}
useSet(0).then(() =>
  next((t) => {
    last = t
    frame(t)
  }),
)
