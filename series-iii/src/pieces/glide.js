import * as THREE from "three"
import { HDRLoader } from "three/addons/loaders/HDRLoader.js"
import { m } from "../shared/assets.js"
import { calm, next } from "../shared/run.js"

// Glide : a sheet of marbled glass in horizontal slats. A scroll, swipe or drag throws it, and it keeps
// gliding and slows by itself. Each slat follows with its own delay, the ones nearest the pointer first,
// and tilts with its speed, so a throw travels through the sheet as a wave.
// It listens for the wheel only over itself and never moves the page.

const N = 40
const FLIP_AT = 4.5 // a throw this fast flips the slats over to the next sheet
const FRICTION = 0.85 // how quickly a throw dies away, per second
const canvas = document.getElementById("stage")
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setClearColor(0x040405, 1)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30)
const CAM_Z = 1 / Math.tan((15 * Math.PI) / 180)
camera.position.set(0, 0, CAM_Z)

const data = new Float32Array(N * 4) // tilt, offset, speed
const dataTex = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.FloatType)
dataTex.minFilter = dataTex.magFilter = THREE.NearestFilter

const material = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  side: THREE.DoubleSide,
  uniforms: {
    uData: { value: dataTex },
    uP0: { value: null },
    uP1: { value: null },
    uP2: { value: null },
    uEnv: { value: null },
    uAspect: { value: 1.6 },
    uFade: { value: 0 },
    uHasEnv: { value: 0 },
  },
  vertexShader: `
uniform mat4 projectionMatrix, modelViewMatrix;
uniform highp sampler2D uData; uniform float uAspect;
in vec2 aCorner; in float aRow;
out vec2 vUv; out float vLy; out float vFaces; out vec3 vN; out vec3 vW; out float vEdge; out float vSpeed;
const float N = ${N}.0;
void main() {
  vec4 d = texelFetch(uData, ivec2(int(aRow), 0), 0);
  float hs = 2.12 / N;
  float yc = ((aRow + 0.5) / N * 2.0 - 1.0) * 1.06;
  float ly = aCorner.y * hs * 0.5 * 0.955;
  float c = cos(d.x), s = sin(d.x);
  vec3 W = vec3(aCorner.x * uAspect * 1.12, yc + ly * c, ly * s);
  float k = max(uAspect, 1.0) * 1.12;
  vUv = vec2(0.5 + (W.x / k) * 0.5, 0.5 + (yc / k) * 0.5 + d.y);
  vLy = (ly / k) * 0.5; vFaces = d.w;
  vN = vec3(0.0, -s, c); vW = W; vEdge = abs(aCorner.y); vSpeed = d.z;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(W, 1.0);
}`,
  fragmentShader: `precision highp float;
uniform sampler2D uP0, uP1, uP2, uEnv; uniform float uFade, uHasEnv;
in vec2 vUv; in float vLy; in float vFaces; in vec3 vN; in vec3 vW; in float vEdge; in float vSpeed;
out vec4 o;
vec3 envAt(vec3 r) {
  vec2 uv = vec2(atan(r.z, r.x) * 0.15915494 + 0.5, asin(clamp(r.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  return mix(vec3(0.25 + 0.5 * max(r.y, 0.0)), min(texture(uEnv, uv).rgb, vec3(1.8)), uHasEnv);
}
void main() {
  // the picture smears along the direction of travel, more the faster it goes
  float b = clamp(vSpeed * 0.008, -0.04, 0.04);
  // each slat carries one sheet on its front and another on its back
  float idx = gl_FrontFacing ? floor(mod(vFaces + 0.5, 4.0)) : floor((vFaces + 0.5) / 4.0);
  vec2 uv = vec2(vUv.x, vUv.y + (gl_FrontFacing ? vLy : -vLy));
  vec3 tex = vec3(0.0);
  for (int i = -3; i <= 3; i++) {
    vec2 q = uv + vec2(0.0, float(i) / 3.0 * b);
    tex += idx < 0.5 ? texture(uP0, q).rgb : idx < 1.5 ? texture(uP1, q).rgb : texture(uP2, q).rgb;
  }
  tex /= 7.0;
  float l = dot(tex, vec3(0.2126, 0.7152, 0.0722));
  tex = clamp(mix(vec3(l), tex, 1.2), 0.0, 1.0);
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(vW - vec3(0.0, 0.0, ${CAM_Z.toFixed(4)}));
  vec3 env = envAt(reflect(V, n));
  float face = abs(n.z);
  float fres = pow(1.0 - face, 2.0);
  vec3 col = tex * (0.5 + 0.55 * face) + tex * env * (0.1 + 0.6 * fres) + env * fres * 0.1;
  float rim = smoothstep(0.86, 0.99, vEdge);
  col += rim * (0.07 + 0.5 * fres) * mix(vec3(1.0), tex, 0.5);
  col *= uFade;
  o = vec4(pow(col / (1.0 + col * 0.25), vec3(0.4545)), 1.0);
}`,
})
{
  const corner = [],
    row = [],
    index = []
  for (let i = 0; i < N; i++) {
    const b = i * 4
    corner.push(-1, -1, 1, -1, 1, 1, -1, 1)
    row.push(i, i, i, i)
    index.push(b, b + 1, b + 2, b, b + 2, b + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("aCorner", new THREE.Float32BufferAttribute(corner, 2))
  geo.setAttribute("aRow", new THREE.Float32BufferAttribute(row, 1))
  geo.setIndex(index)
  const mesh = new THREE.Mesh(geo, material)
  mesh.frustumCulled = false
  scene.add(mesh)
}

const S = {
  time: 0,
  pos: 0,
  vel: 0,
  drag: false,
  py: 0,
  lastY: 0,
  dragV: 0,
  idle: 9,
  fade: 0,
  ready: false,
  glass: 0,
  thrown: 0,
  autoDir: 1,
  autoT: 0,
}
const slat = Array.from({ length: N }, () => ({ o: 0, v: 0, a: 0, av: 0, k: 0, f: 0, b: 1, flipIn: 0, flipDir: 1 }))
let armed = true
// A flip travels through the sheet as a wave from where it was thrown.
function flipAll(dir, y) {
  for (let i = 0; i < N; i++) {
    const yc = ((i + 0.5) / N) * 2 - 1
    slat[i].flipIn = Math.abs(yc - y) * 0.32 + 0.02
    slat[i].flipDir = dir
  }
}
let aspect = 1.6

const toY = (e) => {
  const r = canvas.getBoundingClientRect()
  return -(((e.clientY - r.top) / r.height) * 2 - 1)
}
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault()
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1
    S.vel += -e.deltaY * unit * 0.0016
    S.vel = Math.max(-9, Math.min(9, S.vel))
    S.py = toY(e)
    S.idle = 0
    S.thrown++
  },
  { passive: false },
)
canvas.addEventListener("pointerdown", (e) => {
  S.drag = true
  S.lastY = toY(e)
  S.py = S.lastY
  S.dragV = 0
  S.vel = 0
  S.idle = 0
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener("pointermove", (e) => {
  const y = toY(e)
  S.py = y
  S.idle = 0
  if (!S.drag) return
  const d = (y - S.lastY) * 0.5
  S.pos += d
  S.moved = (S.moved || 0) + d
  S.lastY = y
})
const up = () => {
  if (S.drag) {
    S.drag = false
    S.vel = Math.max(-9, Math.min(9, S.dragV))
    if (Math.abs(S.vel) > 0.3) S.thrown++
  }
}
canvas.addEventListener("pointerup", up)
canvas.addEventListener("pointercancel", up)
canvas.addEventListener("keydown", (e) => {
  if (e.key.startsWith("Arrow") || e.key.startsWith("Page")) e.preventDefault()
  if (e.key === "f" || e.key === "F") {
    flipAll(1, 0)
    S.idle = 0
  }
  if (e.key === "ArrowDown" || e.key === "PageDown") {
    S.vel -= 1.6
    S.idle = 0
    S.thrown++
  }
  if (e.key === "ArrowUp" || e.key === "PageUp") {
    S.vel += 1.6
    S.idle = 0
    S.thrown++
  }
})
document.getElementById("next").addEventListener("click", () => {
  flipAll(1, 0)
  S.idle = 0
})

function step(dt, auto = true) {
  S.time += dt
  S.idle += dt
  if (S.drag) {
    // while held, the sheet is under the hand ; its speed is remembered for the release
    const v = (S.moved || 0) / dt
    S.dragV += (v - S.dragV) * Math.min(1, dt * 14)
    S.moved = 0
    S.vel = S.dragV
  } else {
    S.pos += S.vel * dt
    S.vel *= Math.exp(-dt * FRICTION)
    if (Math.abs(S.vel) < 0.002) S.vel = 0
  }
  if (Math.abs(S.vel) > FLIP_AT && armed) {
    armed = false
    flipAll(Math.sign(S.vel), S.py)
  }
  if (Math.abs(S.vel) < 2.5) armed = true
  // With nobody there, it is thrown now and then.
  if (auto && !calm && S.idle > 5) {
    S.autoT -= dt
    if (S.autoT <= 0) {
      S.autoN = (S.autoN || 0) + 1
      S.vel += S.autoDir * (S.autoN % 3 === 0 ? 5.6 : 1.6 + 1.4 * Math.abs(Math.sin(S.time)))
      S.autoDir *= -1
      S.autoT = 5.5
      S.py = Math.sin(S.time * 0.7) * 0.7
    }
  }
  for (let i = 0; i < N; i++) {
    const s = slat[i]
    const yc = ((i + 0.5) / N) * 2 - 1
    const dist = Math.abs(yc - S.py)
    const rate = 26 / (1 + 9 * dist) // slats near the pointer follow first
    const before = s.o
    s.o += (S.pos - s.o) * (1 - Math.exp(-dt * rate))
    const v = (s.o - before) / dt
    s.v += (v - s.v) * Math.min(1, dt * 20)
    const want = Math.max(-0.9, Math.min(0.9, s.v * 0.2))
    if (s.flipIn > 0) {
      s.flipIn -= dt
      if (s.flipIn <= 0) {
        const even = ((s.k % 2) + 2) % 2 === 0,
          next = ((even ? s.f : s.b) + 1) % 3
        if (even) s.b = next
        else s.f = next
        s.k += s.flipDir
      }
    }
    s.av += ((s.k * Math.PI + want - s.a) * 90 - s.av * 11) * dt
    s.a += s.av * dt
    data[i * 4] = s.a
    data[i * 4 + 1] = s.o
    data[i * 4 + 2] = s.v
    data[i * 4 + 3] = s.f + 4 * s.b
  }
  dataTex.needsUpdate = true
}

const meter = document.getElementById("meter")
function draw(dt) {
  S.fade += ((S.ready ? 1 : 0) - S.fade) * Math.min(1, dt * 3)
  material.uniforms.uFade.value = S.fade
  renderer.render(scene, camera)
  meter.style.transform = `scaleX(${Math.min(1, Math.abs(S.vel) / 6)})`
  meter.classList.toggle("is-on", Math.abs(S.vel) > FLIP_AT)
}
function layout() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  aspect = w / h
  camera.aspect = aspect
  camera.updateProjectionMatrix()
  material.uniforms.uAspect.value = aspect
}

let last = performance.now(),
  paused = false
function frame(t) {
  if (paused) return
  const dt = Math.min(0.033, Math.max(0.001, (t - last) / 1000))
  last = t
  step(dt)
  draw(dt)
  next(frame)
}

const loader = new THREE.TextureLoader()
const tex = (url) =>
  new Promise((res) =>
    loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping
      t.anisotropy = 8
      res(t)
    }),
  )
let paints = []
async function load() {
  const [p0, p1, p3, env] = await Promise.all([
    tex(m("sheets/p0.jpg")),
    tex(m("sheets/p1.jpg")),
    tex(m("sheets/p3.jpg")),
    new Promise((res) => new HDRLoader().load(m("env.hdr"), res, undefined, () => res(null))),
  ])
  paints = [p1, p0, p3]
  material.uniforms.uP0.value = p1
  material.uniforms.uP1.value = p0
  material.uniforms.uP2.value = p3
  if (env) {
    env.minFilter = env.magFilter = THREE.LinearFilter
    env.wrapS = THREE.RepeatWrapping
    material.uniforms.uEnv.value = env
    material.uniforms.uHasEnv.value = 1
  } else material.uniforms.uEnv.value = p0
  layout()
  new ResizeObserver(layout).observe(canvas)
  S.ready = true
}

window.__glide = {
  pause() {
    paused = true
  },
  sim(seconds) {
    const n = Math.round(seconds * 60)
    for (let i = 0; i < n; i++) step(1 / 60, false)
  },
  throw(v, y = 0) {
    S.vel += v
    S.py = y
    S.idle = 0
  },
  draw() {
    S.fade = 1
    draw(1 / 60)
  },
  state: () => ({
    faces: slat.map((s) => (((s.k % 2) + 2) % 2 === 0 ? s.f : s.b)).join(""),
    pos: +S.pos.toFixed(2),
    vel: +S.vel.toFixed(2),
    tilt: [+Math.min(...slat.map((s) => s.a)).toFixed(2), +Math.max(...slat.map((s) => s.a)).toFixed(2)],
  }),
  isReady: () => S.ready,
}
load().then(() =>
  next((t) => {
    last = t
    frame(t)
  }),
)
