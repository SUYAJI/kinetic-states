import * as THREE from "three"
import { Delaunay } from "d3-delaunay"
import * as YUKA from "yuka"
import { HDRLoader } from "three/addons/loaders/HDRLoader.js"
import { m } from "../shared/assets.js"
import { calm, next } from "../shared/run.js"
import { keyboardPointer } from "../shared/keys.js"

// Gather : a sheet of marbled glass, broken into shards that drift in the dark.
// The shards whose place in the sheet is near the pointer fly home and lock together, so a patch of whole
// glass follows you around. Stay still and the patch grows. Click and it breaks.
// d3-delaunay cuts the sheet into shards (Voronoi cells). Yuka runs the loose shards as a flock.
// Three temperaments : still shards hang near their place, magnetic ones school around you, shy ones keep away.

const N_TARGET = 300
const R_MIN = 0.2,
  R_MAX = 0.85 // reach of the gathering, in half screen heights
const STILL = 0,
  MAGNETIC = 1,
  SHY = 2

const canvas = document.getElementById("stage")
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setClearColor(0x040405, 1)
const scene = new THREE.Scene()
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10)

const material = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  uniforms: {
    uData: { value: null },
    uPaint: { value: null },
    uEnv: { value: null },
    uPointer: { value: new THREE.Vector2() },
    uReach: { value: R_MIN },
    uPresent: { value: 0 },
    uFade: { value: 0 },
    uHasEnv: { value: 0 },
  },
  vertexShader: `
uniform mat4 projectionMatrix, modelViewMatrix;
uniform highp sampler2D uData;
in vec2 aLocal; in vec2 aUv; in float aIdx; in float aEdge;
out vec2 vUv; out vec3 vN; out vec2 vWorld; out float vEdge; out float vG; out float vSeed;
void main() {
  vec4 a = texelFetch(uData, ivec2(int(aIdx), 0), 0); // x, y, spin, gathered
  vec4 b = texelFetch(uData, ivec2(int(aIdx), 1), 0); // tilt x, tilt y, depth, seed
  vec2 l = aLocal * mix(0.9, 0.975, a.w);
  float c = cos(a.z), s = sin(a.z);
  vec3 p = vec3(c * l.x - s * l.y, s * l.x + c * l.y, 0.0);
  float cx = cos(b.x), sx = sin(b.x), cy = cos(b.y), sy = sin(b.y);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  vN = vec3(cx * sy, -sx, cx * cy);
  vec3 w = vec3(a.xy + p.xy, b.z + p.z * 0.2);
  vUv = aUv; vWorld = w.xy; vEdge = aEdge; vG = a.w; vSeed = b.w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(w, 1.0);
}`,
  fragmentShader: `precision highp float;
uniform sampler2D uPaint, uEnv; uniform vec2 uPointer; uniform float uReach, uPresent, uFade, uHasEnv;
in vec2 vUv; in vec3 vN; in vec2 vWorld; in float vEdge; in float vG; in float vSeed;
out vec4 o;
vec3 envAt(vec3 r) {
  vec2 uv = vec2(atan(r.z, r.x) * 0.15915494 + 0.5, asin(clamp(r.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  return mix(vec3(0.25 + 0.5 * max(r.y, 0.0)), min(texture(uEnv, uv).rgb, vec3(6.0)), uHasEnv);
}
void main() {
  vec3 n = normalize(vN);
  vec3 tex = texture(uPaint, vUv).rgb;
  float l = dot(tex, vec3(0.2126, 0.7152, 0.0722));
  tex = clamp(mix(vec3(l), tex, 1.2), 0.0, 1.0);
  vec3 env = envAt(reflect(vec3(0.0, 0.0, -1.0), n));
  float fres = pow(1.0 - abs(n.z), 2.5);
  float d = distance(vWorld, uPointer);
  float lamp = uPresent / (1.0 + pow(d / (uReach * 0.95), 2.0) * 1.6);
  // loose : dim tinted glass that flashes as it turns. gathered : the sheet, lit by the lamp at the pointer.
  vec3 loose = tex * (0.1 + 0.16 * lamp) + tex * env * (0.1 + 0.5 * fres) + env * fres * 0.12;
  vec3 whole = tex * (0.16 + 1.25 * lamp) + tex * env * 0.07;
  vec3 col = mix(loose, whole, vG);
  // the cut edge of each shard catches the light
  float rim = smoothstep(0.9, 0.985, vEdge);
  col += rim * (0.05 + 0.3 * lamp * vG + 0.35 * fres) * mix(vec3(1.0), tex, 0.5);
  vec3 H = normalize(vec3(-0.35, 0.5, 0.8) + vec3(0.0, 0.0, 1.0));
  col += pow(max(dot(n, H), 0.0), 90.0) * vec3(1.0, 0.97, 0.9) * (0.5 + 0.7 * (1.0 - vG));
  col *= uFade;
  o = vec4(pow(col / (1.0 + col * 0.25), vec3(0.4545)), 1.0);
}`,
})
let mesh = null,
  dataTex = null,
  data = null
let shards = [] // { hx, hy, r, type, veh, g, gv, release, kx, ky, kvx, kvy, spin, spinV, tx, ty, seed }
let aspect = 1.6
const entities = new YUKA.EntityManager()

let rnd = 5
const rand = () => {
  rnd = (rnd * 16807) % 2147483647
  return rnd / 2147483647
}
const S = {
  time: 0,
  px: 0,
  py: 0,
  has: false,
  speed: 0,
  reach: R_MIN,
  present: 0,
  fade: 0,
  ready: false,
  idle: 0,
  glass: 0,
  moved: false,
  lpx: 0,
  lpy: 0,
}
const pointer = new YUKA.Vector3()

// The pointer's pull on the flock : magnetic shards come in and circle, shy ones keep their distance,
// and a fast approach scatters everything.
class Nearness extends YUKA.SteeringBehavior {
  constructor(type) {
    super()
    this.type = type
  }
  calculate(v, force) {
    force.set(0, 0, 0)
    const b = aspect + 0.25
    // soft bounds
    if (v.position.x > b) force.x -= (v.position.x - b) * 6
    if (v.position.x < -b) force.x -= (v.position.x + b) * 6
    if (v.position.z > 1.2) force.z -= (v.position.z - 1.2) * 6
    if (v.position.z < -1.2) force.z -= (v.position.z + 1.2) * 6
    if (S.present < 0.05) return force
    const dx = v.position.x - pointer.x,
      dz = v.position.z - pointer.z,
      d = Math.hypot(dx, dz) + 1e-4
    const nx = dx / d,
      nz = dz / d
    const scare = Math.min(1, Math.max(0, (S.speed - 1.6) / 2)) // a fast pointer scatters them
    if (scare > 0 && d < 0.8) {
      const k = scare * 2.6 * (1 - d / 0.8)
      force.x += nx * k
      force.z += nz * k
    }
    if (this.type === MAGNETIC && scare < 0.5) {
      if (d < 1.3) {
        const want = S.reach * 0.85,
          pull = (d - want) * 0.9
        force.x -= nx * pull
        force.z -= nz * pull
        force.x += -nz * 0.35
        force.z += nx * 0.35
      }
    } else if (this.type === SHY) {
      const keep = 0.55 + S.reach * 0.2
      if (d < keep) {
        const k = 1.6 * (1 - d / keep)
        force.x += nx * k
        force.z += nz * k
      }
    }
    return force
  }
}

function build() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  aspect = w / h
  camera.left = -aspect
  camera.right = aspect
  camera.updateProjectionMatrix()
  rnd = 5
  // Points : scattered, with a few tight clusters so the shards come in mixed sizes.
  const pts = []
  const minD = 0.05 * Math.sqrt(aspect / 1.6)
  const ok = (x, y, m) => {
    for (let i = 0; i < pts.length; i += 2) if (Math.hypot(pts[i] - x, pts[i + 1] - y) < m) return false
    return true
  }
  const n = Math.round(N_TARGET * Math.min(1, Math.max(0.45, aspect / 1.6)))
  const clusters = Array.from({ length: 7 }, () => [(rand() * 2 - 1) * aspect * 0.85, (rand() * 2 - 1) * 0.8, 0.1 + 0.16 * rand()])
  let guard = 0
  while (pts.length / 2 < n && guard++ < 40000) {
    let x,
      y,
      m = minD * 2.2
    if (rand() < 0.45) {
      const c = clusters[Math.floor(rand() * clusters.length)],
        a = rand() * 6.283,
        r = c[2] * Math.sqrt(rand())
      x = c[0] + Math.cos(a) * r
      y = c[1] + Math.sin(a) * r
      m = minD * 0.8
    } else {
      x = (rand() * 2 - 1) * aspect
      y = rand() * 2 - 1
    }
    if (Math.abs(x) > aspect || Math.abs(y) > 1) continue
    if (guard > 15000) m = minD * 0.8
    if (ok(x, y, m)) pts.push(x, y)
  }
  const count = pts.length / 2
  const vor = new Delaunay(Float64Array.from(pts)).voronoi([-aspect, -1, aspect, 1])
  const aLocal = [],
    aUv = [],
    aIdx = [],
    aEdge = [],
    index = []
  for (const v of entities.entities.slice()) entities.remove(v)
  shards = []
  // the picture covers the sheet
  const k = Math.max(aspect, 1)
  const uv = (x, y) => [0.5 + (x / k) * 0.5, 0.5 + (y / k) * 0.5]
  for (let i = 0; i < count; i++) {
    const poly = vor.cellPolygon(i)
    if (!poly || poly.length < 4) continue
    let cx = 0,
      cy = 0,
      area = 0
    for (let j = 0; j < poly.length - 1; j++) {
      const [x0, y0] = poly[j],
        [x1, y1] = poly[j + 1],
        cr = x0 * y1 - x1 * y0
      area += cr
      cx += (x0 + x1) * cr
      cy += (y0 + y1) * cr
    }
    if (Math.abs(area) < 1e-7) continue
    cx /= 3 * area
    cy /= 3 * area
    const id = shards.length,
      base = aLocal.length / 2
    let rad = 0
    const [cu, cv] = uv(cx, cy)
    aLocal.push(0, 0)
    aUv.push(cu, cv)
    aIdx.push(id)
    aEdge.push(0)
    for (let j = 0; j < poly.length - 1; j++) {
      const [x, y] = poly[j],
        [u, v] = uv(x, y)
      aLocal.push(x - cx, y - cy)
      aUv.push(u, v)
      aIdx.push(id)
      aEdge.push(1)
      rad = Math.max(rad, Math.hypot(x - cx, y - cy))
    }
    const m = poly.length - 1
    for (let j = 0; j < m; j++) index.push(base, base + 1 + j, base + 1 + ((j + 1) % m))
    const t = rand(),
      type = t < 0.2 ? STILL : t < 0.75 ? MAGNETIC : SHY
    const sh = {
      hx: cx,
      hy: cy,
      r: rad,
      type,
      veh: null,
      g: 0,
      gv: 0,
      release: 0,
      hold: 0,
      kx: 0,
      ky: 0,
      kvx: 0,
      kvy: 0,
      spin: rand() * 6.283,
      spinV: (rand() - 0.5) * 1.2,
      tx: rand() * 6.283,
      ty: rand() * 6.283,
      tvx: 0.4 + rand() * 0.9,
      tvy: 0.4 + rand() * 0.9,
      seed: rand(),
      ox: (rand() - 0.5) * 0.12,
      oy: (rand() - 0.5) * 0.12,
      depth: rand(),
    }
    if (type !== STILL) {
      const v = new YUKA.Vehicle()
      v.position.set((rand() * 2 - 1) * aspect, 0, rand() * 2 - 1)
      v.velocity.set(rand() - 0.5, 0, rand() - 0.5).multiplyScalar(0.3)
      v.maxSpeed = type === SHY ? 0.75 : 0.6
      v.maxForce = 3
      v.mass = 1
      v.updateNeighborhood = true
      v.neighborhoodRadius = 0.32
      v.boundingRadius = rad
      const wander = new YUKA.WanderBehavior(0.5, 1.2, 3)
      wander.weight = 0.25
      const sep = new YUKA.SeparationBehavior()
      sep.weight = 0.035
      const ali = new YUKA.AlignmentBehavior()
      ali.weight = 0.5
      const coh = new YUKA.CohesionBehavior()
      coh.weight = 0.12
      const near = new Nearness(type)
      near.weight = 1
      v.steering.add(wander)
      v.steering.add(sep)
      v.steering.add(ali)
      v.steering.add(coh)
      v.steering.add(near)
      entities.add(v)
      sh.veh = v
    }
    shards.push(sh)
  }
  if (mesh) {
    scene.remove(mesh)
    mesh.geometry.dispose()
    dataTex.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("aLocal", new THREE.Float32BufferAttribute(aLocal, 2))
  geo.setAttribute("aUv", new THREE.Float32BufferAttribute(aUv, 2))
  geo.setAttribute("aIdx", new THREE.Float32BufferAttribute(aIdx, 1))
  geo.setAttribute("aEdge", new THREE.Float32BufferAttribute(aEdge, 1))
  geo.setIndex(index)
  data = new Float32Array(shards.length * 2 * 4)
  dataTex = new THREE.DataTexture(data, shards.length, 2, THREE.RGBAFormat, THREE.FloatType)
  dataTex.minFilter = dataTex.magFilter = THREE.NearestFilter
  material.uniforms.uData.value = dataTex
  mesh = new THREE.Mesh(geo, material)
  mesh.frustumCulled = false
  scene.add(mesh)
}

// ---------- input ----------
const hand = { x: 0, y: 0, has: false }
function toWorld(e) {
  const r = canvas.getBoundingClientRect()
  return [(((e.clientX - r.left) / r.width) * 2 - 1) * aspect, -(((e.clientY - r.top) / r.height) * 2 - 1)]
}
const move = (e) => {
  const [x, y] = toWorld(e)
  hand.x = x
  hand.y = y
  hand.has = true
  S.idle = 0
  S.moved = true
}
canvas.addEventListener("pointermove", move)
canvas.addEventListener("pointerdown", (e) => {
  move(e)
  shatter(hand.x, hand.y)
})
canvas.addEventListener("pointerleave", () => {
  hand.has = false
})
canvas.addEventListener("pointerup", (e) => {
  if (e.pointerType !== "mouse") hand.has = false
})
const nextGlass = () => {
  S.glass = (S.glass + 1) % paints.length
  material.uniforms.uPaint.value = paints[S.glass]
}
document.getElementById("next").addEventListener("click", nextGlass)
keyboardPointer(canvas, { press: true })
canvas.addEventListener("keydown", (e) => {
  if (e.key === "n" || e.key === "N") nextGlass()
})

// A click breaks the gathered patch : its shards are thrown outward and stay loose for a moment.
function shatter(x, y) {
  for (const s of shards) {
    const dx = s.hx - x,
      dy = s.hy - y,
      d = Math.hypot(dx, dy) + 1e-4
    if (d > S.reach * 1.5 || s.g < 0.15) continue
    const k = (1.6 + 1.8 * rand()) * (1 - d / (S.reach * 1.6)) + 0.4
    s.kvx += (dx / d) * k
    s.kvy += (dy / d) * k
    s.release = 0
    s.hold = 0.9 + 0.8 * rand()
    s.spinV += (rand() - 0.5) * 14
  }
  S.reach = R_MIN
}

// ---------- simulation ----------
function step(dt, input = hand, idle = null) {
  S.time += dt
  S.idle = idle === null ? S.idle + dt : idle
  let has = input.has,
    x = input.x,
    y = input.y
  // With nobody there, a visitor moves through slowly and pauses.
  if (!calm && !has && S.idle > 4) {
    const t = S.time * 0.16
    const hold = 0.5 + 0.5 * Math.sin(S.time * 0.45)
    has = true
    x = Math.sin(t * 1.3 + Math.sin(t * 0.7) * hold) * aspect * 0.62
    y = Math.sin(t * 1.9 + 1.0) * 0.55
  }
  const sp = has && S.has ? Math.hypot(x - S.px, y - S.py) / dt : 0
  S.speed += (sp - S.speed) * Math.min(1, dt * 8)
  if (has) {
    S.px = x
    S.py = y
  }
  S.has = has
  S.present += ((has ? 1 : 0) - S.present) * Math.min(1, dt * 4)
  // staying put widens the reach ; moving quickly narrows it
  const grow = has ? (S.speed < 0.35 ? 0.13 : S.speed < 1.2 ? -0.05 : -0.9) : -0.5
  S.reach = Math.max(R_MIN, Math.min(R_MAX, S.reach + grow * dt))
  pointer.set(S.px, 0, S.py)
  entities.update(dt)

  for (let i = 0; i < shards.length; i++) {
    const s = shards[i]
    // where it would be if left alone
    let lx, ly
    if (s.veh) {
      lx = s.veh.position.x
      ly = s.veh.position.z
    } else {
      lx = s.hx + s.ox + Math.sin(S.time * 0.3 + s.seed * 9) * 0.02
      ly = s.hy + s.oy + Math.cos(S.time * 0.27 + s.seed * 7) * 0.02
    }
    const d = Math.hypot(s.hx - S.px, s.hy - S.py)
    const reach = S.reach * (s.type === MAGNETIC ? 1.12 : s.type === SHY ? 0.62 : 0.95)
    s.hold = Math.max(0, s.hold - dt)
    const inside = S.present > 0.5 && d < reach && s.hold <= 0
    if (inside) s.release = 2.5 + s.seed * 4.0
    else s.release = Math.max(0, s.release - dt)
    const target = inside || s.release > 0 ? 1 : 0
    // a spring toward gathered or loose, slower to let go than to arrive
    const kS = target ? 46 : 14,
      kD = target ? 11 : 6.5
    s.gv += ((target - s.g) * kS - s.gv * kD) * dt
    s.g += s.gv * dt
    const g = Math.min(1, Math.max(0, s.g))
    s.kvx *= Math.exp(-dt * 2.2)
    s.kvy *= Math.exp(-dt * 2.2)
    s.kx += s.kvx * dt
    s.ky += s.kvy * dt
    s.kx *= Math.exp(-dt * (0.6 + 3 * g))
    s.ky *= Math.exp(-dt * (0.6 + 3 * g))
    s.spinV += ((s.seed - 0.5) * 1.2 - s.spinV) * Math.min(1, dt * 1.5)
    s.spin += s.spinV * dt * (1 - g)
    s.tx += s.tvx * dt
    s.ty += s.tvy * dt
    const e = g * g * (3 - 2 * g)
    const o = i * 4,
      o2 = (shards.length + i) * 4
    data[o] = lx + (s.hx - lx) * e + s.kx
    data[o + 1] = ly + (s.hy - ly) * e + s.ky
    // spin unwinds to the nearest whole turn as it comes home
    const turn = Math.round(s.spin / 6.2832) * 6.2832
    data[o + 2] = s.spin + (turn - s.spin) * e
    data[o + 3] = g
    const loose = 1 - e
    data[o2] = Math.sin(s.tx) * 1.05 * loose + (s.seed - 0.5) * 0.07
    data[o2 + 1] = Math.cos(s.ty) * 1.05 * loose + s.ox * 0.6
    data[o2 + 2] = e * 2 + s.depth
    data[o2 + 3] = s.seed
  }
  dataTex.needsUpdate = true
}

const meter = document.getElementById("meter")
function draw(dt) {
  const u = material.uniforms
  u.uPointer.value.set(S.px, S.py)
  u.uReach.value = S.reach
  u.uPresent.value = S.present
  S.fade += ((S.ready ? 1 : 0) - S.fade) * Math.min(1, dt * 3)
  u.uFade.value = S.fade
  renderer.render(scene, camera)
  meter.style.transform = `scaleX(${(S.reach - R_MIN) / (R_MAX - R_MIN)})`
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
  const [p0, p1, p2, p3, env] = await Promise.all([
    tex(m("sheets/p0.jpg")),
    tex(m("sheets/p1.jpg")),
    tex(m("sheets/p2.jpg")),
    tex(m("sheets/p3.jpg")),
    new Promise((res) => new HDRLoader().load(m("env.hdr"), res, undefined, () => res(null))),
  ])
  paints = [p1, p0, p2, p3]
  material.uniforms.uPaint.value = paints[0]
  if (env) {
    env.minFilter = env.magFilter = THREE.LinearFilter
    env.wrapS = THREE.RepeatWrapping
    material.uniforms.uEnv.value = env
    material.uniforms.uHasEnv.value = 1
  } else material.uniforms.uEnv.value = p0
  build()
  S.ready = true
  let rz = 0
  new ResizeObserver(() => {
    clearTimeout(rz)
    rz = setTimeout(() => {
      if (Math.abs(canvas.clientWidth / canvas.clientHeight - aspect) > 0.01 || canvas.width === 0) build()
      else renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    }, 120)
  }).observe(canvas)
}

window.__gather = {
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
  shatter,
  draw() {
    S.fade = 1
    draw(1 / 60)
  },
  state: () => ({
    shards: shards.length,
    gathered: shards.filter((s) => s.g > 0.8).length,
    reach: +S.reach.toFixed(2),
    speed: +S.speed.toFixed(2),
    aspect: +aspect.toFixed(2),
    types: [0, 1, 2].map((t) => shards.filter((s) => s.type === t).length),
  }),
  isReady: () => S.ready,
}
load().then(() =>
  next((t) => {
    last = t
    frame(t)
  }),
)
