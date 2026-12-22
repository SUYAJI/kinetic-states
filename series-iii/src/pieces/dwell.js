import * as THREE from "three"
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js"
import { RenderPass } from "three/addons/postprocessing/RenderPass.js"
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js"
import { OutputPass } from "three/addons/postprocessing/OutputPass.js"
import { m } from "../shared/assets.js"
import { calm, next } from "../shared/run.js"
import { keyboardPointer } from "../shared/keys.js"

// Dwell : a floor that grows where you rest. Growth spreads outward from the point you stay on,
// further the longer you stay. Move on and it stops there and sets.

const N = 384 // growth grid
const HORIZON = 1.0 // the floor fills the screen
const DEPTH_C = 0.6
const STEPS_PER_SECOND = 1440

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

// r : feed, g : growth, b : how far the growth has set, a : whether this part of the floor is awake
// The simulation needs full float precision : at half precision the small per-step changes are lost.
const fullFloat = !!renderer.getContext().getExtension("EXT_color_buffer_float")
const field = pair(N, N, fullFloat ? THREE.FloatType : THREE.HalfFloatType, THREE.NearestFilter)
const view = target(N, N, THREE.HalfFloatType, THREE.LinearFilter) // a filtered copy for drawing
const mCopy = mat(`uniform sampler2D uS; void main() { o = texture(uS, vUv); }`, { uS: { value: null } })
const probe = target(96, 96, THREE.UnsignedByteType, THREE.LinearFilter)

const mInit = mat(`void main() { o = vec4(1.0, 0.0, 0.0, 0.0); }`, {})

// Reaction and diffusion (Gray-Scott). It only runs where the floor is awake, which is the area
// around a resting hand, so growth is tied to staying put.
const mGrow = mat(
  `
uniform sampler2D uS; uniform vec2 uTexel, uP; uniform float uF, uK, uReach, uOn, uSeed, uDt, uClear, uBloom, uBloomR; uniform vec3 uPulse[3]; uniform vec2 uHand;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
void main() {
  vec4 c = texture(uS, vUv);
  vec2 t = uTexel;
  vec2 lap = -c.rg
    + 0.2 * (texture(uS, vUv + vec2(t.x, 0.0)).rg + texture(uS, vUv - vec2(t.x, 0.0)).rg + texture(uS, vUv + vec2(0.0, t.y)).rg + texture(uS, vUv - vec2(0.0, t.y)).rg)
    + 0.05 * (texture(uS, vUv + t).rg + texture(uS, vUv - t).rg + texture(uS, vUv + vec2(t.x, -t.y)).rg + texture(uS, vUv + vec2(-t.x, t.y)).rg);
  float U = c.r, V = c.g, set = c.b, awake = c.a;
  float d = distance(vUv, uP);
  float n1 = vnoise(vUv * 7.0), n2 = vnoise(vUv * 3.0 + 17.0);
  // The awake area follows the hand and lingers a moment after it leaves.
  float inside = uOn * smoothstep(uReach, uReach * 0.7, d);
  float s = uSeed * exp(-d * d / (0.02 * 0.02));
  // A pulse is a ring that crosses the floor and wakes whatever it passes for a moment.
  for (int i = 0; i < 3; i++) {
    vec3 p = uPulse[i];
    if (p.z >= 0.0) {
      float dp = distance(vUv, p.xy);
      inside = max(inside, smoothstep(0.05, 0.0, abs(dp - p.z * 0.42)) * max(0.0, 1.0 - p.z / 1.7));
      s = max(s, step(p.z, 0.12) * exp(-dp * dp / (0.016 * 0.016)));
    }
  }
  s *= smoothstep(0.38, 0.62, vnoise(vUv * 110.0));
  awake = max(awake - uDt * 0.9, inside);
  vec2 e = smoothstep(0.0, 0.05, vUv) * smoothstep(0.0, 0.05, 1.0 - vUv);
  float g = smoothstep(0.0, 0.35, awake) * e.x * e.y * mix(0.5, 1.0, n2);
  // A first touch of growth where the hand comes to rest.
  V = max(V, 0.9 * s);
  U = min(U, 1.0 - 0.5 * s);
  float k = uK + (n1 - 0.5) * 0.0022;
  float uvv = U * V * V;
  U += g * (0.44 * lap.r - uvv + uF * (1.0 - U));
  V += g * (0.22 * lap.g + uvv - (uF + k) * V);
  float has = step(0.16, V);
  if (set < 1.0) set = min(1.0, set + uDt * 0.3 * has);
  // Staying a long time takes growth near the hand past set, into bloom (1 to 2).
  if (set > 0.6) set = min(2.0, set + uDt * 0.4 * uBloom * has * smoothstep(uBloomR, uBloomR * 0.4, distance(vUv, uHand)));
  if (uClear > 0.5) { V *= 0.9; U = mix(U, 1.0, 0.1); set *= 0.9; awake = 0.0; }
  o = vec4(clamp(U, 0.0, 1.0), clamp(V, 0.0, 1.0), set, awake);
}`,
  {
    uS: { value: null },
    uTexel: { value: new THREE.Vector2(1 / N, 1 / N) },
    uP: { value: new THREE.Vector2() },
    uF: { value: 0.0545 },
    uK: { value: 0.062 },
    uReach: { value: 0.05 },
    uOn: { value: 0 },
    uSeed: { value: 0 },
    uDt: { value: 0.001 },
    uClear: { value: 0 },
    uBloom: { value: 0 },
    uBloomR: { value: 0.04 },
    uHand: { value: new THREE.Vector2() },
    uPulse: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
  },
)

const mProbe = mat(`uniform sampler2D uS; void main() { o = vec4(step(0.2, texture(uS, vUv).g), 0.0, 0.0, 1.0); }`, { uS: { value: null } })

// The room : the same floor in perspective as Lean, with a dim reflection above the horizon.
// The floor is lit : a lamp travels with the hand and warms while it rests.
const mShow = mat(
  `
uniform sampler2D uS, uAd, uAn, uAr, uBd, uBn, uBr;
uniform vec2 uRes, uHand, uTexel; uniform vec3 uGlowCol, uBloomCol; uniform vec3 uPulse[3]; uniform float uHeat;
uniform float uTime, uHorizon, uC, uFade, uLamp, uWarm, uMetal, uPresent, uGainB;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
vec2 floorUV(vec2 ndc, out float depth) {
  float s = clamp((ndc.y + 1.0) / (uHorizon + 1.0), 0.0, 1.0);
  float d = 1.0 / (1.0 - uC * s), dmax = 1.0 / (1.0 - uC);
  depth = (d - 1.0) / (dmax - 1.0);
  return vec2(0.5 + ndc.x * 0.5 * d / dmax, depth);
}
float grow(vec2 uv) {
  vec2 h = uTexel * 0.5;
  return 0.25 * (texture(uS, uv + h).g + texture(uS, uv - h).g + texture(uS, uv + vec2(h.x, -h.y)).g + texture(uS, uv + vec2(-h.x, h.y)).g);
}
vec3 surface(vec2 uv, float depth) {
  vec4 st = texture(uS, uv);
  vec2 ua = uv * 2.6, ub = uv * 3.4 + 0.31;
  vec3 bd = min(texture(uBd, ub).rgb * uGainB, 1.0);
  float detail = dot(bd, vec3(0.3333));
  float v = grow(uv);
  vec2 e = uTexel * 1.5;
  vec2 gr = vec2(grow(uv + vec2(e.x, 0.0)) - grow(uv - vec2(e.x, 0.0)), grow(uv + vec2(0.0, e.y)) - grow(uv - vec2(0.0, e.y)));
  float bloom = clamp(st.b - 1.0, 0.0, 1.0);
  float m = smoothstep(0.14 - 0.04 * bloom, 0.25 - 0.04 * bloom, v + (detail / uGainB - 0.33) * 0.4 + (vn(uv * 300.0) - 0.5) * 0.09);
  float damp = smoothstep(0.015, 0.16, v) * (1.0 - m);
  float fresh = m * (1.0 - min(st.b, 1.0));
  bd = mix(bd, uBloomCol * (0.55 + 1.1 * detail / uGainB), bloom * 0.6);
  vec3 ad = texture(uAd, ua).rgb;
  vec3 alb = mix(ad * (1.0 - 0.45 * damp), bd, m);
  float rough = mix(texture(uAr, ua).g * (1.0 - 0.5 * damp), texture(uBr, ub).g, m);
  float metal = uMetal * (1.0 - m);
  vec3 na = texture(uAn, ua).rgb * 2.0 - 1.0, nb = texture(uBn, ub).rgb * 2.0 - 1.0;
  vec3 n = normalize(vec3(mix(na.xy, nb.xy * 1.6, m) - gr * (1.5 + 2.0 * bloom), 1.0));
  vec3 P = vec3(uv, 0.0);
  vec3 V = normalize(vec3(0.5, -0.55, 0.6) - P);
  vec3 f0 = mix(vec3(0.04), alb, metal);
  float shin = mix(90.0, 5.0, rough);
  vec3 col = alb * 0.06;
  // A cool light from the far side of the room.
  vec3 L1 = normalize(vec3(-0.25, 0.75, 0.5));
  vec3 c1 = vec3(0.62, 0.7, 0.86) * 0.85;
  col += c1 * (alb * (1.0 - metal * 0.75) * max(dot(n, L1), 0.0) + f0 * pow(max(dot(n, normalize(L1 + V)), 0.0), shin) * (1.0 - rough) * 2.2);
  // The lamp that travels with the hand.
  vec3 lp = vec3(uHand, 0.075);
  vec3 dl = lp - P; float dist = length(dl); vec3 L2 = dl / dist;
  float lr = 0.11 + 0.07 * uHeat;
  float att = uPresent / pow(1.0 + (dist * dist) / (lr * lr), 1.35);
  vec3 c2 = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.84, 0.62), uWarm) * (0.55 + 2.0 * uLamp + 1.0 * uHeat);
  col += c2 * att * (alb * (1.0 - metal * 0.75) * max(dot(n, L2), 0.0) + f0 * pow(max(dot(n, normalize(L2 + V)), 0.0), shin) * (1.0 - rough) * 1.6);
  // New growth is lit from within until it sets.
  col += uGlowCol * fresh * (0.1 + 0.9 * length(gr) * 4.0) * (0.5 + 1.2 * uHeat);
  col += uBloomCol * bloom * m * (0.1 + 0.25 * detail / uGainB);
  // Pulses cross the floor as a ring of light.
  for (int i = 0; i < 3; i++) {
    vec3 p = uPulse[i];
    if (p.z >= 0.0) {
      float life = max(0.0, 1.0 - p.z / 1.7);
      float band = smoothstep(0.03, 0.0, abs(distance(uv, p.xy) - p.z * 0.42)) * life * life;
      col += band * (alb * 1.6 + 0.02) * mix(vec3(0.8, 0.87, 1.0), uGlowCol, 0.45 + 0.4 * m) * 1.5;
    }
  }
  vec2 ed = smoothstep(0.0, 0.06, uv) * smoothstep(0.0, 0.06, 1.0 - uv);
  col *= ed.x * ed.y;
  col *= mix(1.0, 0.5, depth * depth);
  return col;
}
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float depth; vec3 col;
  vec2 uv = floorUV(ndc, depth);
  col = surface(uv, depth);
  float vg = smoothstep(1.35, 0.35, length(ndc * vec2(0.82, 0.9)));
  col *= mix(0.25, 1.0, vg);
  col += (hash(vUv * uRes + uTime) - 0.5) * 0.012;
  o = vec4(col * uFade, 1.0);
}`,
  {
    uS: { value: null },
    uAd: { value: null },
    uAn: { value: null },
    uAr: { value: null },
    uBd: { value: null },
    uBn: { value: null },
    uBr: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uHand: { value: new THREE.Vector2(0.5, 0.3) },
    uTexel: { value: new THREE.Vector2(1 / N, 1 / N) },
    uGlowCol: { value: new THREE.Color(1, 1, 1) },
    uTime: { value: 0 },
    uHorizon: { value: HORIZON },
    uC: { value: DEPTH_C },
    uFade: { value: 0 },
    uLamp: { value: 0 },
    uWarm: { value: 0 },
    uMetal: { value: 0 },
    uPresent: { value: 0 },
    uGainB: { value: 1 },
    uHeat: { value: 0 },
    uBloomCol: { value: new THREE.Color(1, 1, 1) },
    uPulse: { value: mGrow.uniforms.uPulse.value },
  },
)

const showScene = new THREE.Scene()
const showQuad = new THREE.Mesh(tri, mShow)
showQuad.frustumCulled = false
showScene.add(showQuad)
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType }))
composer.addPass(new RenderPass(showScene, cam))
composer.addPass(new UnrealBloomPass(new THREE.Vector2(2, 2), 0.34, 0.65, 0.8))
composer.addPass(new OutputPass())

// Materials : colour, normal and roughness maps for the bare floor (a) and for what grows on it (b).
const SETS = [
  {
    name: "Moss over dark rock",
    a: "a1",
    b: "b1",
    F: 0.0545,
    K: 0.062,
    glow: [0.62, 0.95, 0.3],
    metal: 0,
    gain: 1,
    bloom: [0.98, 0.9, 0.5],
  },
  {
    name: "Rust over blue steel",
    a: "a2",
    b: "b2",
    F: 0.05,
    K: 0.0605,
    glow: [1.0, 0.42, 0.1],
    metal: 0.85,
    gain: 2.4,
    rate: 0.75,
    bloom: [1.0, 0.6, 0.18],
  },
]
const loader = new THREE.TextureLoader()
const loadTex = (url, srgb) =>
  new Promise((res) =>
    loader.load(url, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.anisotropy = 8
      res(t)
    }),
  )
let setIndex = 0
let clearFor = 0
let fadeTarget = 0
const cache = {}
async function useSet(i) {
  if (i !== setIndex) clearFor = 1.4
  setIndex = i
  fadeTarget = 0
  const s = SETS[i]
  cache[i] ??= await Promise.all(
    [s.a + "d", s.a + "n", s.a + "r", s.b + "d", s.b + "n", s.b + "r"].map((n) => loadTex(m(`dwell/${n}.jpg`), n.endsWith("d"))),
  )
  await new Promise((r) => setTimeout(r, 260))
  const u = mShow.uniforms,
    c = cache[i]
  u.uAd.value = c[0]
  u.uAn.value = c[1]
  u.uAr.value = c[2]
  u.uBd.value = c[3]
  u.uBn.value = c[4]
  u.uBr.value = c[5]
  u.uGlowCol.value.setRGB(...s.glow)
  u.uBloomCol.value.setRGB(...s.bloom)
  u.uMetal.value = s.metal
  u.uGainB.value = s.gain
  mGrow.uniforms.uF.value = s.F
  mGrow.uniforms.uK.value = s.K
  fadeTarget = 1
  document.querySelectorAll("[data-set]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.set) === i)))
}

// Screen position to a point on the floor.
function toFloor(clientX, clientY) {
  const r = canvas.getBoundingClientRect()
  const x = ((clientX - r.left) / r.width) * 2 - 1
  let y = -(((clientY - r.top) / r.height) * 2 - 1)
  const s = Math.min(1, Math.max(0, (y + 1) / (HORIZON + 1)))
  const d = 1 / (1 - DEPTH_C * s),
    dmax = 1 / (1 - DEPTH_C)
  return { x: 0.5 + x * 0.5 * (d / dmax), y: (d - 1) / (dmax - 1) }
}

const hand = { x: 0.5, y: 0.3, has: false, lastSeen: 0 }
const onMove = (e) => {
  const p = toFloor(e.clientX, e.clientY)
  hand.x = p.x
  hand.y = p.y
  hand.has = true
  hand.lastSeen = performance.now()
}
canvas.addEventListener("pointermove", onMove)
canvas.addEventListener("pointerdown", (e) => {
  onMove(e)
  pulse(hand.x, hand.y)
})
canvas.addEventListener("pointerleave", () => {
  hand.has = false
})
canvas.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "mouse") hand.has = false
})
canvas.addEventListener("pointercancel", () => {
  hand.has = false
})

document.getElementById("clear").addEventListener("click", () => {
  clearFor = 1.4
})
document.querySelectorAll("[data-set]").forEach((b) => b.addEventListener("click", () => useSet(Number(b.dataset.set))))
keyboardPointer(canvas, { press: true })
canvas.addEventListener("keydown", (e) => {
  if (e.key === "c" || e.key === "C") clearFor = 1.4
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
run(mInit, field.read)

const pulses = mGrow.uniforms.uPulse.value
let nextPulse = 0
function pulse(x, y) {
  pulses[nextPulse].set(x, y, 0)
  nextPulse = (nextPulse + 1) % 3
}

const meter = document.getElementById("meter")
const REST_SPEED = 0.12 // floor widths per second ; slower than this counts as resting
const REST_DELAY = 0.25
const REACH_START = 0.05,
  REACH_RATE = 0.07,
  REACH_MAX = 0.75

// Places a visitor rests when nobody is here.
const VISITS = [
  [0.42, 0.2, 5],
  [0.68, 0.46, 4],
  [0.24, 0.52, 4.5],
  [0.55, 0.1, 3.5],
]
const s = {
  time: 0,
  px: 0.5,
  py: 0.3,
  has: false,
  speed: 0,
  rest: 0,
  on: false,
  ax: 0.5,
  ay: 0.3,
  reach: REACH_START,
  lamp: 0,
  warm: 0,
  present: 0,
  dwelt: false,
  visit: 0,
  visitT: 0,
  lx: 0.5,
  ly: 0.3,
  heat: 0,
  beat: 0,
}

function step(dt, input = hand, idleSeconds = (performance.now() - hand.lastSeen) / 1000) {
  s.time += dt
  let present = input.has,
    x = input.x,
    y = input.y
  // With nobody there, a visitor rests in a few places and then leaves the floor alone.
  if (!calm && !present && idleSeconds > 5 && s.visit < VISITS.length) {
    const v = VISITS[s.visit]
    s.visitT += dt
    present = true
    x = v[0]
    y = v[1]
    if (s.visitT < 1.2) {
      const k = s.visitT / 1.2,
        q = k * k * (3 - 2 * k)
      x = s.lx + (v[0] - s.lx) * q
      y = s.ly + (v[1] - s.ly) * q
    }
    if (s.visitT > 1.2 + v[2]) {
      s.visit++
      s.visitT = 0
      s.lx = v[0]
      s.ly = v[1]
    }
  } else if (present) {
    s.visitT = 0
    s.lx = x
    s.ly = y
  }

  const sp = present && s.has ? Math.hypot(x - s.px, y - s.py) / dt : 0
  s.speed += (sp - s.speed) * Math.min(1, dt * 12)
  const resting = present && s.has && s.speed < REST_SPEED
  if (resting) {
    if (s.rest === 0) {
      s.ax = x
      s.ay = y
      s.reach = REACH_START
    }
    s.rest += dt
  } else s.rest = 0
  s.on = s.rest > REST_DELAY
  if (s.on) {
    // Drifting slowly carries the growth along with a narrower reach.
    if (Math.hypot(x - s.ax, y - s.ay) > 0.04) {
      s.ax = x
      s.ay = y
      s.reach = Math.max(REACH_START, s.reach * 0.6)
    }
    s.reach = Math.min(REACH_MAX, s.reach + REACH_RATE * dt)
    if (s.rest > 1.5 && input === hand && hand.has) s.dwelt = true
  }
  s.lamp += ((s.on ? 1 : 0) - s.lamp) * Math.min(1, dt * 2.2)
  s.warm += ((s.on ? Math.min(1, s.rest / 5) : 0) - s.warm) * Math.min(1, dt * 2)
  s.present += ((present ? 1 : 0) - s.present) * Math.min(1, dt * 4)
  if (present) {
    s.px = x
    s.py = y
  }
  s.has = present

  // The longer the rest, the harder everything runs : faster growth, a hotter lamp, pulses of its own, then bloom.
  s.heat += ((s.on ? Math.min(1, Math.max(0, (s.rest - 1) / 8)) : 0) - s.heat) * Math.min(1, dt * (s.on ? 6 : 1.5))
  if (s.on && s.rest > 3) {
    s.beat -= dt
    if (s.beat <= 0) {
      pulse(x, y)
      s.beat = 2.6 - 1.5 * s.heat
    }
  } else s.beat = 0
  for (const p of pulses)
    if (p.z >= 0) {
      p.z += dt
      if (p.z > 1.7) p.z = -1
    }
  const steps = Math.max(4, Math.min(64, Math.round(STEPS_PER_SECOND * dt * (SETS[setIndex].rate || 1) * (1 + 1.0 * s.heat))))
  const g = mGrow.uniforms
  g.uP.value.set(s.ax, s.ay)
  g.uReach.value = s.reach
  g.uOn.value = s.on ? 1 : 0
  g.uSeed.value = s.on && s.rest - REST_DELAY < 0.2 ? 1 : 0
  g.uHand.value.set(s.px, s.py)
  g.uBloom.value = s.on ? Math.min(1, Math.max(0, (s.rest - 4) / 3)) : 0
  g.uBloomR.value = Math.min(0.3, 0.05 + Math.max(0, s.rest - 4) * 0.022)
  g.uDt.value = dt / steps
  g.uClear.value = 0
  for (let i = 0; i < steps; i++) {
    if (i === steps - 1 && clearFor > 0) g.uClear.value = 1
    g.uS.value = field.read.texture
    run(mGrow, field.write)
    field.swap()
  }
  clearFor = Math.max(0, clearFor - dt)
}

function draw(dt) {
  const u = mShow.uniforms
  mCopy.uniforms.uS.value = field.read.texture
  run(mCopy, view)
  u.uS.value = view.texture
  u.uHand.value.set(s.px, s.py)
  u.uHeat.value = s.heat
  u.uLamp.value = s.lamp
  u.uWarm.value = s.warm
  u.uPresent.value = s.present
  u.uTime.value = s.time
  u.uFade.value += (fadeTarget - u.uFade.value) * Math.min(1, dt * 5)
  renderer.setRenderTarget(null)
  composer.render()
  meter.style.transform = `scaleX(${Math.min(1, s.rest / 12)})`
  meter.classList.toggle("is-on", s.on)
}

let last = performance.now(),
  paused = false
function frame(now) {
  if (paused) return
  const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000))
  last = now
  step(dt)
  draw(dt)
  next(frame)
}

// For checking the piece at real speed on a slow machine : stop the loop and step it by hand.
window.__dwell = {
  toFloor,
  pulse,
  pause() {
    paused = true
  },
  sim(input, seconds) {
    const n = Math.round(seconds * 60)
    for (let i = 0; i < n; i++) step(1 / 60, typeof input === "function" ? input(i / 60) : input, 0)
  },
  idle(seconds) {
    const n = Math.round(seconds * 60)
    for (let i = 0; i < n; i++) step(1 / 60, { has: false, x: 0, y: 0 }, 99)
  },
  draw() {
    mShow.uniforms.uFade.value = fadeTarget
    draw(1 / 60)
  },
  covered() {
    mProbe.uniforms.uS.value = field.read.texture
    run(mProbe, probe)
    const b = new Uint8Array(96 * 96 * 4)
    renderer.readRenderTargetPixels(probe, 0, 0, 96, 96, b)
    let n = 0
    for (let i = 0; i < b.length; i += 4) n += b[i]
    return n / (96 * 96 * 255)
  },
  state: () => ({ heat: s.heat, rest: s.rest, on: s.on, reach: s.reach, set: setIndex, visit: s.visit }),
}
useSet(0).then(() =>
  next((t) => {
    last = t
    frame(t)
  }),
)
