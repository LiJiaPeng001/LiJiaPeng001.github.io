import * as THREE from 'three'

const LAP_TARGET = 3
const TRACK_WIDTH = 8
const TRACK_SAMPLES = 320
const SECTOR_COUNT = 32

const MAX_SPEED = 21
const ACCEL = 16
const BRAKE = 26
const DRAG = 8
const STEER_RATE = 2.7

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
  scene.background = new THREE.Color(0x6ec5ff)
  scene.fog = new THREE.Fog(0x8fd4ff, 70, 180)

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

  scene.add(new THREE.HemisphereLight(0xdff4ff, 0x3a5a40, 0.85))
  const sun = new THREE.DirectionalLight(0xfff4dd, 1.05)
  sun.position.set(40, 60, 20)
  scene.add(sun)

  buildEnvironment(scene, track)
  const car = buildKart()
  scene.add(car)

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
    car.position.y = 0.42
    yaw = startYaw
    car.rotation.set(0, yaw, 0)
    speed = 0
    lap = 1
    time = 0
    sector = getSectorAt(startPos)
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

  function getTrackFrame(pos) {
    const frame = track.closestTo(pos)
    const onRoad = Math.abs(frame.lateral) <= TRACK_WIDTH * 0.5
    return { ...frame, onRoad }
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

    const f2 = getTrackFrame(car.position)
    const half = TRACK_WIDTH * 0.5
    if (Math.abs(f2.lateral) > half) {
      const push = f2.normal.clone().multiplyScalar(
        f2.lateral > 0 ? half - f2.lateral : -half - f2.lateral,
      )
      car.position.x += push.x
      car.position.z += push.z
      speed *= 0.58
    }

    car.position.y = 0.42
    updateProgress(car.position)
  }

  function updateCamera(dt) {
    const back = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    const desired = car.position
      .clone()
      .add(back.multiplyScalar(8.5))
      .add(new THREE.Vector3(0, 5.2, 0))
    camera.position.lerp(desired, 1 - Math.exp(-7 * dt))
    camera.lookAt(car.position.x, car.position.y + 1.4, car.position.z)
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

  function closestTo(pos) {
    const flat = new THREE.Vector3(pos.x, 0, pos.z)
    let best = {
      distSq: Infinity,
      t: 0,
      point: frames[0].point,
      tangent: frames[0].tangent,
      normal: frames[0].normal,
      lateral: 0,
    }

    for (let i = 0; i < frames.length; i++) {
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
          t: (i + u) / frames.length,
          point: proj,
          tangent,
          normal,
          lateral: offset.dot(normal),
        }
      }
    }

    return best
  }

  const startFrame = frames[0]
  const startPos = startFrame.point.clone()
  const startYaw = Math.atan2(startFrame.tangent.x, startFrame.tangent.z)

  return { curve, frames, closestTo, startPos, startYaw }
}

function buildEnvironment(scene, track) {
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(280, 280),
    new THREE.MeshStandardMaterial({ color: 0x4a9f5a, roughness: 0.95 }),
  )
  grass.rotation.x = -Math.PI / 2
  grass.position.y = -0.06
  scene.add(grass)

  buildRoadMesh(scene, track.frames)
  buildBarriers(scene, track.frames)
  buildDecor(scene, track.frames)
  buildStartLine(scene, track.frames[0])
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
      new THREE.MeshStandardMaterial({
        color: 0x2a3038,
        roughness: 0.82,
        metalness: 0.08,
        side: THREE.DoubleSide,
      }),
    ),
  )

  const kerbOutPositions = []
  const kerbOutIndices = []
  for (let i = 0; i < frames.length; i++) {
    const { point, normal } = frames[i]
    const inner = point.clone().addScaledVector(normal, half + 0.05)
    const outer = point.clone().addScaledVector(normal, half + 0.55)
    inner.y = 0.045
    outer.y = 0.045
    kerbOutPositions.push(inner.x, inner.y, inner.z, outer.x, outer.y, outer.z)
  }
  for (let i = 0; i < frames.length; i++) {
    const next = (i + 1) % frames.length
    const a = i * 2
    const b = a + 1
    const c = next * 2
    const d = c + 1
    kerbOutIndices.push(a, c, b, b, c, d)
  }
  const kerbOutGeo = new THREE.BufferGeometry()
  kerbOutGeo.setAttribute('position', new THREE.Float32BufferAttribute(kerbOutPositions, 3))
  kerbOutGeo.setIndex(kerbOutIndices)
  kerbOutGeo.computeVertexNormals()
  scene.add(
    new THREE.Mesh(
      kerbOutGeo,
      new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.75 }),
    ),
  )

  const kerbInPositions = []
  const kerbInIndices = []
  for (let i = 0; i < frames.length; i++) {
    const { point, normal } = frames[i]
    const inner = point.clone().addScaledVector(normal, -half - 0.55)
    const outer = point.clone().addScaledVector(normal, -half - 0.05)
    inner.y = 0.045
    outer.y = 0.045
    kerbInPositions.push(inner.x, inner.y, inner.z, outer.x, outer.y, outer.z)
  }
  for (let i = 0; i < frames.length; i++) {
    const next = (i + 1) % frames.length
    const a = i * 2
    const b = a + 1
    const c = next * 2
    const d = c + 1
    kerbInIndices.push(a, c, b, b, c, d)
  }
  const kerbInGeo = new THREE.BufferGeometry()
  kerbInGeo.setAttribute('position', new THREE.Float32BufferAttribute(kerbInPositions, 3))
  kerbInGeo.setIndex(kerbInIndices)
  kerbInGeo.computeVertexNormals()
  scene.add(
    new THREE.Mesh(
      kerbInGeo,
      new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.75 }),
    ),
  )
}

function buildBarriers(scene, frames) {
  const red = new THREE.MeshStandardMaterial({
    color: 0xff4d4d,
    roughness: 0.45,
  })
  const white = new THREE.MeshStandardMaterial({
    color: 0xf2f2f2,
    roughness: 0.5,
  })
  const half = TRACK_WIDTH / 2 + 0.45
  const step = 2

  for (let side of [-1, 1]) {
    for (let i = 0; i < frames.length; i += step) {
      const f = frames[i]
      const edge = f.point.clone().addScaledVector(f.normal, side * half)
      const yaw = Math.atan2(f.tangent.x, f.tangent.z)
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.8, 1.35),
        Math.floor(i / step) % 2 === 0 ? red : white,
      )
      rail.position.set(edge.x, 0.4, edge.z)
      rail.rotation.y = yaw
      scene.add(rail)
    }
  }
}

function buildStartLine(scene, frame) {
  const { point, tangent, normal } = frame
  const yaw = Math.atan2(tangent.x, tangent.z)

  for (let i = -4; i <= 4; i++) {
    const stripe = new THREE.Mesh(
      new THREE.PlaneGeometry(0.55, 1.35),
      new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x111111 : 0xffffff,
        side: THREE.DoubleSide,
      }),
    )
    stripe.rotation.x = -Math.PI / 2
    stripe.rotation.y = yaw
    stripe.position.copy(point).addScaledVector(normal, i * 0.55)
    stripe.position.y = 0.07
    scene.add(stripe)
  }
}

function buildDecor(scene, frames) {
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x2d6b3a, roughness: 0.9 })
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 0.95 })
  const half = TRACK_WIDTH / 2

  for (let i = 0; i < frames.length; i += 6) {
    const f = frames[i]
    const side = i % 12 === 0 ? 1 : -1
    const dist = half + 4 + (i % 18) * 0.15
    const x = f.point.x + f.normal.x * side * dist
    const z = f.point.z + f.normal.z * side * dist
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.2, 6), trunkMat)
    trunk.position.set(x, 0.6, z)
    scene.add(trunk)
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.8, 7), treeMat)
    crown.position.set(x, 1.8, z)
    scene.add(crown)
  }
}

function buildKart() {
  const g = new THREE.Group()
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xff5c8a,
    metalness: 0.35,
    roughness: 0.35,
    emissive: 0x220810,
    emissiveIntensity: 0.35,
  })
  const trim = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.55 })
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.75 })

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.32, 1.85), bodyMat)
  chassis.position.y = 0.38
  g.add(chassis)

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.55), bodyMat)
  nose.position.set(0, 0.34, -1.05)
  g.add(nose)

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.35, 0.65), trim)
  seat.position.set(0, 0.55, 0.05)
  g.add(seat)

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.26, 10)
  const wheels = [
    [-0.72, 0.32, -0.55],
    [0.72, 0.32, -0.55],
    [-0.78, 0.32, 0.65],
    [0.78, 0.32, 0.65],
  ]
  for (const [x, y, z] of wheels) {
    const w = new THREE.Mesh(wheelGeo, wheelMat)
    w.rotation.z = Math.PI / 2
    w.position.set(x, y, z)
    g.add(w)
  }

  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.06, 0.28), trim)
  wing.position.set(0, 0.62, 0.85)
  g.add(wing)

  g.add(createRoofLabel('朋'))

  return g
}

/** 车顶汉字标识 */
function createRoofLabel(text) {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#1a1a1a'
  ctx.lineWidth = 10
  ctx.font = 'bold 168px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.strokeText(text, size / 2, size / 2 + 6)
  ctx.fillText(text, size / 2, size / 2 + 6)

  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.needsUpdate = true

  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.62, 0.62),
    new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  )
  label.rotation.x = -Math.PI / 2
  label.position.set(0, 0.78, 0.02)
  label.renderOrder = 2
  return label
}
