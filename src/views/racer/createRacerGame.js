import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { loadPropLibrary, pickProp, placeProp } from './propModels.js'

const LAP_TARGET = 3
const TRACK_WIDTH = 12
const TRACK_SAMPLES = 900
const SECTOR_COUNT = 32

const MAX_SPEED = 21
const ACCEL = 16
const BRAKE = 26
const DRAG = 8
const STEER_RATE = 1.58
const STEER_RESPONSE = 6.4
const STEER_RETURN = 9.2
const BOOST_ACCEL = 24
const BOOST_MAX_SPEED = 33
const NITRO_DRAIN = 0.36
const NITRO_RECHARGE = 0.18
const BASE_FOV = 62
const BOOST_FOV = 72
/** 车体半宽（SU7 实车约 1.97m），用于路缘碰撞留白 */
const CAR_HALF_WIDTH = 0.98
/**
 * 2024 Xiaomi SU7 Max
 * 作者 Ddiaz Design，许可 CC-BY-NC-SA-4.0（非商用）
 * https://sketchfab.com/3d-models/2024-xiaomi-su7-max-db30dd1e254243b4ba002c6ce65df052
 */
const SU7_MODEL_URL = `${import.meta.env.BASE_URL}models/su7.glb`
/** 场景楼宇、店铺、人物和道具使用 Kenney CC0 模型 https://kenney.nl */
const SU7_TARGET_LENGTH = 4.9
/** 车体离地高度（轮毂半径） */
const CAR_GROUND_Y = 0
/** 沿赛道搜索最近点的窗口（避免闭环误匹配到远处路段） */
const TRACK_SEARCH_RADIUS = 180

/**
 * 闭合赛道：城市左右弯 → 出海 → 沿海 → 回到城市。
 * heading 0 朝 +Z，正角度为右转。
 */
const TRACK_START = { x: 0, z: -150, heading: 0 }
const TRACK_SEGMENTS = [
  { go: 56, zone: 'city' },
  { turn: -34, r: 42, zone: 'city' },
  { go: 40, zone: 'city' },
  { turn: 48, r: 42, zone: 'city' },
  { go: 40, zone: 'city' },
  { turn: -48, r: 42, zone: 'city' },
  { go: 40, zone: 'city' },
  { turn: 34, r: 42, zone: 'city' },
  { go: 48, zone: 'city' },
  { turn: 90, r: 58, zone: 'out' },
  { go: 301.3, zone: 'out' },
  { turn: 90, r: 58, zone: 'coast' },
  { go: 380, zone: 'coast' },
  { turn: 90, r: 58, zone: 'back' },
  { go: 240, zone: 'back' },
  { turn: 90, r: 58, zone: 'city' },
  { go: 56.6, zone: 'city' },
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
  const sunPos = buildDaySky(scene)

  const camera = new THREE.PerspectiveCamera(
    BASE_FOV,
    window.innerWidth / window.innerHeight,
    0.1,
    1600,
  )
  camera.position.set(
    startPos.x - Math.sin(startYaw) * 11,
    4.2,
    startPos.z - Math.cos(startYaw) * 11,
  )
  camera.lookAt(
    startPos.x + Math.sin(startYaw) * 16,
    startPos.y + 2.6,
    startPos.z + Math.cos(startYaw) * 16,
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

  scene.add(new THREE.HemisphereLight(0xb9dcff, 0x8aa06a, 0.95))
  scene.add(new THREE.AmbientLight(0xfff4dc, 0.38))
  const sunLight = new THREE.DirectionalLight(0xfff1c8, 1.55)
  sunLight.position.copy(sunPos)
  scene.add(sunLight)
  const fillLight = new THREE.DirectionalLight(0xc5dcff, 0.42)
  fillLight.position.set(-40, 36, 50)
  scene.add(fillLight)

  buildEnvironment(scene, track)
  const propsRoot = new THREE.Group()
  scene.add(propsRoot)
  mountSceneProps(propsRoot, track, () => disposed)
  const car = new THREE.Group()
  scene.add(car)
  mountSu7(car)
  const nitroFlames = buildNitroFlames()
  car.add(nitroFlames)

  const keys = new Set()
  const touch = { up: false, down: false, left: false, right: false, boost: false }

  let playing = false
  let over = false
  let won = false
  let speed = 0
  let yaw = startYaw
  let steerInput = 0
  let lookYaw = startYaw
  let nitro = 1
  let boosting = false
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
    nitro: -1,
    boosting: false,
    playing: false,
    over: false,
    won: false,
  }

  function emitHud() {
    const s = Math.round(speed * 3.6)
    const t = Math.floor(time * 10) / 10
    const n = Math.round(nitro * 100)
    if (
      s === lastHud.speed &&
      lap === lastHud.lap &&
      t === lastHud.time &&
      n === lastHud.nitro &&
      boosting === lastHud.boosting &&
      playing === lastHud.playing &&
      over === lastHud.over &&
      won === lastHud.won
    ) {
      return
    }
    lastHud = { speed: s, lap, time: t, nitro: n, boosting, playing, over, won }
    onHud({
      speed: s,
      lap,
      laps: LAP_TARGET,
      time,
      nitro: n,
      boosting,
      playing,
      over,
      won,
    })
  }

  function resetState() {
    car.position.copy(startPos)
    car.position.y = CAR_GROUND_Y
    yaw = startYaw
    lookYaw = startYaw
    steerInput = 0
    nitro = 1
    boosting = false
    nitroFlames.visible = false
    camera.fov = BASE_FOV
    camera.updateProjectionMatrix()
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
      speed *= 0.84
      const targetYaw = Math.atan2(tangent.x, tangent.z)
      yaw = THREE.MathUtils.lerp(yaw, targetYaw, 0.08)
    } else if (absLat > driveHalf * 0.92) {
      speed *= 0.94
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
    const wantBoost =
      keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost
    const targetSteer = (left ? 1 : 0) + (right ? -1 : 0)
    const steerLambda = targetSteer === 0 ? STEER_RETURN : STEER_RESPONSE
    steerInput = THREE.MathUtils.damp(steerInput, targetSteer, steerLambda, dt)

    boosting = wantBoost && nitro > 0.02 && !brake && (throttle || speed > 1.2)
    if (throttle) speed += ACCEL * dt
    if (boosting) {
      speed += BOOST_ACCEL * dt
      nitro = Math.max(0, nitro - NITRO_DRAIN * dt)
    } else {
      nitro = Math.min(1, nitro + NITRO_RECHARGE * dt)
    }
    if (brake) speed -= BRAKE * dt

    const frame = getTrackFrame(car.position)
    const drag = frame.onRoad ? DRAG : 26
    const maxSpeed = boosting ? BOOST_MAX_SPEED : MAX_SPEED

    if (speed > 0) speed = Math.max(0, speed - drag * dt)
    else if (speed < 0) speed = Math.min(0, speed + drag * dt)
    if (!boosting && speed > MAX_SPEED) {
      speed = THREE.MathUtils.damp(speed, MAX_SPEED, 3.4, dt)
    }
    speed = THREE.MathUtils.clamp(speed, -MAX_SPEED * 0.25, maxSpeed)

    const speedAbs = Math.abs(speed)
    const lowSpeed = THREE.MathUtils.clamp(speedAbs / 5.2, 0.18, 1)
    const highSpeed = THREE.MathUtils.lerp(
      1,
      0.38,
      THREE.MathUtils.clamp((speedAbs - 9) / 14, 0, 1),
    )
    const steerFactor = lowSpeed * highSpeed
    const steerSign = speed < -0.4 ? -1 : 1
    yaw += steerInput * STEER_RATE * steerFactor * steerSign * dt

    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    car.position.addScaledVector(forward, speed * dt)

    car.rotation.y = yaw
    car.rotation.z = THREE.MathUtils.damp(
      car.rotation.z,
      -steerInput * 0.11 * steerFactor,
      9,
      dt,
    )

    let f2 = getTrackFrame(car.position, trackHint)
    resolveTrackBounds(f2, forward)
    f2 = getTrackFrame(car.position, trackHint)
    resolveStuck(dt, throttle, f2)

    car.position.y = CAR_GROUND_Y
    nitroFlames.visible = boosting
    if (boosting) {
      const pulse = 0.86 + Math.sin(time * 28) * 0.14
      nitroFlames.scale.set(pulse, pulse, 0.9 + pulse * 0.35)
    }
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
    lookYaw = THREE.MathUtils.damp(lookYaw, yaw, 8.5, dt)
    const back = new THREE.Vector3(-Math.sin(lookYaw), 0, -Math.cos(lookYaw))
    const desired = car.position
      .clone()
      .add(back.multiplyScalar(boosting ? 12.2 : 11))
      .add(new THREE.Vector3(0, 4.2, 0))
    camera.position.lerp(desired, 1 - Math.exp(-7 * dt))
    camera.lookAt(
      car.position.x + Math.sin(lookYaw) * 16,
      car.position.y + 2.6,
      car.position.z + Math.cos(lookYaw) * 16,
    )
    const targetFov = boosting ? BOOST_FOV : BASE_FOV
    const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 6, dt)
    if (Math.abs(nextFov - camera.fov) > 0.01) {
      camera.fov = nextFov
      camera.updateProjectionMatrix()
    }
  }

  function onKeyDown(e) {
    keys.add(e.code)
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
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

/** 圆弧赛道段，角度在 XZ 平面 */
class ArcCurve3 extends THREE.Curve {
  constructor(cx, cz, radius, a0, a1) {
    super()
    this.cx = cx
    this.cz = cz
    this.radius = radius
    this.a0 = a0
    this.a1 = a1
  }

  getPoint(t, optionalTarget = new THREE.Vector3()) {
    const a = this.a0 + (this.a1 - this.a0) * t
    return optionalTarget.set(
      this.cx + Math.cos(a) * this.radius,
      0,
      this.cz + Math.sin(a) * this.radius,
    )
  }
}

function buildTrackCurve() {
  const path = new THREE.CurvePath()
  const marks = []
  let x = TRACK_START.x
  let z = TRACK_START.z
  let h = TRACK_START.heading
  let dist = 0

  for (const cmd of TRACK_SEGMENTS) {
    if (cmd.go) {
      const x2 = x + Math.sin(h) * cmd.go
      const z2 = z + Math.cos(h) * cmd.go
      path.add(new THREE.LineCurve3(new THREE.Vector3(x, 0, z), new THREE.Vector3(x2, 0, z2)))
      dist += cmd.go
      x = x2
      z = z2
    } else {
      const sign = Math.sign(cmd.turn)
      const delta = (Math.abs(cmd.turn) * Math.PI) / 180
      const r = cmd.r
      const cx = x + sign * Math.cos(h) * r
      const cz = z + sign * -Math.sin(h) * r
      const a0 = Math.atan2(z - cz, x - cx)
      h += sign * delta
      const ex = cx - sign * Math.cos(h) * r
      const ez = cz - sign * -Math.sin(h) * r
      let sweep = Math.atan2(ez - cz, ex - cx) - a0
      while (sweep <= -Math.PI) sweep += Math.PI * 2
      while (sweep > Math.PI) sweep -= Math.PI * 2
      if (Math.abs(Math.abs(sweep) - delta) > 0.25) {
        sweep = sweep > 0 ? sweep - Math.PI * 2 : sweep + Math.PI * 2
      }
      path.add(new ArcCurve3(cx, cz, r, a0, a0 + sweep))
      dist += r * delta
      x = ex
      z = ez
    }
    marks.push({ zone: cmd.zone, dist })
  }

  const length = path.getLength()
  function zoneAt(t) {
    const d = (((t % 1) + 1) % 1) * length
    for (const mark of marks) {
      if (d <= mark.dist + 1e-4) return mark.zone
    }
    return 'city'
  }

  return { curve: path, zoneAt, length }
}

/** 沿闭合曲线生成连续帧（count 个采样点，首尾无缝衔接） */
function buildTrackFrames(curve, count, zoneAt) {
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
    frames.push({ index: i, t, point, tangent, normal, zone: zoneAt(t) })
  }
  return frames
}

function frameAt(frames, index) {
  const n = frames.length
  return frames[((index % n) + n) % n]
}

function createTrackData() {
  const { curve, zoneAt } = buildTrackCurve()
  const frames = buildTrackFrames(curve, TRACK_SAMPLES, zoneAt)
  const bounds = trackBounds(frames)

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

  return { curve, frames, closestTo, startPos, startYaw, bounds }
}

function trackBounds(frames) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let cx = 0
  let cz = 0
  for (const frame of frames) {
    minX = Math.min(minX, frame.point.x)
    maxX = Math.max(maxX, frame.point.x)
    minZ = Math.min(minZ, frame.point.z)
    maxZ = Math.max(maxZ, frame.point.z)
    cx += frame.point.x
    cz += frame.point.z
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: cx / frames.length,
    cz: cz / frames.length,
  }
}

function seawardSide(frame, bounds) {
  const left = frame.point.x + frame.normal.x - bounds.cx
  const leftZ = frame.point.z + frame.normal.z - bounds.cz
  const right = frame.point.x - frame.normal.x - bounds.cx
  const rightZ = frame.point.z - frame.normal.z - bounds.cz
  return left * left + leftZ * leftZ > right * right + rightZ * rightZ ? 1 : -1
}

/** 白天：蓝天、白云和太阳 */
function buildDaySky(scene) {
  const sky = 0x7ec4f2
  scene.background = new THREE.Color(sky)
  scene.fog = new THREE.Fog(0xb7daf4, 160, 680)

  const sunPos = new THREE.Vector3(6, 56, -34)
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(9, 32, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd84a, fog: false }),
  )
  sun.position.copy(sunPos)
  scene.add(sun)
  const sunGlow = new THREE.Mesh(
    new THREE.SphereGeometry(13, 28, 28),
    new THREE.MeshBasicMaterial({
      color: 0xffe7a0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      fog: false,
    }),
  )
  sunGlow.position.copy(sunPos)
  scene.add(sunGlow)

  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false })
  const puffGeo = new THREE.SphereGeometry(1, 12, 10)
  const clouds = [
    [-32, 54, -6, 5],
    [34, 56, 10, 5.5],
    [-12, 58, 44, 5],
    [86, 66, 92, 8],
    [-82, 68, 28, 8],
    [30, 70, -56, 7],
    [136, 66, 198, 9],
    [214, 68, 154, 8],
    [304, 66, 72, 8],
    [348, 68, -28, 9],
    [318, 66, -148, 8],
    [216, 68, -228, 8],
    [86, 66, -236, 8],
    [-46, 68, -206, 8],
    [-96, 66, -76, 8],
    [164, 70, 28, 7],
  ]
  for (const [x, y, z, scale] of clouds) {
    const cloud = new THREE.Group()
    const puffs = [
      [0, 0, 0, 1],
      [1.15, 0.08, 0.15, 0.78],
      [-1.05, 0.04, -0.12, 0.72],
      [0.25, 0.38, 0.08, 0.66],
      [-0.35, 0.28, 0.22, 0.58],
    ]
    for (const [px, py, pz, s] of puffs) {
      const puff = new THREE.Mesh(puffGeo, cloudMat)
      puff.position.set(px, py, pz)
      puff.scale.setScalar(s)
      cloud.add(puff)
    }
    cloud.position.set(x, y, z)
    cloud.scale.setScalar(scale)
    scene.add(cloud)
  }

  return sunPos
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
  tex.repeat.set(96, 80)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function createWindowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#d5dde6'
  ctx.fillRect(0, 0, 128, 256)
  const cols = 4
  const rows = 10
  const cw = 128 / cols
  const ch = 256 / rows
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = Math.random() > 0.35 ? '#7fa0bc' : '#5d7f9c'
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
    new THREE.PlaneGeometry(1800, 1500),
    new THREE.MeshStandardMaterial({
      map: createPavementTexture(),
      roughness: 0.92,
      metalness: 0.04,
    }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.set(track.bounds.cx + 160, -0.06, track.bounds.cz)
  scene.add(ground)

  buildRoadMesh(scene, track.frames)
  buildCoastTerrain(scene, track)
  buildCrosswalk(scene, track.frames[0])
}

/** 先铺程序化场景，模型到位后再换成网上的轻量道具 */
function mountSceneProps(root, track, isDisposed) {
  const fallback = new THREE.Group()
  root.add(fallback)
  buildStreetLamps(fallback, track.frames)
  buildCity(fallback, track)
  buildCoastProps(fallback, track)

  loadPropLibrary().then((lib) => {
    if (isDisposed() || !lib) return
    root.remove(fallback)
    disposeObject(fallback)
    buildModeledLamps(root, track.frames, lib)
    buildModeledCity(root, track, lib)
    buildModeledCoast(root, track, lib)
  })
}

function disposeObject(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose()
    const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : []
    for (const mat of mats) {
      if (mat.map) mat.map.dispose()
      mat.dispose()
    }
  })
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
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xd5dbe3 })
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.09, 4.4, 6)
  const armGeo = new THREE.BoxGeometry(1.15, 0.07, 0.07)
  const lampGeo = new THREE.BoxGeometry(0.42, 0.1, 0.22)
  const half = TRACK_WIDTH / 2

  const lampStep = Math.max(8, Math.round(frames.length / 56))
  for (const side of [-1, 1]) {
    for (let i = 0; i < frames.length; i += lampStep) {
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
  ['水果', '#d4782a'],
  ['超市', '#2f6f4e'],
  ['烧烤', '#8a3a2a'],
  ['甜品', '#c45a7a'],
]

function spotBeside(frame, side, dist) {
  return {
    x: frame.point.x + frame.normal.x * side * dist,
    z: frame.point.z + frame.normal.z * side * dist,
    yaw: Math.atan2(-side * frame.normal.x, -side * frame.normal.z),
  }
}

function shoreWeight(frame, bounds) {
  if (frame.zone === 'coast') return 1
  if (frame.zone !== 'out' && frame.zone !== 'back') return 0
  return THREE.MathUtils.clamp((frame.point.x - (bounds.maxX - 120)) / 80, 0, 1)
}

function buildCity(scene, track) {
  const frames = track.frames
  const bounds = track.bounds
  const half = TRACK_WIDTH / 2
  const windowTex = createWindowTexture()
  const towerMats = [0xf4f7fb, 0xe7eef6, 0xf7f1e6].map(
    (color) =>
      new THREE.MeshStandardMaterial({
        color,
        map: windowTex,
        roughness: 0.68,
        metalness: 0.08,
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
    { dist: 16.5, along: 6.6, depth: 5.8, h0: 8, h1: 26, step: 16.4 },
    { dist: 25.0, along: 7.8, depth: 6.6, h0: 14, h1: 40, step: 11.2 },
    { dist: 34.2, along: 8.6, depth: 7.2, h0: 18, h1: 56, step: 12.4 },
    { dist: 44.0, along: 9.4, depth: 8.0, h0: 24, h1: 72, step: 13.6 },
  ]
  for (let ring = 0; ring < rings.length; ring++) {
    const { dist, along, depth, h0, h1, step } = rings[ring]
    for (const side of [-1, 1]) {
      let traveled = 0
      let nextAt = ring === 0 ? 0 : rings[0].step * 0.5 + ring * 0.6
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i]
        const shore = shoreWeight(f, bounds)
        const skip = (shore > 0.15 && side === seawardSide(f, bounds)) || (shore > 0.55 && ring > 0)
        if (!skip && traveled + 0.01 >= nextAt) {
          const wobble = Math.abs(Math.sin(i * 0.73 + side * 1.9 + ring * 2.4))
          const spike = Math.abs(Math.sin(i * 0.19 + side * 0.6 + ring))
          const height = Math.max(8, Math.round((h0 + wobble * (h1 - h0) * 0.72 + spike * (h1 - h0) * 0.38) / 2) * 2)
          const spot = spotBeside(f, side, dist)
          const tower = new THREE.Mesh(towerBox(along, height, depth), towerMats[(i + ring) % towerMats.length])
          tower.position.set(spot.x, height / 2, spot.z)
          tower.rotation.y = spot.yaw
          scene.add(tower)
          nextAt += step
        }
        const next = frames[(i + 1) % frames.length]
        traveled += f.point.distanceTo(next.point)
      }
    }
  }

  const scale = frames.length / 320
  const shopStep = Math.max(8, Math.round(5.5 * scale))
  for (let i = 6; i < frames.length; i += shopStep) {
    for (const side of [-1, 1]) {
      const f = frames[i]
      if (shoreWeight(f, bounds) > 0.35) continue
      const kind = (i + (side > 0 ? 3 : 0)) % SHOPS.length
      const spot = spotBeside(f, side, half + 6.2)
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

  const personStep = Math.round(7 * scale)
  for (let i = 2; i < frames.length; i += personStep) {
    const side = i % (personStep * 2) === 2 ? 1 : -1
    const f = frames[i]
    if (shoreWeight(f, bounds) > 0.45 && side === seawardSide(f, bounds)) continue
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

    if (i % (personStep * 2) === 2) {
      const petSpot = spotBeside(f, side, half + 3.15)
      const pet = new THREE.Group()
      const isCat = i % (personStep * 4) === 2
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

function shoreRuns(frames, bounds) {
  const runs = []
  let run = []
  for (const frame of frames) {
    if (shoreWeight(frame, bounds) > 0.2) run.push(frame)
    else if (run.length) {
      runs.push(run)
      run = []
    }
  }
  if (run.length) runs.push(run)
  if (
    runs.length > 1 &&
    shoreWeight(frames[0], bounds) > 0.2 &&
    shoreWeight(frames[frames.length - 1], bounds) > 0.2
  ) {
    runs[0] = runs.pop().concat(runs[0])
  }
  return runs
}

function addShoreRibbon(scene, run, bounds, inner, outer, y, material) {
  if (run.length < 2) return
  const positions = []
  const indices = []
  for (let i = 0; i < run.length; i++) {
    const frame = run[i]
    const side = seawardSide(frame, bounds)
    const near = frame.point.clone().addScaledVector(frame.normal, side * inner)
    const far = frame.point.clone().addScaledVector(frame.normal, side * outer)
    near.y = y
    far.y = y
    positions.push(near.x, near.y, near.z, far.x, far.y, far.z)
  }
  for (let i = 0; i < run.length - 1; i++) {
    const a = i * 2
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  scene.add(new THREE.Mesh(geo, material))
}

function beachSpot(frame, bounds, dist, along = 0) {
  const side = seawardSide(frame, bounds)
  return {
    x: frame.point.x + frame.normal.x * side * dist + frame.tangent.x * along,
    z: frame.point.z + frame.normal.z * side * dist + frame.tangent.z * along,
    yaw: Math.atan2(frame.tangent.x, frame.tangent.z),
    side,
  }
}

function buildPalm(scene, x, z, yaw, mats, scale = 1) {
  const palm = new THREE.Group()
  const trunk = new THREE.Mesh(mats.trunkGeo, mats.trunk)
  trunk.position.y = 2.1
  trunk.rotation.z = 0.08
  palm.add(trunk)
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(mats.leafGeo, mats.leaf)
    leaf.position.set(0, 4.2, 0.85)
    leaf.rotation.y = (i / 7) * Math.PI * 2
    leaf.rotation.x = -0.62
    palm.add(leaf)
  }
  palm.position.set(x, 0, z)
  palm.rotation.y = yaw
  palm.scale.setScalar(scale)
  scene.add(palm)
}

function buildBeachPerson(scene, x, z, yaw, mats, look) {
  const person = new THREE.Group()
  const body = new THREE.Mesh(mats.bodyGeo, look.cloth)
  body.position.y = look.sit ? 0.72 : 1.15
  body.scale.y = look.sit ? 0.72 : 1
  const head = new THREE.Mesh(mats.headGeo, mats.skin)
  head.position.y = look.sit ? 1.28 : 1.95
  person.add(body, head)
  person.position.set(x, 0, z)
  person.rotation.y = yaw
  person.scale.setScalar(1.35)
  scene.add(person)
}

function buildUmbrella(scene, x, z, yaw, mats, colorMat) {
  const umbrella = new THREE.Group()
  const pole = new THREE.Mesh(mats.poleGeo, mats.pole)
  pole.position.y = 1.15
  const canopy = new THREE.Mesh(mats.canopyGeo, colorMat)
  canopy.position.y = 2.28
  umbrella.add(pole, canopy)
  umbrella.position.set(x, 0, z)
  umbrella.rotation.y = yaw
  umbrella.rotation.z = 0.08
  scene.add(umbrella)
}

function buildSwimRing(scene, x, z, y, mats, colorMat) {
  const ring = new THREE.Mesh(mats.ringGeo, colorMat)
  ring.rotation.x = Math.PI / 2
  ring.position.set(x, y, z)
  scene.add(ring)
}

function buildBall(scene, x, z, y, geo, mat) {
  const ball = new THREE.Mesh(geo, mat)
  ball.position.set(x, y, z)
  scene.add(ball)
}

function buildTennisCourt(scene, x, z, yaw, mats) {
  const court = new THREE.Group()
  const base = new THREE.Mesh(mats.courtGeo, mats.court)
  base.rotation.x = -Math.PI / 2
  base.position.y = 0.03
  court.add(base)
  const line = (w, d, px, pz) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), mats.line)
    mesh.position.set(px, 0.05, pz)
    court.add(mesh)
  }
  line(6.0, 0.1, 0, 4.9)
  line(6.0, 0.1, 0, -4.9)
  line(0.1, 9.8, 2.9, 0)
  line(0.1, 9.8, -2.9, 0)
  line(0.08, 9.8, 0, 0)
  const net = new THREE.Mesh(mats.netGeo, mats.net)
  net.position.y = 0.55
  court.add(net)
  const postL = new THREE.Mesh(mats.postGeo, mats.pole)
  postL.position.set(-3.15, 0.55, 0)
  const postR = postL.clone()
  postR.position.x = 3.15
  court.add(postL, postR)
  court.position.set(x, 0, z)
  court.rotation.y = yaw
  scene.add(court)
}

function buildSoccerGoal(scene, x, z, yaw, mats) {
  const goal = new THREE.Group()
  const bar = new THREE.Mesh(mats.goalBarGeo, mats.goal)
  bar.position.y = 1.7
  const left = new THREE.Mesh(mats.goalPostGeo, mats.goal)
  left.position.set(-1.5, 0.85, 0)
  const right = left.clone()
  right.position.x = 1.5
  goal.add(bar, left, right)
  goal.position.set(x, 0, z)
  goal.rotation.y = yaw
  scene.add(goal)
}

function createSoccerTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f4f4f4'
  ctx.fillRect(0, 0, 64, 64)
  ctx.fillStyle = '#1a1a1a'
  ctx.beginPath()
  ctx.arc(32, 32, 10, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(12, 18, 7, 0, Math.PI * 2)
  ctx.arc(52, 20, 7, 0, Math.PI * 2)
  ctx.arc(18, 50, 7, 0, Math.PI * 2)
  ctx.arc(48, 48, 7, 0, Math.PI * 2)
  ctx.fill()
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function buildCoastTerrain(scene, track) {
  const { frames, bounds } = track
  const half = TRACK_WIDTH / 2
  const sand = new THREE.MeshBasicMaterial({ color: 0xcbb892, side: THREE.DoubleSide })
  const shallow = new THREE.MeshBasicMaterial({ color: 0x3eafd0, side: THREE.DoubleSide })
  const deep = new THREE.MeshBasicMaterial({ color: 0x1d86b5, side: THREE.DoubleSide })

  for (const run of shoreRuns(frames, bounds)) {
    addShoreRibbon(scene, run, bounds, half + 3.5, half + 26, 0.01, sand)
    addShoreRibbon(scene, run, bounds, half + 26, half + 46, -0.01, shallow)
    addShoreRibbon(scene, run, bounds, half + 46, half + 210, -0.03, deep)
  }

  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(820, 980),
    new THREE.MeshBasicMaterial({ color: 0x1878a8 }),
  )
  ocean.rotation.x = -Math.PI / 2
  ocean.position.set(bounds.maxX + 458, -0.05, bounds.cz)
  scene.add(ocean)
}

function buildCoastProps(scene, track) {
  const { frames, bounds } = track
  const half = TRACK_WIDTH / 2
  const palmMats = {
    trunk: new THREE.MeshStandardMaterial({ color: 0x7a5632, roughness: 0.86 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x3d8a48, roughness: 0.7 }),
    trunkGeo: new THREE.CylinderGeometry(0.16, 0.26, 4.2, 6),
    leafGeo: new THREE.BoxGeometry(0.34, 0.07, 2.6),
  }
  const personMats = {
    bodyGeo: new THREE.CapsuleGeometry(0.26, 0.78, 2, 6),
    headGeo: new THREE.SphereGeometry(0.23, 8, 6),
    skin: new THREE.MeshStandardMaterial({ color: 0xe0b090, roughness: 0.7 }),
  }
  const swimClothes = [0xff6b6b, 0xffd166, 0x4ecdc4, 0xf7f1e3, 0x5b8def, 0xff8fab, 0x7bd389].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75 }),
  )
  const umbrellaMats = [0xff5a5a, 0xffd166, 0x4dabf7, 0xff8fab, 0xffffff, 0x51cf66].map(
    (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  )
  const ringMats = [0xff6b6b, 0xffd43b, 0x4dabf7, 0xff8fab, 0xffffff].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  )
  const propMats = {
    pole: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }),
    poleGeo: new THREE.CylinderGeometry(0.04, 0.05, 2.3, 6),
    canopyGeo: new THREE.ConeGeometry(1.85, 0.7, 10),
    ringGeo: new THREE.TorusGeometry(0.62, 0.18, 8, 16),
    courtGeo: new THREE.PlaneGeometry(6.2, 10.2),
    court: new THREE.MeshBasicMaterial({ color: 0x3d9a58 }),
    line: new THREE.MeshBasicMaterial({ color: 0xf4f7fb }),
    net: new THREE.MeshBasicMaterial({ color: 0xdfe7ef, transparent: true, opacity: 0.72 }),
    netGeo: new THREE.BoxGeometry(6.1, 0.95, 0.05),
    postGeo: new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6),
    goal: new THREE.MeshBasicMaterial({ color: 0xf5f7fa }),
    goalBarGeo: new THREE.BoxGeometry(3.1, 0.08, 0.08),
    goalPostGeo: new THREE.BoxGeometry(0.08, 1.7, 0.08),
    soccerGeo: new THREE.SphereGeometry(0.38, 10, 8),
    soccer: new THREE.MeshBasicMaterial({ map: createSoccerTexture() }),
    tennisGeo: new THREE.SphereGeometry(0.2, 8, 6),
    tennis: new THREE.MeshBasicMaterial({ color: 0xd6f25c }),
    towelGeo: new THREE.PlaneGeometry(1.5, 0.7),
  }
  const towelMats = [0xff6b6b, 0x4dabf7, 0xffd166, 0xffffff].map(
    (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  )

  const palmStep = Math.max(5, Math.round(frames.length / 140))
  for (let i = 0; i < frames.length; i += palmStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.4) continue
    const near = beachSpot(frame, bounds, half + 8.5, (i % 3) * 0.4)
    const far = beachSpot(frame, bounds, half + 18.5, ((i + 2) % 4) * 0.5)
    buildPalm(scene, near.x, near.z, near.yaw + i * 0.2, palmMats, 0.92 + (i % 4) * 0.06)
    if (i % (palmStep * 2) === 0) {
      buildPalm(scene, far.x, far.z, far.yaw - 0.4, palmMats, 1.05)
    }
  }

  const personStep = Math.max(3, Math.round(frames.length / 200))
  for (let i = 1; i < frames.length; i += personStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.42) continue
    const dist = half + 7.2 + (i % 5) * 2.1
    const spot = beachSpot(frame, bounds, dist, ((i % 3) - 1) * 0.8)
    buildBeachPerson(scene, spot.x, spot.z, spot.yaw + (i % 2 === 0 ? 0.6 : -0.8), personMats, {
      cloth: swimClothes[i % swimClothes.length],
      sit: i % 3 === 0,
    })
    if (i % (personStep * 2) === 1) {
      const buddy = beachSpot(frame, bounds, dist + 1.3, 1.1)
      buildBeachPerson(scene, buddy.x, buddy.z, buddy.yaw + 1.2, personMats, {
        cloth: swimClothes[(i + 3) % swimClothes.length],
        sit: false,
      })
    }
  }

  const umbrellaStep = Math.max(5, Math.round(frames.length / 120))
  for (let i = 3; i < frames.length; i += umbrellaStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.48) continue
    const spot = beachSpot(frame, bounds, half + 11 + (i % 3) * 2.4, 0.4)
    buildUmbrella(scene, spot.x, spot.z, spot.yaw, propMats, umbrellaMats[i % umbrellaMats.length])
    const towel = new THREE.Mesh(propMats.towelGeo, towelMats[i % towelMats.length])
    towel.rotation.x = -Math.PI / 2
    towel.rotation.z = spot.yaw
    towel.position.set(spot.x + frame.tangent.x * 1.3, 0.04, spot.z + frame.tangent.z * 1.3)
    scene.add(towel)
  }

  const ringStep = Math.max(6, Math.round(frames.length / 100))
  for (let i = 2; i < frames.length; i += ringStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.5) continue
    const onSand = beachSpot(frame, bounds, half + 16 + (i % 3), 0.6)
    buildSwimRing(scene, onSand.x, onSand.z, 0.16, propMats, ringMats[i % ringMats.length])
    if (i % (ringStep * 2) === 2) {
      const inWater = beachSpot(frame, bounds, half + 30 + (i % 4), -0.8)
      buildSwimRing(scene, inWater.x, inWater.z, 0.12, propMats, ringMats[(i + 2) % ringMats.length])
    }
  }

  const tennisStep = Math.max(24, Math.round(frames.length / 14))
  for (let i = 12; i < frames.length; i += tennisStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.85) continue
    const spot = beachSpot(frame, bounds, half + 13.8)
    buildTennisCourt(scene, spot.x, spot.z, spot.yaw, propMats)
    const ballA = beachSpot(frame, bounds, half + 12.2, 2.4)
    const ballB = beachSpot(frame, bounds, half + 16.8, -2.1)
    buildBall(scene, ballA.x, ballA.z, 0.14, propMats.tennisGeo, propMats.tennis)
    buildBall(scene, ballB.x, ballB.z, 0.14, propMats.tennisGeo, propMats.tennis)
    const p1 = beachSpot(frame, bounds, half + 11.2, 3.2)
    const p2 = beachSpot(frame, bounds, half + 17.6, -3.1)
    buildBeachPerson(scene, p1.x, p1.z, p1.yaw, personMats, {
      cloth: swimClothes[i % swimClothes.length],
      sit: false,
    })
    buildBeachPerson(scene, p2.x, p2.z, p2.yaw + Math.PI, personMats, {
      cloth: swimClothes[(i + 2) % swimClothes.length],
      sit: false,
    })
  }

  const soccerStep = Math.max(16, Math.round(frames.length / 28))
  for (let i = 8; i < frames.length; i += soccerStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.8) continue
    const ball = beachSpot(frame, bounds, half + 10.8, 1.6)
    buildBall(scene, ball.x, ball.z, 0.4, propMats.soccerGeo, propMats.soccer)
    const ballB = beachSpot(frame, bounds, half + 15.2, -1.4)
    buildBall(scene, ballB.x, ballB.z, 0.4, propMats.soccerGeo, propMats.soccer)
    if (i % (soccerStep * 2) === 8) {
      const goal = beachSpot(frame, bounds, half + 19.2, 0)
      buildSoccerGoal(scene, goal.x, goal.z, goal.yaw + Math.PI / 2, propMats)
    }
    const kicker = beachSpot(frame, bounds, half + 12.2, 0.4)
    buildBeachPerson(scene, kicker.x, kicker.z, kicker.yaw + 0.4, personMats, {
      cloth: swimClothes[(i + 1) % swimClothes.length],
      sit: false,
    })
  }
}

function buildModeledLamps(root, frames, lib) {
  if (!lib.lamps.length) {
    buildStreetLamps(root, frames)
    return
  }
  const half = TRACK_WIDTH / 2
  const lampStep = Math.max(8, Math.round(frames.length / 56))
  for (const side of [-1, 1]) {
    for (let i = 0; i < frames.length; i += lampStep) {
      const f = frames[i]
      const dist = half + 2.6
      const lamp = placeProp(root, pickProp(lib.lamps, i + (side > 0 ? 2 : 0)), {
        x: f.point.x + f.normal.x * side * dist,
        z: f.point.z + f.normal.z * side * dist,
        yaw: Math.atan2(-side * f.normal.x, -side * f.normal.z),
        height: 5.4,
      })
      if (lamp) lamp.rotation.y += side > 0 ? 0 : Math.PI
    }
  }
}

function buildModeledCity(root, track, lib) {
  const frames = track.frames
  const bounds = track.bounds
  const half = TRACK_WIDTH / 2
  const signMats = SHOPS.map(([label, bg]) => new THREE.MeshBasicMaterial({ map: createSignTexture(label, bg) }))
  const rings = [
    { dist: 16.5, along: 6.6, depth: 5.8, h0: 8, h1: 22, step: 16.4, pool: [...lib.shops, ...lib.low] },
    { dist: 25.0, along: 7.8, depth: 6.6, h0: 14, h1: 34, step: 11.2, pool: lib.mid.length ? lib.mid : lib.shops },
    { dist: 34.2, along: 8.6, depth: 7.2, h0: 18, h1: 46, step: 12.4, pool: lib.tall.length ? lib.tall : lib.mid },
    { dist: 44.0, along: 9.4, depth: 8.0, h0: 24, h1: 62, step: 13.6, pool: lib.tall.length ? lib.tall : lib.mid },
  ]

  for (let ring = 0; ring < rings.length; ring++) {
    const { dist, along, depth, h0, h1, step, pool } = rings[ring]
    if (!pool.length) continue
    for (const side of [-1, 1]) {
      let traveled = 0
      let nextAt = ring === 0 ? 0 : rings[0].step * 0.5 + ring * 0.6
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i]
        const shore = shoreWeight(f, bounds)
        const skip = (shore > 0.15 && side === seawardSide(f, bounds)) || (shore > 0.55 && ring > 0)
        if (!skip && traveled + 0.01 >= nextAt) {
          const wobble = Math.abs(Math.sin(i * 0.73 + side * 1.9 + ring * 2.4))
          const spike = Math.abs(Math.sin(i * 0.19 + side * 0.6 + ring))
          const height = Math.max(8, Math.round((h0 + wobble * (h1 - h0) * 0.72 + spike * (h1 - h0) * 0.38) / 2) * 2)
          const spot = spotBeside(f, side, dist)
          placeProp(root, pickProp(pool, i * 3 + ring * 11 + (side > 0 ? 5 : 0)), {
            x: spot.x,
            z: spot.z,
            yaw: spot.yaw,
            height,
            maxSpan: Math.max(along, depth) * 1.15,
          })
          nextAt += step
        }
        const next = frames[(i + 1) % frames.length]
        traveled += f.point.distanceTo(next.point)
      }
    }
  }

  const scale = frames.length / 320
  const shopStep = Math.max(8, Math.round(5.5 * scale))
  for (let i = 6; i < frames.length; i += shopStep) {
    for (const side of [-1, 1]) {
      const f = frames[i]
      if (shoreWeight(f, bounds) > 0.35) continue
      const kind = (i + (side > 0 ? 3 : 0)) % SHOPS.length
      const spot = spotBeside(f, side, half + 6.2)
      const shop = new THREE.Group()
      const body = pickProp(lib.shops.length ? lib.shops : lib.low, kind + i)
      placeProp(shop, body, { height: 4.6 + (kind % 3) * 0.35, maxSpan: 5.1, yaw: 0 })
      if (lib.awnings.length) {
        placeProp(shop, pickProp(lib.awnings, kind), {
          y: 0,
          z: 2.15,
          height: 2.3,
          maxSpan: 4.4,
        })
      }
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.85), signMats[kind])
      sign.position.set(0, 2.7, 2.35)
      shop.add(sign)
      if (lib.market.length && kind % 2 === 0) {
        placeProp(shop, pickProp(lib.market, kind), {
          x: 1.7,
          z: 2.4,
          height: 1.15,
          maxSpan: 1.4,
        })
      }
      shop.position.set(spot.x, 0, spot.z)
      shop.rotation.y = spot.yaw
      root.add(shop)
    }
  }

  const personStep = Math.round(7 * scale)
  for (let i = 2; i < frames.length; i += personStep) {
    const side = i % (personStep * 2) === 2 ? 1 : -1
    const f = frames[i]
    if (shoreWeight(f, bounds) > 0.45 && side === seawardSide(f, bounds)) continue
    const spot = spotBeside(f, side, half + 2.35)
    if (lib.people.length) {
      placeProp(root, pickProp(lib.people, i), {
        x: spot.x,
        z: spot.z,
        yaw: spot.yaw,
        height: 1.72,
      })
    }
    if (i % (personStep * 2) === 2 && lib.pets.length) {
      const petSpot = spotBeside(f, side, half + 3.15)
      placeProp(root, pickProp(lib.pets, i), {
        x: petSpot.x,
        z: petSpot.z,
        yaw: petSpot.yaw + Math.PI / 2,
        height: 0.62,
      })
    }
    if (i % (personStep * 3) === 2 && lib.street.length) {
      const deco = spotBeside(f, side, half + 4.4)
      placeProp(root, pickProp(lib.street, i), {
        x: deco.x,
        z: deco.z,
        yaw: deco.yaw,
        height: 0.9,
        maxSpan: 1.8,
      })
    }
    if (i % (personStep * 4) === 2 && lib.trees.length && shoreWeight(f, bounds) < 0.2) {
      const tree = spotBeside(f, side, half + 9.4)
      placeProp(root, pickProp(lib.trees, i), {
        x: tree.x,
        z: tree.z,
        yaw: tree.yaw,
        height: 4.8 + (i % 3) * 0.4,
      })
    }
  }
}

function buildModeledCoast(root, track, lib) {
  const { frames, bounds } = track
  const half = TRACK_WIDTH / 2
  const towelMats = [0xff6b6b, 0x4dabf7, 0xffd166, 0xffffff].map(
    (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  )
  const towelGeo = new THREE.PlaneGeometry(1.5, 0.7)
  const ringMats = [0xff6b6b, 0xffd43b, 0x4dabf7, 0xff8fab, 0xffffff].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  )
  const ringGeo = new THREE.TorusGeometry(0.62, 0.18, 8, 16)
  const propMats = {
    pole: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 }),
    courtGeo: new THREE.PlaneGeometry(6.2, 10.2),
    court: new THREE.MeshBasicMaterial({ color: 0x3d9a58 }),
    line: new THREE.MeshBasicMaterial({ color: 0xf4f7fb }),
    net: new THREE.MeshBasicMaterial({ color: 0xdfe7ef, transparent: true, opacity: 0.72 }),
    netGeo: new THREE.BoxGeometry(6.1, 0.95, 0.05),
    postGeo: new THREE.CylinderGeometry(0.05, 0.05, 1.1, 6),
    goal: new THREE.MeshBasicMaterial({ color: 0xf5f7fa }),
    goalBarGeo: new THREE.BoxGeometry(3.1, 0.08, 0.08),
    goalPostGeo: new THREE.BoxGeometry(0.08, 1.7, 0.08),
    soccerGeo: new THREE.SphereGeometry(0.38, 10, 8),
    soccer: new THREE.MeshBasicMaterial({ map: createSoccerTexture() }),
    tennisGeo: new THREE.SphereGeometry(0.2, 8, 6),
    tennis: new THREE.MeshBasicMaterial({ color: 0xd6f25c }),
  }

  const palmStep = Math.max(5, Math.round(frames.length / 140))
  for (let i = 0; i < frames.length; i += palmStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.4) continue
    const near = beachSpot(frame, bounds, half + 8.5, (i % 3) * 0.4)
    const far = beachSpot(frame, bounds, half + 18.5, ((i + 2) % 4) * 0.5)
    if (lib.palms.length) {
      placeProp(root, pickProp(lib.palms, i), {
        x: near.x,
        z: near.z,
        yaw: near.yaw + i * 0.2,
        height: 6.4 + (i % 4) * 0.35,
      })
      if (i % (palmStep * 2) === 0) {
        placeProp(root, pickProp(lib.palms, i + 3), {
          x: far.x,
          z: far.z,
          yaw: far.yaw - 0.4,
          height: 7.2,
        })
      }
    }
    if (lib.bushes.length && i % (palmStep * 2) === 0) {
      const bush = beachSpot(frame, bounds, half + 6.4, 1.2)
      placeProp(root, pickProp(lib.bushes, i), {
        x: bush.x,
        z: bush.z,
        yaw: bush.yaw,
        height: 1.1,
      })
    }
  }

  const personStep = Math.max(3, Math.round(frames.length / 200))
  for (let i = 1; i < frames.length; i += personStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.42) continue
    const dist = half + 7.2 + (i % 5) * 2.1
    const spot = beachSpot(frame, bounds, dist, ((i % 3) - 1) * 0.8)
    if (lib.people.length) {
      placeProp(root, pickProp(lib.people, i + 4), {
        x: spot.x,
        z: spot.z,
        yaw: spot.yaw + (i % 2 === 0 ? 0.6 : -0.8),
        height: 1.78,
        pose: i % 3 === 0 ? 'sit' : 'idle',
      })
    }
    if (i % (personStep * 2) === 1 && lib.people.length) {
      const buddy = beachSpot(frame, bounds, dist + 1.3, 1.1)
      placeProp(root, pickProp(lib.people, i + 9), {
        x: buddy.x,
        z: buddy.z,
        yaw: buddy.yaw + 1.2,
        height: 1.74,
      })
    }
    if (lib.crabs.length && i % (personStep * 3) === 1) {
      const crab = beachSpot(frame, bounds, dist + 2.2, -1.1)
      placeProp(root, lib.crabs[0], { x: crab.x, z: crab.z, yaw: crab.yaw, height: 0.38 })
    }
  }

  const umbrellaStep = Math.max(5, Math.round(frames.length / 120))
  for (let i = 3; i < frames.length; i += umbrellaStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.48) continue
    const spot = beachSpot(frame, bounds, half + 11 + (i % 3) * 2.4, 0.4)
    if (lib.parasols.length) {
      placeProp(root, pickProp(lib.parasols, i), {
        x: spot.x,
        z: spot.z,
        yaw: spot.yaw,
        height: 2.7,
      })
    }
    if (lib.lounge.length) {
      placeProp(root, pickProp(lib.lounge, i), {
        x: spot.x + frame.tangent.x * 1.15,
        z: spot.z + frame.tangent.z * 1.15,
        yaw: spot.yaw + 0.4,
        height: 0.72,
      })
    }
    const towel = new THREE.Mesh(towelGeo, towelMats[i % towelMats.length])
    towel.rotation.x = -Math.PI / 2
    towel.rotation.z = spot.yaw
    towel.position.set(spot.x + frame.tangent.x * 1.3, 0.04, spot.z + frame.tangent.z * 1.3)
    root.add(towel)
  }

  const ringStep = Math.max(6, Math.round(frames.length / 100))
  for (let i = 2; i < frames.length; i += ringStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.5) continue
    const onSand = beachSpot(frame, bounds, half + 16 + (i % 3), 0.6)
    const ring = new THREE.Mesh(ringGeo, ringMats[i % ringMats.length])
    ring.rotation.x = Math.PI / 2
    ring.position.set(onSand.x, 0.16, onSand.z)
    root.add(ring)
    if (i % (ringStep * 2) === 2) {
      const inWater = beachSpot(frame, bounds, half + 30 + (i % 4), -0.8)
      const waterRing = new THREE.Mesh(ringGeo, ringMats[(i + 2) % ringMats.length])
      waterRing.rotation.x = Math.PI / 2
      waterRing.position.set(inWater.x, 0.12, inWater.z)
      root.add(waterRing)
      if (lib.buoys.length) {
        const buoy = beachSpot(frame, bounds, half + 36, 1.4)
        placeProp(root, pickProp(lib.buoys, i), {
          x: buoy.x,
          y: 0.02,
          z: buoy.z,
          yaw: buoy.yaw,
          height: 1.4,
        })
      }
    }
  }

  const boatStep = Math.max(18, Math.round(frames.length / 22))
  for (let i = 5; i < frames.length; i += boatStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.7 || !lib.boats.length) continue
    const boat = beachSpot(frame, bounds, half + 42 + (i % 3) * 4, 0)
    placeProp(root, pickProp(lib.boats, i), {
      x: boat.x,
      y: 0.02,
      z: boat.z,
      yaw: boat.yaw + 0.5,
      height: 3.4 + (i % 3) * 0.4,
      maxSpan: 8,
    })
  }

  const tennisStep = Math.max(24, Math.round(frames.length / 14))
  for (let i = 12; i < frames.length; i += tennisStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.85) continue
    const spot = beachSpot(frame, bounds, half + 13.8)
    buildTennisCourt(root, spot.x, spot.z, spot.yaw, propMats)
    const ballA = beachSpot(frame, bounds, half + 12.2, 2.4)
    const ballB = beachSpot(frame, bounds, half + 16.8, -2.1)
    buildBall(root, ballA.x, ballA.z, 0.14, propMats.tennisGeo, propMats.tennis)
    buildBall(root, ballB.x, ballB.z, 0.14, propMats.tennisGeo, propMats.tennis)
    const p1 = beachSpot(frame, bounds, half + 11.2, 3.2)
    const p2 = beachSpot(frame, bounds, half + 17.6, -3.1)
    if (lib.people.length) {
      placeProp(root, pickProp(lib.people, i), { x: p1.x, z: p1.z, yaw: p1.yaw, height: 1.76 })
      placeProp(root, pickProp(lib.people, i + 5), { x: p2.x, z: p2.z, yaw: p2.yaw + Math.PI, height: 1.76 })
    }
  }

  const soccerStep = Math.max(16, Math.round(frames.length / 28))
  for (let i = 8; i < frames.length; i += soccerStep) {
    const frame = frames[i]
    if (shoreWeight(frame, bounds) < 0.8) continue
    const ball = beachSpot(frame, bounds, half + 10.8, 1.6)
    buildBall(root, ball.x, ball.z, 0.4, propMats.soccerGeo, propMats.soccer)
    const ballB = beachSpot(frame, bounds, half + 15.2, -1.4)
    buildBall(root, ballB.x, ballB.z, 0.4, propMats.soccerGeo, propMats.soccer)
    if (i % (soccerStep * 2) === 8) {
      const goal = beachSpot(frame, bounds, half + 19.2, 0)
      buildSoccerGoal(root, goal.x, goal.z, goal.yaw + Math.PI / 2, propMats)
    }
    const kicker = beachSpot(frame, bounds, half + 12.2, 0.4)
    if (lib.people.length) {
      placeProp(root, pickProp(lib.people, i + 2), {
        x: kicker.x,
        z: kicker.z,
        yaw: kicker.yaw + 0.4,
        height: 1.76,
      })
    }
  }
}

function buildNitroFlames() {
  const group = new THREE.Group()
  const mat = new THREE.MeshBasicMaterial({
    color: 0x7fe7ff,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  })
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff4c8,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  })
  const flameGeo = new THREE.ConeGeometry(0.13, 1.05, 8)
  const coreGeo = new THREE.ConeGeometry(0.06, 0.62, 8)
  for (const x of [-0.36, 0.36]) {
    const flame = new THREE.Mesh(flameGeo, mat)
    flame.rotation.x = -Math.PI / 2
    flame.position.set(x, 0.34, -2.28)
    const core = new THREE.Mesh(coreGeo, coreMat)
    core.rotation.x = -Math.PI / 2
    core.position.set(x, 0.34, -2.02)
    group.add(flame, core)
  }
  group.visible = false
  return group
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
