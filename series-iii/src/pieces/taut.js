import * as THREE from "three"
import RAPIER from "@dimforge/rapier2d"
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js"
import { HDRLoader } from "three/addons/loaders/HDRLoader.js"
import { m } from "../shared/assets.js"
import { calm, next } from "../shared/run.js"

// Taut : a pachinko board. Pull the plunger back and let go to send three marbled orbs up the lane and
// over the top. They fall through the pegs, leaving a dab of paint at every hit, and then burst.
// Rapier (2D physics engine) handles the orbs, pegs and rails. The paint layer is hand-written.

const ASPECT = 16 / 9 // of the board and its paint
const DW = 1536,
  DH = 864 // paint layer
const H = 7 // board height in world units
const GRAVITY = -14
const STEP = 1 / 120
const ORB_R = 0.2,
  PEG_R = 0.075
const MAX_ORBS = 18,
  MAX_DROPS = 700
const QUALITY = Math.min(window.innerWidth, window.innerHeight) < 600 ? 0.6 : 1

const canvas = document.getElementById("stage")
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.setClearColor(0x030304, 1)
const drips = [] // hand-written : paint running down the board

// ---------- paint layer ----------
const target = () => {
  const t = new THREE.WebGLRenderTarget(DW, DH, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  })
  t.texture.generateMipmaps = false
  return t
}
const dye = target() // rgb : colour times cover, a : cover
const thick = target() // r : thickness, a : when this spot was last wet

// Marks are drawn as instanced quads straight into the paint layer, so nothing is recomputed between throws.
const MAX_MARKS = 700
const markGeo = new THREE.InstancedBufferGeometry()
markGeo.setAttribute(
  "position",
  new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
)
const aCenter = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 2), 2)
const aAxis = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 4), 4) // direction xy, half length, half width (in wall heights)
const aTex = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 4), 4) // paint, u, v, scale
const aParam = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 2), 2) // thickness, seed
for (const a of [aCenter, aAxis, aTex, aParam]) a.setUsage(THREE.DynamicDrawUsage)
markGeo.setAttribute("aCenter", aCenter)
markGeo.setAttribute("aAxis", aAxis)
markGeo.setAttribute("aTex", aTex)
markGeo.setAttribute("aParam", aParam)
const MARK_VERT = `
in vec3 position; in vec2 aCenter; in vec4 aAxis; in vec4 aTex; in vec2 aParam;
out vec2 vP; out vec4 vTex; out vec2 vParam; out float vLong;
void main() {
  vP = position.xy; vTex = aTex; vParam = aParam; vLong = aAxis.z / max(aAxis.w, 1e-5);
  vec2 d = aAxis.xy, n = vec2(-d.y, d.x);
  vec2 off = d * position.x * aAxis.z + n * position.y * aAxis.w;
  vec2 uv = aCenter + off / vec2(${ASPECT.toFixed(6)}, 1.0);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`
const MARK_SHAPE = `precision highp float;
in vec2 vP; in vec4 vTex; in vec2 vParam; in float vLong; out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
// A mark is a blob with an uneven edge. A fast droplet leaves a teardrop : heavy where it stopped, thin behind.
float shape(out float rim) {
  float taper = mix(1.0, mix(0.3, 1.0, smoothstep(-1.0, 0.55, vP.x)), smoothstep(1.2, 2.5, vLong));
  float d = length(vec2(vP.x, vP.y / taper));
  d += (vn(vP * 2.3 + vParam.y) - 0.5) * 0.42 + (vn(vP * 6.0 + vParam.y * 1.7) - 0.5) * 0.14;
  rim = smoothstep(0.45, 0.85, d);
  return smoothstep(0.92, 0.74, d);
}`
const markDye = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  vertexShader: MARK_VERT,
  depthTest: false,
  depthWrite: false,
  transparent: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  uniforms: { uP0: { value: null }, uP1: { value: null }, uP2: { value: null }, uP3: { value: null } },
  fragmentShader:
    MARK_SHAPE +
    `
uniform sampler2D uP0, uP1, uP2, uP3;
void main() {
  float rim; float c = shape(rim);
  if (c < 0.004) discard;
  vec2 uv = vTex.yz + vP * vTex.w * vec2(vLong > 1.2 ? 0.35 : 1.0, 1.0);
  float t = vTex.x;
  vec3 col = t < 0.5 ? texture(uP0, uv).rgb : t < 1.5 ? texture(uP1, uv).rgb : t < 2.5 ? texture(uP2, uv).rgb : texture(uP3, uv).rgb;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3(l), col, 1.25), 0.0, 1.0);
  o = vec4(col * c, c);
}`,
})
const markThick = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  vertexShader: MARK_VERT,
  depthTest: false,
  depthWrite: false,
  transparent: true,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.MaxEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
  uniforms: { uTime: { value: 0 } },
  fragmentShader:
    MARK_SHAPE +
    `
uniform float uTime;
void main() {
  float rim; float c = shape(rim);
  if (c < 0.02) discard;
  o = vec4(c * vParam.x * (0.75 + 0.5 * rim), 0.0, 0.0, uTime);
}`,
})
const markMesh = new THREE.Mesh(markGeo, markDye)
markMesh.frustumCulled = false
const markScene = new THREE.Scene()
markScene.add(markMesh)
const flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const marks = [] // queued this frame

function flushMarks(time) {
  const n = Math.min(marks.length, MAX_MARKS)
  if (!n) return
  for (let i = 0; i < n; i++) {
    const m = marks[i]
    aCenter.array.set([m.u, m.v], i * 2)
    aAxis.array.set([m.dx, m.dy, m.len, m.wid], i * 4)
    aTex.array.set([m.tile, m.tu, m.tv, m.ts], i * 4)
    aParam.array.set([m.th, m.seed], i * 2)
  }
  marks.splice(0, n)
  for (const a of [aCenter, aAxis, aTex, aParam]) a.needsUpdate = true
  markGeo.instanceCount = n
  renderer.autoClear = false
  markMesh.material = markDye
  renderer.setRenderTarget(dye)
  renderer.render(markScene, flatCam)
  markThick.uniforms.uTime.value = time
  markMesh.material = markThick
  renderer.setRenderTarget(thick)
  renderer.render(markScene, flatCam)
  renderer.setRenderTarget(null)
  renderer.autoClear = true
}
function cleanWall() {
  for (const t of [dye, thick]) {
    renderer.setRenderTarget(t)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
  }
  renderer.setRenderTarget(null)
  renderer.setClearColor(0x030304, 1)
  drips.length = 0
}

// ---------- the scene ----------
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(20, 1, 1, 100)
const CAMD = H / 2 / Math.tan((10 * Math.PI) / 180)
camera.position.set(0, 0, CAMD)
const sun = new THREE.DirectionalLight(0xfff2e0, 2.2)
sun.position.set(-3, 5, 8)
scene.add(sun)

const wallMat = new THREE.ShaderMaterial({
  uniforms: {
    uDye: { value: dye.texture },
    uThick: { value: thick.texture },
    uWd: { value: null },
    uWn: { value: null },
    uWr: { value: null },
    uTexel: { value: new THREE.Vector2(1 / DW, 1 / DH) },
    uFade: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
varying vec2 vUv;
uniform sampler2D uDye, uThick, uWd, uWn, uWr; uniform vec2 uTexel; uniform float uFade, uTime;
void main() {
  vec2 tuv = vUv.yx * vec2(1.4, 2.5);
  vec3 wd = texture(uWd, tuv).rgb * 0.6;
  vec3 wn = texture(uWn, tuv).rgb * 2.0 - 1.0; wn.xy = wn.yx;
  float wr = texture(uWr, tuv).g;
  vec4 d = texture(uDye, vUv);
  float cov = smoothstep(0.02, 0.5, d.a);
  vec3 pc = d.rgb / max(d.a, 1e-3);
  vec4 th = texture(uThick, vUv);
  vec2 e = uTexel * 1.5;
  float hx = texture(uThick, vUv + vec2(e.x, 0.0)).r - texture(uThick, vUv - vec2(e.x, 0.0)).r;
  float hy = texture(uThick, vUv + vec2(0.0, e.y)).r - texture(uThick, vUv - vec2(0.0, e.y)).r;
  float wet = th.a > 0.0 ? clamp(1.0 - (uTime - th.a) / 7.0, 0.0, 1.0) : 0.0;
  vec3 n = normalize(vec3(mix(wn.xy, wn.xy * 0.35, cov) - clamp(vec2(hx, hy), -1.5, 1.5) * mix(0.55, 0.9, wet), 1.0));
  vec3 alb = mix(wd, pc, cov);
  float rough = mix(wr, mix(0.45, 0.1, wet), cov);
  vec3 P = vec3((vUv - 0.5) * vec2(${ASPECT.toFixed(5)}, 1.0) * 2.0, 0.0);
  vec3 V = normalize(vec3(0.0, 0.0, 3.0) - P);
  vec3 L = normalize(vec3(-0.7, 1.1, 1.5) - P * 0.35);
  float nl = max(dot(n, L), 0.0);
  float sp = pow(max(dot(n, normalize(L + V)), 0.0), mix(8.0, 180.0, 1.0 - rough)) * (1.0 - rough);
  vec2 q = P.xy * vec2(0.8, 1.0);
  float spot = mix(0.4, 1.0, exp(-dot(q, q) * 0.3));
  vec3 col = (alb * (0.1 + 1.0 * nl) + vec3(1.0, 0.96, 0.9) * sp * mix(0.25, 0.8, cov)) * spot * uFade;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
})
const wall = new THREE.Mesh(new THREE.PlaneGeometry(ASPECT, 1), wallMat)
wall.position.z = -0.3
scene.add(wall)

const metal = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.32, color: 0xb48a4c, envMapIntensity: 0.95 })
const brass = new THREE.MeshStandardMaterial({ color: 0xb48a4c, metalness: 1, roughness: 0.3, envMapIntensity: 1.0 })
const head = new THREE.SphereGeometry(PEG_R * 1.12, 20, 14)
head.scale(1, 1, 0.62)
head.translate(0, 0, 0.2)
const pegGeo = mergeGeometries([
  new THREE.CylinderGeometry(PEG_R * 0.5, PEG_R * 0.5, 0.5, 12).rotateX(Math.PI / 2).translate(0, 0, -0.05),
  head,
])
const pegMesh = new THREE.InstancedMesh(pegGeo, brass, 500)
pegMesh.frustumCulled = false
// paint on a pin : small uneven spatters, never a smooth ball, so the brass stays visible
const MAX_SPATS = 1600
const capGeo = new THREE.SphereGeometry(1, 12, 8)
{
  const a = capGeo.attributes.position
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i),
      y = a.getY(i),
      z = a.getZ(i)
    const k = 1 + 0.42 * (Math.sin(x * 5.1 + y * 3.3) * Math.cos(y * 4.7 - z * 2.9))
    a.setXYZ(i, x * k, y * k, z * 0.4)
  }
  capGeo.computeVertexNormals()
}
const capMesh = new THREE.InstancedMesh(
  capGeo,
  new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0, envMapIntensity: 0.7 }),
  MAX_SPATS,
)
capMesh.count = 0
let spatNext = 0
capMesh.frustumCulled = false
const shCanvas = document.createElement("canvas")
shCanvas.width = shCanvas.height = 64
{
  const c = shCanvas.getContext("2d"),
    g = c.createRadialGradient(32, 32, 2, 32, 32, 32)
  g.addColorStop(0, "rgba(0,0,0,0.75)")
  g.addColorStop(0.5, "rgba(0,0,0,0.32)")
  g.addColorStop(1, "rgba(0,0,0,0)")
  c.fillStyle = g
  c.fillRect(0, 0, 64, 64)
}
const shadowMesh = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shCanvas), transparent: true, depthWrite: false }),
  500 + MAX_ORBS + 4,
)
shadowMesh.frustumCulled = false
shadowMesh.renderOrder = -1
scene.add(shadowMesh, pegMesh, capMesh)
const rails = new THREE.Group()
scene.add(rails)
const plunger = new THREE.Group()
const plHead = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.42), metal)
const plRod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3, 12), metal)
plRod.position.y = -1.56
plunger.add(plHead, plRod)
const coils = []
for (let i = 0; i < 9; i++) {
  const c = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.022, 8, 20).rotateX(Math.PI / 2), metal)
  coils.push(c)
  scene.add(c)
}
scene.add(plunger)

const orbGeo = new THREE.SphereGeometry(ORB_R, 40, 28)
const orbPool = []
const dropMesh = new THREE.InstancedMesh(
  new THREE.SphereGeometry(1, 10, 8),
  new THREE.MeshStandardMaterial({ roughness: 0.25, envMapIntensity: 0.6 }),
  MAX_DROPS,
)
dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
dropMesh.frustumCulled = false
dropMesh.count = 0
scene.add(dropMesh)

const mtx = new THREE.Matrix4(),
  quat = new THREE.Quaternion(),
  scl = new THREE.Vector3(),
  pv = new THREE.Vector3()

// ---------- board ----------
let world = null,
  events = null
let hw = 8,
  laneX = 7,
  laneIn = 6.6,
  plBase = -H / 2 + 0.95,
  boardH = 9,
  vMin = 14
const pegs = [] // { x, y, r, color, handle }
const pegByHandle = new Map(),
  orbByHandle = new Map()
const orbs = [],
  drops = []
let plBody = null,
  quietHandles = new Set()
const S = {
  time: 0,
  holding: false,
  pull: 0,
  pl: 0,
  sinceFire: 9,
  shots: 0,
  userShots: 0,
  idle: 0,
  auto: null,
  autoShots: 0,
  fade: 0,
  ready: false,
  nextTile: 0,
  acc: 0,
  downY: 0,
  bursts: 0,
  dabs: 0,
}
let rnd = 11
const rand = () => {
  rnd = (rnd * 16807) % 2147483647
  return rnd / 2147483647
}
const v2 = (x, y) => ({ x, y })

function buildBoard() {
  for (const o of orbs) releaseMesh(o)
  orbs.length = 0
  drops.length = 0
  pegs.length = 0
  pegByHandle.clear()
  orbByHandle.clear()
  quietHandles = new Set()
  world = new RAPIER.World(v2(0, GRAVITY))
  world.timestep = STEP
  events = new RAPIER.EventQueue(true)
  const top = H / 2 - 0.1,
    right = hw - 0.1
  laneX = right - 0.27
  laneIn = right - 0.54 - 0.04
  const fixed = (desc) => world.createCollider(desc.setRestitution(0.2).setFriction(0))
  fixed(RAPIER.ColliderDesc.cuboid(0.5, H).setTranslation(-hw - 0.5 + 0.1, 0))
  quietHandles.add(fixed(RAPIER.ColliderDesc.cuboid(0.5, H).setTranslation(right + 0.5, 0)).handle)
  fixed(RAPIER.ColliderDesc.cuboid(hw + 1, 0.5).setTranslation(0, top + 0.5))
  // the lane's inner wall, and the curve at the top that turns the orbs across the board
  const wallTop = top - 1.5
  quietHandles.add(fixed(RAPIER.ColliderDesc.cuboid(0.04, (wallTop + H / 2) / 2).setTranslation(laneIn, (wallTop - H / 2) / 2)).handle)
  const R = 1.25,
    arc = []
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 0.5
    arc.push(right - R + Math.cos(a) * R, top - R + Math.sin(a) * R)
  }
  quietHandles.add(fixed(RAPIER.ColliderDesc.polyline(new Float32Array(arc))).handle)
  vMin = Math.sqrt(2 * -GRAVITY * (top - plBase - 0.5)) * 1.03
  plBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(laneX, plBase))
  quietHandles.add(world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.06).setFriction(0.3), plBody).handle)

  // pegs : staggered rows, with a few left out and a few large ones
  const x0 = -hw + 0.55,
    x1 = laneIn - 0.5,
    yTop = top - 1.6,
    yBot = -H / 2 + 0.75
  const dx = 0.86,
    dy = 0.72
  const cols = Math.max(2, Math.floor((x1 - x0) / dx)),
    span = cols * dx,
    ox = x0 + (x1 - x0 - span) / 2
  let row = 0
  for (let y = yTop; y >= yBot; y -= dy, row++) {
    const odd = row % 2
    for (let c = 0; c <= cols - odd; c++) {
      const x = ox + c * dx + (odd ? dx / 2 : 0)
      const h = rand()
      if (h < 0.07) continue
      const big = h > 0.9 && row > 0
      const r = big ? 0.22 : PEG_R
      const col = world.createCollider(
        RAPIER.ColliderDesc.ball(r)
          .setTranslation(x, y)
          .setRestitution(big ? 0.9 : 0.55)
          .setFriction(0.05),
      )
      const p = { x, y, r, big, cap: 0, cx: 0, cy: 0, color: new THREE.Color(1, 1, 1), handle: col.handle }
      pegByHandle.set(col.handle, p)
      pegs.push(p)
    }
  }
  pegs.forEach((p, i) => {
    const k = p.r / PEG_R
    mtx.compose(pv.set(p.x, p.y, 0), quat, scl.set(k, k, p.big ? 1.5 : 1))
    pegMesh.setMatrixAt(i, mtx)
    mtx.compose(pv.set(p.x + p.r * 0.7, p.y - p.r * 0.95, -0.28), quat, scl.set(p.r * 4.2, p.r * 4.2, 1))
    shadowMesh.setMatrixAt(i, mtx)
  })
  pegMesh.count = pegs.length
  clearPins()
  pegMesh.instanceMatrix.needsUpdate = true
  // rails
  for (const c of rails.children.slice()) {
    rails.remove(c)
    c.geometry.dispose()
  }
  const lane = new THREE.Mesh(new THREE.BoxGeometry(0.08, wallTop + H / 2, 0.42), metal)
  lane.position.set(laneIn, (wallTop - H / 2) / 2, 0)
  const pts = []
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI * 0.5
    pts.push(new THREE.Vector3(right - R + Math.cos(a) * (R + 0.04), top - R + Math.sin(a) * (R + 0.04), 0))
  }
  const curve = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.045, 8), metal)
  rails.add(lane, curve)
  S.holding = false
  S.pull = 0
  S.pl = 0
  S.sinceFire = 9
}

const spatQ = new THREE.Quaternion(),
  zAxis = new THREE.Vector3(0, 0, 1)
function pinPaint(p, nx, ny, o, n) {
  const base = Math.atan2(ny, nx),
    zs = p.big ? 1.5 : 1,
    hr = p.r * 1.12
  for (let k = 0; k < n; k++) {
    const a = base + (rand() - 0.5) * (p.big ? 2.6 : 1.8),
      d = hr * (0.3 + 0.62 * rand())
    const z = 0.2 * zs + PEG_R * 1.12 * 0.62 * zs * Math.sqrt(Math.max(0, 1 - (d / hr) ** 2)) * (p.r / PEG_R > 1 ? 1 : 1)
    const sz = p.r * (0.14 + 0.2 * rand() * rand())
    spatQ.setFromAxisAngle(zAxis, rand() * 6.283)
    mtx.compose(
      pv.set(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, z + 0.004),
      spatQ,
      scl.set(sz * (0.8 + 0.9 * rand()), sz * (0.7 + 0.5 * rand()), sz),
    )
    const i = spatNext % MAX_SPATS
    capMesh.setMatrixAt(i, mtx)
    capMesh.setColorAt(i, sampleColor(o.tile, o.tu + (rand() - 0.5) * 0.12, o.tv + (rand() - 0.5) * 0.12))
    spatNext++
  }
  capMesh.count = Math.min(spatNext, MAX_SPATS)
  capMesh.instanceMatrix.needsUpdate = true
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true
}
function clearPins() {
  spatNext = 0
  capMesh.count = 0
}
function takeMesh(tile) {
  const m =
    orbPool.pop() ||
    new THREE.Mesh(orbGeo, new THREE.MeshPhysicalMaterial({ roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.6 }))
  m.material.map = paints[tile]
  m.material.needsUpdate = true
  m.rotation.set(rand() * 6, rand() * 6, rand() * 6)
  m.visible = true
  scene.add(m)
  return m
}
function releaseMesh(o) {
  if (o.body) world.removeRigidBody(o.body)
  o.mesh.visible = false
  scene.remove(o.mesh)
  orbPool.push(o.mesh)
}

function loadOrbs() {
  const have = laneOrbs().length
  for (let j = have; j < 3; j++) {
    const tile = (S.nextTile + j) % 4
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(laneX, plBase + 0.06 + ORB_R + 0.02 + j * (ORB_R * 2 + 0.02))
        .setCcdEnabled(true)
        .setLinearDamping(0.02)
        .setAngularDamping(0.3),
    )
    const col = world.createCollider(
      RAPIER.ColliderDesc.ball(ORB_R)
        .setDensity(1)
        .setRestitution(0.45)
        .setFriction(0.05)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    )
    const seed = rand() * 40
    const o = {
      body,
      col,
      mesh: takeMesh(tile),
      tile,
      seed,
      tu: seed * 0.37,
      tv: seed * 0.61,
      hits: 0,
      life: 70,
      launched: false,
      age: 0,
      grow: 0,
      prev: v2(0, 0),
      spin: (rand() - 0.5) * 6,
    }
    orbs.push(o)
    orbByHandle.set(col.handle, o)
  }
  S.nextTile = (S.nextTile + 3) % 4
}
function removeOrb(o) {
  orbByHandle.delete(o.col.handle)
  releaseMesh(o)
  orbs.splice(orbs.indexOf(o), 1)
}

// ---------- paint ----------
const wallUV = (x, y) => [x / (wall.scale.x * ASPECT) + 0.5, y / wall.scale.y + 0.5]
const inH = (w) => w / wall.scale.y
function dab(x, y, nx, ny, speed, o) {
  const [u, v] = wallUV(x, y)
  const r = inH(Math.min(0.26, 0.06 + speed * 0.011))
  o.tu += 0.021
  o.tv += 0.013
  marks.push({
    u,
    v,
    dx: -ny,
    dy: nx,
    len: r * (1.15 + Math.min(1, speed * 0.05)),
    wid: r,
    tile: o.tile,
    tu: o.tu,
    tv: o.tv,
    ts: 0.05,
    th: 0.35 + Math.min(0.6, speed * 0.04),
    seed: o.seed + o.hits,
  })
  if (speed > 7 && rand() < 0.5) addDrip(u, v, r, o, 0.5)
  S.dabs++
}
function addDrip(u, v, r, o, k) {
  drips.push({
    u: u + ((rand() - 0.5) * 1.2 * r) / ASPECT,
    v: v - r * (0.2 + 0.5 * rand()),
    sp: inH(0.16 + 0.34 * rand()),
    w: inH(0.02 + 0.03 * rand()) * (0.7 + 0.6 * k),
    life: (3 + 7 * rand()) * (0.6 + 0.6 * k),
    age: -0.3 - rand() * 1.2,
    tile: o.tile,
    tu: o.tu + (rand() - 0.5) * 0.1,
    tv: o.tv,
    seed: rand() * 30,
    wob: rand() * 6,
  })
}
function burst(o, floor) {
  const p = o.body.translation(),
    v = o.prev
  const speed = Math.hypot(v.x, v.y)
  const pw = Math.min(1, speed / 14)
  const [u, w] = wallUV(p.x, p.y)
  const f = floor ? 0.55 : 1
  const R = inH(0.34 + 0.3 * pw) * f
  marks.push({
    u,
    v: w,
    dx: 1,
    dy: 0,
    len: R,
    wid: R * (0.85 + 0.3 * rand()),
    tile: o.tile,
    tu: o.tu,
    tv: o.tv,
    ts: 0.17,
    th: 0.9 + 0.7 * pw,
    seed: o.seed,
  })
  for (let i = 0; i < 5; i++) {
    const a = rand() * 6.283,
      d = R * (0.5 + 0.5 * rand()),
      r2 = R * (0.3 + 0.3 * rand())
    marks.push({
      u: u + (Math.cos(a) * d) / ASPECT,
      v: w + Math.sin(a) * d,
      dx: 1,
      dy: 0,
      len: r2,
      wid: r2,
      tile: o.tile,
      tu: o.tu + Math.cos(a) * 0.08,
      tv: o.tv + Math.sin(a) * 0.08,
      ts: 0.1,
      th: 0.6,
      seed: o.seed + i,
    })
  }
  const nd = Math.round((2 + 4 * rand() + 2 * pw) * f)
  for (let i = 0; i < nd; i++) addDrip(u, w, R, o, 1)
  const n = Math.min(MAX_DROPS - drops.length, Math.round((36 + 60 * pw) * QUALITY * f))
  for (let i = 0; i < n; i++) {
    const a = rand() * 6.283,
      k = rand()
    const sp = (2 + speed * 0.9) * (0.08 + 0.92 * k * k)
    const tu = o.tu + Math.cos(a) * k * 0.16,
      tv = o.tv + Math.sin(a) * k * 0.16
    drops.push({
      x: p.x + Math.cos(a) * 0.1,
      y: p.y + Math.sin(a) * 0.1,
      vx: Math.cos(a) * sp + v.x * 0.35,
      vy: Math.sin(a) * sp + v.y * 0.35 + (floor ? 4 + 4 * rand() : 0),
      t: 0,
      life: 0.04 + 0.3 * rand() * (0.4 + k),
      r: (0.02 + 0.06 * rand() * rand() * rand()) * (1.2 - 0.5 * k),
      tile: o.tile,
      tu,
      tv,
      color: sampleColor(o.tile, tu, tv),
      seed: rand() * 50,
    })
  }
  S.bursts++
  removeOrb(o)
}
function stepDrops(dt) {
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i]
    d.t += dt
    d.vy += GRAVITY * 0.6 * dt
    d.x += d.vx * dt
    d.y += d.vy * dt
    if (d.t >= d.life) {
      const sp = Math.hypot(d.vx, d.vy),
        [u, v] = wallUV(d.x, d.y)
      const long = Math.min(3.4, 1 + Math.max(0, sp - 2) * 0.22),
        wid = inH(d.r * 2.5)
      const dx = sp > 0.01 ? d.vx / sp : 1,
        dy = sp > 0.01 ? d.vy / sp : 0
      if (u > -0.05 && u < 1.05 && v > -0.05 && v < 1.05)
        marks.push({
          u: u - (dx * wid * (long - 1) * 0.6) / ASPECT,
          v: v - dy * wid * (long - 1) * 0.6,
          dx,
          dy,
          len: wid * long,
          wid,
          tile: d.tile,
          tu: d.tu,
          tv: d.tv,
          ts: 0.03,
          th: 0.35 + d.r * 8,
          seed: d.seed,
        })
      drops.splice(i, 1)
    }
  }
}
function stepDrips(dt) {
  for (let i = drips.length - 1; i >= 0; i--) {
    const d = drips[i]
    d.age += dt
    if (d.age < 0) continue
    const k = 1 - d.age / d.life
    if (k <= 0 || d.v < 0.005) {
      drips.splice(i, 1)
      continue
    }
    d.v -= d.sp * (0.25 + 0.75 * k) * dt
    d.u += Math.sin(d.age * 1.3 + d.wob) * 0.00009
    const w = d.w * (0.5 + 0.5 * k)
    marks.push({
      u: d.u,
      v: d.v,
      dx: 0,
      dy: -1,
      len: w,
      wid: w,
      tile: d.tile,
      tu: d.tu,
      tv: d.tv - d.age * 0.008,
      ts: 0.012,
      th: 0.5,
      seed: d.seed,
    })
  }
}

// ---------- input ----------
const laneOrbs = () => orbs.filter((o) => !o.launched)
function startPull() {
  if (!S.ready) return false
  S.holding = true
  S.pull = 0
  return true
}
function fire() {
  if (!S.holding) return
  S.holding = false
  const p = S.pull
  S.pull = 0
  if (p < 0.04) return
  const lane = laneOrbs().sort((a, b) => b.body.translation().y - a.body.translation().y)
  if (!lane.length) return
  const v0 = vMin + 14 * p
  lane.forEach((o, i) => {
    o.body.setLinvel(v2(0, v0 * (1 - 0.07 * i) * (0.98 + 0.04 * rand())), true)
    o.body.setAngvel(o.spin, true)
    o.launched = true
    o.age = 0
  })
  S.sinceFire = 0
  S.shots++
  if (!S.auto) S.userShots++
}
canvas.addEventListener("pointerdown", (e) => {
  S.idle = 0
  if (S.auto) return
  if (startPull()) {
    S.downY = e.clientY
    canvas.setPointerCapture(e.pointerId)
  }
})
canvas.addEventListener("pointermove", (e) => {
  S.idle = 0
  if (S.holding && !S.auto) S.pull = Math.max(0, Math.min(1, (e.clientY - S.downY) / (canvas.clientHeight * 0.3)))
})
const up = () => {
  if (S.holding && !S.auto) fire()
}
canvas.addEventListener("pointerup", up)
canvas.addEventListener("pointercancel", up)
document.getElementById("clear").addEventListener("click", () => {
  cleanWall()
  clearPins()
})

// From the keyboard : hold Space to draw the plunger back, let go to launch.
canvas.classList.add("is-grab")
canvas.addEventListener("keydown", (e) => {
  if (e.key === " " || e.key === "ArrowDown") {
    e.preventDefault()
    S.idle = 0
    if (!e.repeat && !S.auto && !S.holding && startPull()) S.keyPull = true
  }
  if (e.key === "c" || e.key === "C") {
    cleanWall()
    clearPins()
  }
})
canvas.addEventListener("keyup", (e) => {
  if ((e.key === " " || e.key === "ArrowDown") && S.keyPull) {
    S.keyPull = false
    up()
  }
})
canvas.addEventListener("blur", () => {
  if (S.keyPull) {
    S.keyPull = false
    up()
  }
})

// With nobody there, a few shots are taken so the board is never bare.
const AUTO = [0.35, 0.8, 0.15, 0.55, 1.0]
function stepAuto(dt) {
  if (S.auto) {
    const a = S.auto
    a.t += dt
    const k = Math.min(1, a.t / 0.8)
    S.pull = a.p * k * k * (3 - 2 * k)
    if (a.t > 1.0) {
      fire()
      S.auto = null
      S.autoShots++
      S.idle = 2.5
    }
  } else if (!calm && S.idle > 6 && S.autoShots < AUTO.length && !S.userShots && !S.holding && laneOrbs().length === 3) {
    if (startPull()) S.auto = { t: 0, p: AUTO[S.autoShots] }
  }
}

// ---------- simulation ----------
const gone = []
function physicsStep() {
  for (const o of orbs) {
    const v = o.body.linvel()
    o.prev.x = v.x
    o.prev.y = v.y
  }
  S.pl = S.holding ? S.pl + (S.pull - S.pl) * 0.2 : Math.max(0, S.pl - 0.06)
  plBody.setNextKinematicTranslation(v2(laneX, plBase - 1.1 * S.pl))
  world.step(events)
  events.drainCollisionEvents((h1, h2, started) => {
    if (!started) return
    const a = orbByHandle.get(h1),
      b = orbByHandle.get(h2)
    if (a && b) {
      const pa = a.body.translation(),
        pb = b.body.translation()
      const rel = Math.hypot(a.prev.x - b.prev.x, a.prev.y - b.prev.y)
      if (rel > 2 && a.launched && b.launched) {
        const d = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1
        dab((pa.x + pb.x) / 2, (pa.y + pb.y) / 2, (pb.x - pa.x) / d, (pb.y - pa.y) / d, rel * 0.6, a)
        a.hits++
        b.hits++
      }
      return
    }
    const o = a || b,
      other = a ? h2 : h1
    if (!o || !o.launched || quietHandles.has(other)) return
    const p = o.body.translation(),
      speed = Math.hypot(o.prev.x, o.prev.y)
    const peg = pegByHandle.get(other)
    if (peg) {
      const d = Math.hypot(p.x - peg.x, p.y - peg.y) || 1,
        nx = (p.x - peg.x) / d,
        ny = (p.y - peg.y) / d
      dab(peg.x + nx * peg.r, peg.y + ny * peg.r, nx, ny, speed, o)
      pinPaint(peg, nx, ny, o, peg.big ? 7 : 1 + (speed > 6 ? 1 : 0))
      if (peg.big) gone.push([o, false]) // an orb that lands on a large rounded pin splats there
    } else if (speed > 3) {
      const s = speed || 1
      dab(p.x + (o.prev.x / s) * ORB_R, p.y + (o.prev.y / s) * ORB_R, o.prev.x / s, o.prev.y / s, speed * 0.7, o)
    }
    o.hits++
  })
}

function step(dt, auto = true) {
  S.time += dt
  S.idle += dt
  S.sinceFire += dt
  if (S.keyPull) S.pull = Math.min(1, S.pull + dt / 1.2)
  if (auto) stepAuto(dt)
  S.acc = Math.min(S.acc + dt, STEP * 6)
  while (S.acc >= STEP - 1e-9) {
    physicsStep()
    S.acc -= STEP
  }
  for (const o of orbs) {
    const p = o.body.translation(),
      v = o.body.linvel()
    if (p.x > laneIn && p.y < plBody.translation().y - 0.02) {
      const k = orbs.filter((q) => q !== o && !q.launched).length
      o.body.setTranslation(v2(laneX, plBody.translation().y + 0.06 + ORB_R + 0.02 + k * (ORB_R * 2 + 0.02)), true)
      o.body.setLinvel(v2(0, 0), true)
      o.launched = false
      o.hits = 0
      continue
    }
    if (!o.launched && p.x < laneIn) o.launched = true
    if (!o.launched) continue
    o.age += dt
    const inLane = p.x > laneIn && p.y < H / 2 - 1.7
    if (inLane && Math.hypot(v.x, v.y) < 0.6 && o.age > 0.6) {
      o.launched = false
      o.hits = 0
      continue
    } // fell back : ready to go again
    if (!inLane && (o.hits >= o.life || p.y < -H / 2 + 0.25 || o.age > 11)) gone.push([o, p.y < -H / 2 + 0.25])
  }
  const flying = orbs.filter((o) => o.launched)
  if (flying.length > MAX_ORBS) gone.push([flying[0], false])
  for (const [o, floor] of gone) if (orbs.includes(o)) burst(o, floor)
  gone.length = 0
  if (
    laneOrbs().length < 3 &&
    S.sinceFire > 0.55 &&
    S.ready &&
    !S.holding &&
    S.pl < 0.01 &&
    !orbs.some((o) => o.launched && o.body.translation().x > laneIn)
  )
    loadOrbs()
  stepDrops(dt)
  stepDrips(dt)
  flushMarks(S.time)
}

// ---------- drawing ----------
const meter = document.getElementById("meter")
function draw(dt) {
  for (const o of orbs) {
    const p = o.body.translation()
    o.grow = Math.min(1, o.grow + dt * 4)
    o.mesh.position.set(p.x, p.y, 0)
    o.mesh.rotation.z = o.body.rotation()
    o.mesh.scale.setScalar(Math.max(0.001, o.grow * o.grow * (3 - 2 * o.grow)))
  }
  for (let i = 0; i < MAX_ORBS + 4; i++) {
    const o = orbs[i]
    if (o) {
      const p = o.body.translation()
      mtx.compose(pv.set(p.x + 0.1, p.y - 0.14, -0.27), quat, scl.set(ORB_R * 3.4, ORB_R * 3.4, 1))
    } else mtx.compose(pv.set(0, 0, -5), quat, scl.set(0.0001, 0.0001, 1))
    shadowMesh.setMatrixAt(pegs.length + i, mtx)
  }
  shadowMesh.count = pegs.length + MAX_ORBS + 4
  shadowMesh.instanceMatrix.needsUpdate = true
  const py = plBody.translation().y
  plunger.position.set(laneX, py, 0)
  const bottom = -H / 2 - 0.1
  coils.forEach((c, i) => c.position.set(laneX, bottom + ((py - 0.1 - bottom) * (i + 0.5)) / coils.length, 0))
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i]
    mtx.compose(pv.set(d.x, d.y, 0.15), quat, scl.setScalar(d.r))
    dropMesh.setMatrixAt(i, mtx)
    dropMesh.setColorAt(i, d.color)
  }
  dropMesh.count = drops.length
  dropMesh.instanceMatrix.needsUpdate = true
  if (dropMesh.instanceColor) dropMesh.instanceColor.needsUpdate = true
  S.fade += ((S.ready ? 1 : 0) - S.fade) * Math.min(1, dt * 4)
  wallMat.uniforms.uFade.value = S.fade
  wallMat.uniforms.uTime.value = S.time
  renderer.render(scene, camera)
  meter.style.transform = `scaleX(${S.holding ? S.pull : 0})`
  meter.classList.toggle("is-on", S.holding && S.pull > 0.85)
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

// ---------- layout and assets ----------
function layout() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  const nhw = (H / 2) * camera.aspect
  boardH = Math.max(H, (nhw * 2) / ASPECT) * 1.04
  wall.scale.set(boardH, boardH, 1)
  if (Math.abs(nhw - hw) > 0.02) {
    hw = nhw
    if (S.ready) buildBoard()
  }
}

const loader = new THREE.TextureLoader()
const tex = (url, srgb, wrap = THREE.RepeatWrapping) =>
  new Promise((res) =>
    loader.load(url, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.wrapS = t.wrapT = wrap
      t.anisotropy = 8
      res(t)
    }),
  )
let paints = []
const swatches = []
function sampleColor(tile, u, v) {
  const s = swatches[tile],
    n = 64
  const m = (x) => {
    x = ((x % 2) + 2) % 2
    return x > 1 ? 2 - x : x
  }
  const i = (Math.min(n - 1, Math.floor(m(u) * n)) + (n - 1 - Math.min(n - 1, Math.floor(m(v) * n))) * n) * 4
  return new THREE.Color().setRGB(s[i] / 255, s[i + 1] / 255, s[i + 2] / 255, THREE.SRGBColorSpace)
}
async function load() {
  const [wd, wn, wr, p0, p1, p2, p3, env] = await Promise.all([
    tex(m("taut/wd.jpg"), true),
    tex(m("taut/wn.jpg")),
    tex(m("taut/wr.jpg")),
    tex(m("sheets/p0.jpg"), true, THREE.MirroredRepeatWrapping),
    tex(m("sheets/p1.jpg"), true, THREE.MirroredRepeatWrapping),
    tex(m("sheets/p2.jpg"), true, THREE.MirroredRepeatWrapping),
    tex(m("sheets/p3.jpg"), true, THREE.MirroredRepeatWrapping),
    new Promise((res) => new HDRLoader().load(m("env.hdr"), res, undefined, () => res(null))),
  ])
  if (env) {
    const pm = new THREE.PMREMGenerator(renderer)
    scene.environment = pm.fromEquirectangular(env).texture
    scene.environmentIntensity = 1.0
    env.dispose()
    pm.dispose()
  } else scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.6))
  wallMat.uniforms.uWd.value = wd
  wallMat.uniforms.uWn.value = wn
  wallMat.uniforms.uWr.value = wr
  paints = [p0, p1, p2, p3]
  const cv = document.createElement("canvas")
  cv.width = cv.height = 64
  const cx = cv.getContext("2d", { willReadFrequently: true })
  for (const p of paints) {
    cx.drawImage(p.image, 0, 0, 64, 64)
    swatches.push(cx.getImageData(0, 0, 64, 64).data.slice())
  }
  markDye.uniforms.uP0.value = p0
  markDye.uniforms.uP1.value = p1
  markDye.uniforms.uP2.value = p2
  markDye.uniforms.uP3.value = p3
  cleanWall()
  layout()
  hw = (H / 2) * camera.aspect
  buildBoard()
  S.ready = true
}

new ResizeObserver(layout).observe(canvas)
window.__taut = {
  pause() {
    paused = true
  },
  sim(seconds) {
    const n = Math.round(seconds * 60)
    for (let i = 0; i < n; i++) step(1 / 60, false)
  },
  pull(p) {
    if (!S.holding) startPull()
    S.pull = p
  },
  release: fire,
  draw() {
    S.fade = 1
    for (const o of orbs) o.grow = 1
    draw(1 / 60)
  },
  state: () => ({
    orbs: orbs.length,
    flying: orbs.filter((o) => o.launched).length,
    pegs: pegs.length,
    bursts: S.bursts,
    dabs: S.dabs,
    drops: drops.length,
    drips: drips.length,
    shots: S.shots,
    top: +Math.max(-9, ...orbs.map((o) => o.body.translation().y)).toFixed(2),
    left: +Math.min(99, ...orbs.filter((o) => o.launched).map((o) => o.body.translation().x)).toFixed(2),
  }),
  isReady: () => S.ready,
  dbg: () => ({
    laneIn,
    ply: plBody.translation().y,
    orbs: orbs.map((o) => [+o.body.translation().x.toFixed(2), +o.body.translation().y.toFixed(2), o.launched, o.body.isSleeping()]),
  }),
}
load().then(() =>
  next((t) => {
    last = t
    frame(t)
  }),
)
