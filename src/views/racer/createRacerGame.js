import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const LAP_TARGET = 3
const TRACK_WIDTH = 12
const TRACK_SAMPLES = 320
const SECTOR_COUNT = 32

const MAX_SPEED = 21
const ACCEL = 16
const BRAKE = 26
const DRAG = 8
const STEER_RATE = 2.7
/** 车体半宽（SU7 实车约 1.97m），用于路缘碰撞留白 */
const CAR_HALF_WIDTH = 0.98
/**
 * 2024 Xiaomi SU7 Max
 * 作者 Ddiaz Design，许可 CC-BY-NC-SA-4.0（非商用）
 * https://sketchfab.com/3d-models/2024-xiaomi-su7-max-db30dd1e254243b4ba002c6ce65df052
 */
const SU7_MODEL_URL = `${import.meta.env.BASE_URL}models/su7.glb`
const SU7_TARGET_LENGTH = 4.9
/** 车体离地高度（轮毂半径） */
const CAR_GROUND_Y = 0
/** 沿赛道搜索最近点的窗口（避免闭环误匹配到远处路段） */
const TRACK_SEARCH_RADIUS = 72

/** 大环赛道：无自交、首尾闭合 */
const TRACK_CTRL = [
  [0, 58],
  [40, 72],
  [82, 52],
  [95, 8],
  [75, -35],
  [38, -68],
  [0, -72],
  [-38, -68],
  [-75, -35],
  [-95, 8],
  [-82, 52],
  [-40, 72],
]

/**
 * @param {HTMLElement} root
 * @param {{ onHud?: Function }} [options]
 */
export function createRacerGame(root, options = {}) {
  const wrap = root.querySelector('#canvas-wrap')
  const onHud = options.onHud || (() => {})

  const track = createTrackData()
  const { startPos, startYaw } = track

  const scene = new THREE.Scene()
  const moonPos = buildNightSky(scene)

  const camera = new THREE.PerspectiveCamera(
    62,
    window.innerWidth / window.innerHeight,
    0.1,
    220,
  )

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(window.innerWidth, window.innerHeight)
  wrap.appendChild(renderer.domElement)
  renderer.domElement.style.touchAction = 'none'
  renderer.domElement.tabIndex = -1

  scene.add(new THREE.HemisphereLight(0x4a62a8, 0x1a1c24, 0.72))
  scene.add(new THREE.AmbientLight(0x3a4a78, 0.42))
  const moonLight = new THREE.DirectionalLight(0xe8eeff, 1.35)
  moonLight.position.copy(moonPos)
  scene.add(moonLight)
  const fillLight = new THREE.DirectionalLight(0x5a6a98, 0.38)
  fillLight.position.set(-35, 28, 55)
  scene.add(fillLight)

  buildEnvironment(scene, track)
  const car = new THREE.Group()
  scene.add(car)
  mountSu7(car)

  const keys = new Set()
  const touch = { up: false, down: false, left: false, right: false }

  let playing = false
  let over = false
  let won = false
  let speed = 0
  let yaw = startYaw
  let lap = 1
  let time = 0
  let sector = 0
  let lastFrame = performance.now()
  let disposed = false
  let raf = 0
  let trackHint = 0
  let stuckTime = 0

  let lastHud = {
    speed: -1,
    lap: -1,
    time: -1,
    playing: false,
    over: false,
    won: false,
  }

  function emitHud() {
    const s = Math.round(speed * 3.6)
    const t = Math.floor(time * 10) / 10
    if (
      s === lastHud.speed &&
      lap === lastHud.lap &&
      t === lastHud.time &&
      playing === lastHud.playing &&
      over === lastHud.over &&
      won === lastHud.won
    ) {
      return
    }
    lastHud = { speed: s, lap, time: t, playing, over, won }
    onHud({
      speed: s,
      lap,
      laps: LAP_TARGET,
      time,
      playing,
      over,
      won,
    })
  }

  function resetState() {
    car.position.copy(startPos)
    car.position.y = CAR_GROUND_Y
    yaw = startYaw
    car.rotation.set(0, yaw, 0)
    speed = 0
    lap = 1
    time = 0
    sector = getSectorAt(startPos)
    trackHint = 0
    stuckTime = 0
    playing = true
    over = false
    won = false
    emitHud()
  }

  function endRace(didWin) {
    playing = false
    over = true
    won = didWin
    speed = 0
    emitHud()
  }

  function pressed(code, touchKey) {
    return keys.has(code) || touch[touchKey]
  }

  function getTrackFrame(pos, hint = trackHint) {
    const frame = track.closestTo(pos, hint)
    trackHint = frame.index
    const driveHalf = TRACK_WIDTH * 0.5 - CAR_HALF_WIDTH
    const onRoad = Math.abs(frame.lateral) <= driveHalf
    return { ...frame, onRoad, driveHalf }
  }

  /** 顶护栏时沿切线滑移，并削弱往路肩里的速度分量 */
  function resolveTrackBounds(frame, forward) {
    const { lateral, normal, tangent, driveHalf } = frame
    const absLat = Math.abs(lateral)
    if (absLat <= driveHalf) return

    const over = lateral > 0 ? lateral - driveHalf : lateral + driveHalf
    car.position.addScaledVector(normal, -over)

    const side = lateral > 0 ? 1 : -1
    const intoWall = forward.dot(normal) * side > 0.2
    if (intoWall) {
      speed *= 0.78
      const targetYaw = Math.atan2(tangent.x, tangent.z)
      yaw = THREE.MathUtils.lerp(yaw, targetYaw, 0.14)
    } else if (absLat > driveHalf * 0.92) {
      speed *= 0.92
    }
  }

  /** 油门踩满仍几乎不动时，轻推回赛道中心并给小油门 */
  function resolveStuck(dt, throttle, frame) {
    if (!throttle || Math.abs(speed) > 1.4) {
      stuckTime = 0
      return
    }
    stuckTime += dt
    if (stuckTime < 0.55) return

    const { lateral, normal, tangent, point } = frame
    car.position.addScaledVector(normal, -lateral * Math.min(1, dt * 4))
    if (Math.abs(speed) < 2.2) {
      speed += 5.5 * dt
    }
    const targetYaw = Math.atan2(tangent.x, tangent.z)
    yaw = THREE.MathUtils.lerp(yaw, targetYaw, 0.1)

    if (stuckTime > 2.2) {
      const safe = tangent.clone().multiplyScalar(2.2)
      car.position.copy(point).add(safe)
      car.position.y = CAR_GROUND_Y
      speed = 6
      yaw = targetYaw
      stuckTime = 0
    }
  }

  function updateProgress(pos) {
    const next = getSectorAt(pos)
    if (next === (sector + 1) % SECTOR_COUNT) {
      sector = next
      if (sector === 0) {
        if (lap >= LAP_TARGET) {
          endRace(true)
          return
        }
        lap += 1
        emitHud()
      }
    }
  }

  function getSectorAt(pos) {
    const { t } = track.closestTo(pos)
    return Math.floor(t * SECTOR_COUNT) % SECTOR_COUNT
  }

  function updateCar(dt) {
    const throttle = pressed('KeyW', 'up') || pressed('ArrowUp', 'up')
    const brake = pressed('KeyS', 'down') || pressed('ArrowDown', 'down')
    const left = pressed('KeyA', 'left') || pressed('ArrowLeft', 'left')
    const right = pressed('KeyD', 'right') || pressed('ArrowRight', 'right')
    const steer = (left ? 1 : 0) + (right ? -1 : 0)

    if (throttle) speed += ACCEL * dt
    if (brake) speed -= BRAKE * dt

    const frame = getTrackFrame(car.position)
    const drag = frame.onRoad ? DRAG : 26

    if (speed > 0) speed = Math.max(0, speed - drag * dt)
    else if (speed < 0) speed = Math.min(0, speed + drag * dt)
    speed = THREE.MathUtils.clamp(speed, -MAX_SPEED * 0.25, MAX_SPEED)

    const steerFactor = THREE.MathUtils.clamp(Math.abs(speed) / 6, 0.35, 1)
    yaw += steer * STEER_RATE * steerFactor * dt

    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    car.position.addScaledVector(forward, speed * dt)

    car.rotation.y = yaw
    car.rotation.z = THREE.MathUtils.lerp(car.rotation.z, -steer * 0.16 * steerFactor, 0.18)

    let f2 = getTrackFrame(car.position, trackHint)
    resolveTrackBounds(f2, forward)
    f2 = getTrackFrame(car.position, trackHint)
    resolveStuck(dt, throttle, f2)

    car.position.y = CAR_GROUND_Y
    updateTailLights(brake)
    updateProgress(car.position)
  }

  function updateTailLights(braking) {
    car.traverse((obj) => {
      if (!obj.isMesh) return
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of mats) {
        if (mat?.userData?.lamp !== 'tail') continue
        mat.emissiveIntensity = braking ? mat.userData.tailFull : mat.userData.tailDim
      }
    })
  }

  function updateCamera(dt) {
    const back = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    const desired = car.position
      .clone()
      .add(back.multiplyScalar(11))
      .add(new THREE.Vector3(0, 4.2, 0))
    camera.position.lerp(desired, 1 - Math.exp(-7 * dt))
    camera.lookAt(car.position.x, car.position.y + 1.15, car.position.z)
  }

  function onKeyDown(e) {
    keys.add(e.code)
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault()
    }
  }
  function onKeyUp(e) {
    keys.delete(e.code)
  }
  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(window.innerWidth, window.innerHeight)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('resize', onResize)

  function animate(now = performance.now()) {
    if (disposed) return
    raf = requestAnimationFrame(animate)
    const dt = Math.min(0.05, (now - lastFrame) / 1000)
    lastFrame = now

    if (playing) {
      time += dt
      updateCar(dt)
      emitHud()
    }
    updateCamera(dt)
    renderer.render(scene, camera)
  }

  raf = requestAnimationFrame(animate)
  emitHud()

  return {
    start() {
      resetState()
    },
    setTouch(partial) {
      Object.assign(touch, partial)
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('resize', onResize)
      renderer.dispose()
      if (wrap.contains(renderer.domElement)) wrap.removeChild(renderer.domElement)
    },
  }
}

/** 沿闭合曲线生成连续帧（count 个采样点，首尾无缝衔接） */
function buildTrackFrames(curve, count) {
  const frames = []
  const up = new THREE.Vector3(0, 1, 0)
  let prevNormal = null

  for (let i = 0; i < count; i++) {
    const t = i / count
    const point = curve.getPointAt(t)
    const tangent = curve.getTangentAt(t).normalize()
    let normal = new THREE.Vector3().crossVectors(up, tangent)
    if (normal.lengthSq() < 1e-6) {
      normal.set(1, 0, 0)
    } else {
      normal.normalize()
    }
    if (prevNormal && normal.dot(prevNormal) < 0) {
      normal.negate()
    }
    prevNormal = normal.clone()
    frames.push({ index: i, t, point, tangent, normal })
  }
  return frames
}

function frameAt(frames, index) {
  const n = frames.length
  return frames[((index % n) + n) % n]
}

function createTrackData() {
  const pts3 = TRACK_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z))
  const curve = new THREE.CatmullRomCurve3(pts3, true, 'centripetal', 0.5)
  const frames = buildTrackFrames(curve, TRACK_SAMPLES)

  function sampleSegment(i, flat, best) {
    const a = frames[i]
    const b = frameAt(frames, i + 1)
    const ab = new THREE.Vector3().subVectors(b.point, a.point)
    const lenSq = ab.lengthSq()
    let u = 0
    if (lenSq > 1e-6) {
      u = flat.clone().sub(a.point).dot(ab) / lenSq
      u = THREE.MathUtils.clamp(u, 0, 1)
    }
    const proj = a.point.clone().addScaledVector(ab, u)
    const distSq = flat.distanceToSquared(proj)
    if (distSq < best.distSq) {
      const tangent = ab.lengthSq() > 1e-6 ? ab.clone().normalize() : a.tangent
      const offset = flat.clone().sub(proj)
      const normal = a.normal.clone().lerp(b.normal, u).normalize()
      best = {
        distSq,
        index: i,
        t: (i + u) / frames.length,
        point: proj,
        tangent,
        normal,
        lateral: offset.dot(normal),
      }
    }
    return best
  }

  function closestTo(pos, hint = 0) {
    const flat = new THREE.Vector3(pos.x, 0, pos.z)
    let best = {
      distSq: Infinity,
      index: 0,
      t: 0,
      point: frames[0].point,
      tangent: frames[0].tangent,
      normal: frames[0].normal,
      lateral: 0,
    }

    const n = frames.length
    for (let d = -TRACK_SEARCH_RADIUS; d <= TRACK_SEARCH_RADIUS; d++) {
      const i = (((hint + d) % n) + n) % n
      best = sampleSegment(i, flat, best)
    }

    if (best.distSq > 36) {
      for (let i = 0; i < n; i++) {
        best = sampleSegment(i, flat, best)
      }
    }

    return best
  }

  const startFrame = frames[0]
  const startPos = startFrame.point.clone()
  const startYaw = Math.atan2(startFrame.tangent.x, startFrame.tangent.z)

  return { curve, frames, closestTo, startPos, startYaw }
}

/** 夜空：深蓝背景、雾与星星 */
function buildNightSky(scene) {
  const night = 0x16244a
  scene.background = new THREE.Color(night)
  scene.fog = new THREE.Fog(0x1a2d58, 72, 195)

  const starCount = 1600
  const positions = new Float32Array(starCount * 3)
  const radius = 172
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(1 - Math.random() * 0.82)
    const r = radius * (0.94 + Math.random() * 0.06)
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    positions[i * 3 + 1] = Math.abs(r * Math.cos(phi)) + 6
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
  }
  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({
      color: 0xffffff,
      size: 1.05,
      sizeAttenuation: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    }),
  )
  stars.frustumCulled = false
  scene.add(stars)

  const brightStars = new Float32Array(12 * 3)
  for (let i = 0; i < 12; i++) {
    const t = Math.random() * Math.PI * 2
    const p = Math.acos(1 - Math.random() * 0.55)
    const r = 168
    brightStars[i * 3] = r * Math.sin(p) * Math.cos(t)
    brightStars[i * 3 + 1] = Math.abs(r * Math.cos(p)) + 10
    brightStars[i * 3 + 2] = r * Math.sin(p) * Math.sin(t)
  }
  const brightGeo = new THREE.BufferGeometry()
  brightGeo.setAttribute('position', new THREE.BufferAttribute(brightStars, 3))
  scene.add(
    new THREE.Points(
      brightGeo,
      new THREE.PointsMaterial({
        color: 0xffffff,
        size: 2.05,
        sizeAttenuation: true,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      }),
    ),
  )

  const moonPos = new THREE.Vector3(58, 82, -52)
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(5.8, 36, 36),
    new THREE.MeshBasicMaterial({ color: 0xfffdf5 }),
  )
  moon.position.copy(moonPos)
  scene.add(moon)
  const moonGlow = new THREE.Mesh(
    new THREE.SphereGeometry(9.5, 32, 32),
    new THREE.MeshBasicMaterial({
      color: 0xc8d8ff,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  )
  moonGlow.position.copy(moonPos)
  scene.add(moonGlow)

  return moonPos
}

function createPavementTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#b7c0cc'
  ctx.fillRect(0, 0, size, size)
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'
  ctx.lineWidth = 2
  for (let i = 0; i <= size; i += 64) {
    ctx.beginPath()
    ctx.moveTo(i, 0)
    ctx.lineTo(i, size)
    ctx.moveTo(0, i)
    ctx.lineTo(size, i)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(18, 18)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function createWindowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#1a2230'
  ctx.fillRect(0, 0, 128, 256)
  const cols = 4
  const rows = 10
  const cw = 128 / cols
  const ch = 256 / rows
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const lit = Math.random() > 0.42
      ctx.fillStyle = lit ? (Math.random() > 0.5 ? '#f2d48a' : '#9ec4ff') : '#0c121c'
      ctx.fillRect(x * cw + 6, y * ch + 6, cw - 12, ch - 14)
    }
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function createSignTexture(label, bg) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 256, 96)
  ctx.fillStyle = '#fff8ee'
  ctx.font = 'bold 42px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 128, 50)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function buildEnvironment(scene, track) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(280, 280),
    new THREE.MeshStandardMaterial({
      map: createPavementTexture(),
      roughness: 0.92,
      metalness: 0.04,
    }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.06
  scene.add(ground)

  buildRoadMesh(scene, track.frames)
  buildStreetLamps(scene, track.frames)
  buildCity(scene, track.frames)
  buildCrosswalk(scene, track.frames[0])
}

function pushRoadStrip(positions, uvs, indices, frames, half, y = 0.04) {
  for (let i = 0; i < frames.length; i++) {
    const { point, normal } = frames[i]
    const left = point.clone().addScaledVector(normal, half)
    const right = point.clone().addScaledVector(normal, -half)
    left.y = y
    right.y = y
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z)
    const v = i / frames.length
    uvs.push(0, v * 48, 1, v * 48)
  }

  for (let i = 0; i < frames.length; i++) {
    const next = (i + 1) % frames.length
    const a = i * 2
    const b = a + 1
    const c = next * 2
    const d = c + 1
    indices.push(a, c, b, b, c, d)
  }
}

function addRibbon(scene, frames, normalOffset, width, y, material) {
  const positions = []
  const indices = []
  const half = width / 2
  for (let i = 0; i < frames.length; i++) {
    const { point, normal } = frames[i]
    const left = point.clone().addScaledVector(normal, normalOffset + half)
    const right = point.clone().addScaledVector(normal, normalOffset - half)
    left.y = y
    right.y = y
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z)
  }
  for (let i = 0; i < frames.length; i++) {
    const next = (i + 1) % frames.length
    const a = i * 2
    const b = a + 1
    const c = next * 2
    const d = c + 1
    indices.push(a, c, b, b, c, d)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  scene.add(new THREE.Mesh(geo, material))
}

function buildRoadMesh(scene, frames) {
  const positions = []
  const uvs = []
  const indices = []
  const half = TRACK_WIDTH / 2

  pushRoadStrip(positions, uvs, indices, frames, half, 0.04)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()

  scene.add(
    new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0x14181e,
        side: THREE.DoubleSide,
      }),
    ),
  )

  const sidewalk = new THREE.MeshBasicMaterial({ color: 0xe7edf4 })
  const curb = new THREE.MeshBasicMaterial({ color: 0xf0c14a })
  const edge = new THREE.MeshBasicMaterial({ color: 0xffffff })
  addRibbon(scene, frames, half + 1.7, 3.1, 0.07, sidewalk)
  addRibbon(scene, frames, -(half + 1.7), 3.1, 0.07, sidewalk)
  addRibbon(scene, frames, half + 0.16, 0.28, 0.065, curb)
  addRibbon(scene, frames, -(half + 0.16), 0.28, 0.065, curb)
  addRibbon(scene, frames, half - 0.35, 0.22, 0.08, edge)
  addRibbon(scene, frames, -(half - 0.35), 0.22, 0.08, edge)

  const yellow = new THREE.MeshBasicMaterial({ color: 0xf5c400 })
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff })
  // 对向分界：黄色虚线，线宽 15cm，线段 4m，间隔 6m
  layDashes(scene, frames, 0, 0.15, 4, 6, yellow)
  // 同向分界：白色虚线，线宽 15cm，线段 2m，间隔 4m
  layDashes(scene, frames, 3, 0.15, 2, 4, white)
  layDashes(scene, frames, -3, 0.15, 2, 4, white)
}

/** 沿行车方向铺虚线。线宽、线段和间隔按城市道路标线 */
function layDashes(scene, frames, offset, width, dashLen, gapLen, material) {
  const geo = new THREE.BoxGeometry(width, 0.02, dashLen)
  const n = frames.length
  const segLens = []
  let total = 0
  for (let i = 0; i < n; i++) {
    const len = frames[i].point.distanceTo(frames[(i + 1) % n].point)
    segLens.push(len)
    total += len
  }
  const cycle = dashLen + gapLen
  for (let cursor = dashLen / 2; cursor < total - dashLen / 2; cursor += cycle) {
    let remain = cursor
    let i = 0
    while (i < n - 1 && remain > segLens[i]) {
      remain -= segLens[i]
      i += 1
    }
    const a = frames[i]
    const b = frames[(i + 1) % n]
    const t = segLens[i] > 1e-4 ? remain / segLens[i] : 0
    const tangent = b.point.clone().sub(a.point)
    tangent.y = 0
    if (tangent.lengthSq() < 1e-8) tangent.copy(a.tangent)
    tangent.normalize()
    const normal = a.normal.clone().lerp(b.normal, t).normalize()
    const pos = a.point.clone().lerp(b.point, t).addScaledVector(normal, offset)
    const dash = new THREE.Mesh(geo, material)
    dash.position.set(pos.x, 0.085, pos.z)
    dash.rotation.y = Math.atan2(tangent.x, tangent.z)
    dash.renderOrder = 2
    scene.add(dash)
  }
}

function buildStreetLamps(scene, frames) {
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.55, roughness: 0.42 })
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffe3a8 })
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.09, 4.4, 6)
  const armGeo = new THREE.BoxGeometry(1.15, 0.07, 0.07)
  const lampGeo = new THREE.BoxGeometry(0.42, 0.1, 0.22)
  const half = TRACK_WIDTH / 2

  for (const side of [-1, 1]) {
    for (let i = 0; i < frames.length; i += 16) {
      const f = frames[i]
      const dist = half + 2.6
      const g = new THREE.Group()
      const pole = new THREE.Mesh(poleGeo, poleMat)
      pole.position.y = 2.2
      const arm = new THREE.Mesh(armGeo, poleMat)
      arm.position.set(-side * 0.5, 4.35, 0)
      const lamp = new THREE.Mesh(lampGeo, glowMat)
      lamp.position.set(-side * 0.95, 4.24, 0)
      g.add(pole, arm, lamp)
      g.position.set(
        f.point.x + f.normal.x * side * dist,
        0,
        f.point.z + f.normal.z * side * dist,
      )
      g.rotation.y = Math.atan2(f.tangent.x, f.tangent.z)
      scene.add(g)
    }
  }
}

function buildCrosswalk(scene, frame) {
  const { point, tangent, normal } = frame
  const yaw = Math.atan2(tangent.x, tangent.z)
  const paint = new THREE.MeshBasicMaterial({ color: 0xf7f7f7, side: THREE.DoubleSide })

  for (let i = -5; i <= 5; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 0.48), paint)
    stripe.rotation.x = -Math.PI / 2
    stripe.rotation.y = yaw
    stripe.position.copy(point).addScaledVector(normal, i * 1.15)
    stripe.position.y = 0.06
    scene.add(stripe)
  }
}

const SHOPS = [
  ['面馆', '#c4562a'],
  ['咖啡', '#6b4a32'],
  ['书店', '#2a4a78'],
  ['花店', '#a84868'],
  ['药店', '#2a7a62'],
  ['宠物店', '#8a6230'],
  ['便利店', '#2458a0'],
  ['奶茶', '#c4783a'],
  ['面包店', '#a86a38'],
  ['理发', '#3a3a48'],
]

function spotBeside(frame, side, dist) {
  return {
    x: frame.point.x + frame.normal.x * side * dist,
    z: frame.point.z + frame.normal.z * side * dist,
    yaw: Math.atan2(-side * frame.normal.x, -side * frame.normal.z),
  }
}

function buildCity(scene, frames) {
  const half = TRACK_WIDTH / 2
  const windowTex = createWindowTexture()
  const towerMats = [0xfff1c8, 0xc9d7ff, 0xffe0c2].map(
    (emissive) =>
      new THREE.MeshStandardMaterial({
        map: windowTex,
        emissive,
        emissiveMap: windowTex,
        emissiveIntensity: 0.5,
        roughness: 0.62,
        metalness: 0.18,
      }),
  )
  const towerGeo = new Map()
  const towerBox = (w, h, d) => {
    const key = `${w}|${h}|${d}`
    let geo = towerGeo.get(key)
    if (!geo) {
      geo = new THREE.BoxGeometry(w, h, d)
      towerGeo.set(key, geo)
    }
    return geo
  }
  const shopMats = SHOPS.map(([, bg]) => new THREE.MeshStandardMaterial({ color: bg, roughness: 0.7 }))
  const signMats = SHOPS.map(([label, bg]) => new THREE.MeshBasicMaterial({ map: createSignTexture(label, bg) }))
  const clothes = [0xe8d5c4, 0x3a4a68, 0xc45a4a, 0x2a2a2a, 0xd8d2c8, 0x4a6a8a].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
  )
  const skin = new THREE.MeshStandardMaterial({ color: 0xe0b090, roughness: 0.7 })
  const dogMat = new THREE.MeshStandardMaterial({ color: 0xc4894a, roughness: 0.8 })
  const catMat = new THREE.MeshStandardMaterial({ color: 0xb9b3ae, roughness: 0.75 })
  const bodyGeo = new THREE.CapsuleGeometry(0.28, 0.85, 2, 6)
  const headGeo = new THREE.SphereGeometry(0.24, 8, 6)
  const dogBody = new THREE.BoxGeometry(0.85, 0.42, 0.38)
  const dogHead = new THREE.BoxGeometry(0.32, 0.3, 0.3)
  const catBody = new THREE.BoxGeometry(0.62, 0.32, 0.28)
  const catHead = new THREE.BoxGeometry(0.26, 0.24, 0.24)

  const rings = [
    { step: 5, offset: 0, dist: 18, h0: 6, h1: 26 },
    { step: 6, offset: 2, dist: 27, h0: 12, h1: 42 },
    { step: 7, offset: 4, dist: 37, h0: 18, h1: 68 },
  ]
  const footprints = [
    [5.2, 4.8],
    [6.6, 5.8],
    [8.4, 7.2],
  ]
  for (let ring = 0; ring < rings.length; ring++) {
    const { step, offset, dist, h0, h1 } = rings[ring]
    for (let i = offset; i < frames.length; i += step) {
      for (const side of [-1, 1]) {
        const f = frames[i]
        const wobble = Math.abs(Math.sin(i * 0.73 + side * 1.9 + ring * 2.4))
        const spike = Math.abs(Math.sin(i * 0.19 + side * 0.6 + ring))
        const height = Math.max(6, Math.round((h0 + wobble * (h1 - h0) * 0.72 + spike * (h1 - h0) * 0.38) / 2) * 2)
        const [bw, bd] = footprints[(i + ring + (side > 0 ? 1 : 0)) % footprints.length]
        const spot = spotBeside(f, side, dist + (i % 3) * 0.8)
        const tower = new THREE.Mesh(towerBox(bw, height, bd), towerMats[(i + ring) % towerMats.length])
        tower.position.set(spot.x, height / 2, spot.z)
        tower.rotation.y = spot.yaw
        scene.add(tower)
      }
    }
  }

  for (let i = 8; i < frames.length; i += 14) {
    for (const side of [-1, 1]) {
      const f = frames[i]
      const kind = (i + (side > 0 ? 3 : 0)) % SHOPS.length
      const spot = spotBeside(f, side, half + 6.4)
      const shop = new THREE.Group()
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.1, 3.2), shopMats[kind])
      body.position.y = 1.55
      shop.add(body)
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.85), signMats[kind])
      sign.position.set(0, 2.55, 1.62)
      shop.add(sign)
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(4.2, 0.12, 0.8),
        shopMats[kind],
      )
      awning.position.set(0, 2.05, 1.9)
      shop.add(awning)
      shop.position.set(spot.x, 0, spot.z)
      shop.rotation.y = spot.yaw
      scene.add(shop)
    }
  }

  for (let i = 2; i < frames.length; i += 7) {
    const side = i % 14 === 2 ? 1 : -1
    const f = frames[i]
    const spot = spotBeside(f, side, half + 2.35)
    const person = new THREE.Group()
    const body = new THREE.Mesh(bodyGeo, clothes[i % clothes.length])
    body.position.y = 1.15
    const head = new THREE.Mesh(headGeo, skin)
    head.position.y = 1.95
    person.add(body, head)
    person.position.set(spot.x, 0, spot.z)
    person.rotation.y = spot.yaw
    scene.add(person)

    if (i % 14 === 2) {
      const petSpot = spotBeside(f, side, half + 3.15)
      const pet = new THREE.Group()
      const isCat = i % 28 === 2
      const torso = new THREE.Mesh(isCat ? catBody : dogBody, isCat ? catMat : dogMat)
      torso.position.set(0, isCat ? 0.32 : 0.4, 0)
      const petHead = new THREE.Mesh(isCat ? catHead : dogHead, isCat ? catMat : dogMat)
      petHead.position.set(isCat ? 0.32 : 0.48, isCat ? 0.46 : 0.58, 0)
      pet.add(torso, petHead)
      pet.position.set(petSpot.x, 0, petSpot.z)
      pet.rotation.y = petSpot.yaw + Math.PI / 2
      scene.add(pet)
    }
  }
}

/** 载入社区 SU7 模型；失败时退回程序化车身 */
function mountSu7(group) {
  const loader = new GLTFLoader()
  loader.load(
    SU7_MODEL_URL,
    (gltf) => {
      const model = gltf.scene
      fitCarModel(model, SU7_TARGET_LENGTH)
      enableCarLights(model)
      group.add(model)
    },
    undefined,
    () => {
      group.add(buildSu7())
    },
  )
}

function fitCarModel(model, targetLength) {
  model.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(model)
  const size = box.getSize(new THREE.Vector3())
  const length = Math.max(size.x, size.z, 0.001)
  model.scale.multiplyScalar(targetLength / length)
  model.updateMatrixWorld(true)
  const fitted = new THREE.Box3().setFromObject(model)
  const center = fitted.getCenter(new THREE.Vector3())
  model.position.x -= center.x
  model.position.z -= center.z
  model.position.y -= fitted.min.y
}

/** 前灯常亮；后灯默认微亮，刹车时由 updateTailLights 拉满 */
function enableCarLights(model) {
  model.traverse((obj) => {
    if (!obj.isMesh) return
    let place = ''
    let node = obj
    while (node) {
      const name = node.name || ''
      if (name.includes('FrontKit')) place = 'front'
      if (name.includes('RearKit')) place = 'rear'
      node = node.parent
    }
    if (!place) return
    const source = Array.isArray(obj.material) ? obj.material : [obj.material]
    const next = source.map((mat) => {
      if (!mat || !/light/i.test(mat.name || '')) return mat
      const lamp = mat.clone()
      lamp.toneMapped = false
      lamp.metalness = 0
      lamp.roughness = 0.4
      lamp.map = null
      lamp.emissiveMap = null
      lamp.aoMap = null
      if (place === 'front') {
        lamp.color.set(0xffffff)
        lamp.emissive.set(0xf3f8ff)
        lamp.emissiveIntensity = 3.4
        lamp.userData.lamp = 'head'
      } else {
        lamp.color.set(0x4a1010)
        lamp.emissive.set(0xff2218)
        lamp.emissiveIntensity = 0.7
        lamp.userData.lamp = 'tail'
        lamp.userData.tailDim = 0.7
        lamp.userData.tailFull = 3.4
      }
      if (lamp.transparent) lamp.opacity = 1
      lamp.transparent = false
      return lamp
    })
    obj.material = Array.isArray(obj.material) ? next : next[0]
  })
}

/** 低趴轿跑造型，模型加载失败时的备用车身 */
function buildSu7() {
  const g = new THREE.Group()
  const paint = new THREE.MeshStandardMaterial({
    color: 0xe8e8ec,
    metalness: 0.72,
    roughness: 0.22,
  })
  const glass = new THREE.MeshStandardMaterial({
    color: 0x1a2838,
    metalness: 0.15,
    roughness: 0.08,
    transparent: true,
    opacity: 0.82,
  })
  const dark = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.55, metalness: 0.2 })
  const lamp = new THREE.MeshStandardMaterial({
    color: 0xe8f4ff,
    emissive: 0xa8d4ff,
    emissiveIntensity: 0.85,
  })
  const tail = new THREE.MeshStandardMaterial({
    color: 0xff3030,
    emissive: 0xff2020,
    emissiveIntensity: 0.45,
  })
  tail.userData.lamp = 'tail'
  tail.userData.tailDim = 0.45
  tail.userData.tailFull = 5.5

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 2.85), paint)
  body.position.set(0, 0.42, 0)
  g.add(body)

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 0.95), paint)
  hood.position.set(0, 0.52, -0.95)
  hood.rotation.x = -0.06
  g.add(hood)

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.32, 1.15), glass)
  cabin.position.set(0, 0.68, 0.05)
  g.add(cabin)

  const roof = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.06, 0.85), paint)
  roof.position.set(0, 0.86, 0.02)
  g.add(roof)

  const rear = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.22, 0.45), paint)
  rear.position.set(0, 0.48, 1.25)
  g.add(rear)

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.12, 0.18), dark)
  bumper.position.set(0, 0.28, -1.42)
  g.add(bumper)

  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.08), lamp)
  headL.position.set(-0.38, 0.38, -1.42)
  g.add(headL)
  const headR = headL.clone()
  headR.position.x = 0.38
  g.add(headR)

  const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.06), tail)
  tailL.position.set(-0.38, 0.42, 1.46)
  g.add(tailL)
  const tailR = tailL.clone()
  tailR.position.x = 0.38
  g.add(tailR)

  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 16)
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.24, 12)
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc0c0c8, metalness: 0.8, roughness: 0.25 })
  const wheels = [
    [-0.62, 0.34, -0.95],
    [0.62, 0.34, -0.95],
    [-0.62, 0.34, 0.95],
    [0.62, 0.34, 0.95],
  ]
  for (const [x, y, z] of wheels) {
    const w = new THREE.Mesh(wheelGeo, dark)
    w.rotation.z = Math.PI / 2
    w.position.set(x, y, z)
    g.add(w)
    const rim = new THREE.Mesh(rimGeo, rimMat)
    rim.rotation.z = Math.PI / 2
    rim.position.set(x, y, z)
    g.add(rim)
  }

  return g
}
