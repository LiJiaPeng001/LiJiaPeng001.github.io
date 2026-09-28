import * as THREE from 'three'

const GAME_DURATION = 60
const MOVE_SPEED = 8
const LOOK_SENS = 0.0022
const TOUCH_LOOK_SENS = 0.0034
const ARENA = 22
const PLAYER_HEIGHT = 1.6

/**
 * @param {HTMLElement} root
 * @param {{
 *   onHud?: (state: { score: number, timeLeft: number, hits: number, playing: boolean, over: boolean }) => void
 * }} [options]
 */
export function createShooterGame(root, options = {}) {
  const wrap = root.querySelector('#canvas-wrap')
  const onHud = options.onHud || (() => {})

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x07090c)
  scene.fog = new THREE.Fog(0x07090c, 18, 42)

  const camera = new THREE.PerspectiveCamera(
    70,
    window.innerWidth / window.innerHeight,
    0.1,
    80,
  )
  camera.rotation.order = 'YXZ'

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(window.innerWidth, window.innerHeight)
  wrap.appendChild(renderer.domElement)
  renderer.domElement.style.touchAction = 'none'
  renderer.domElement.tabIndex = -1 // 避免点击后出现浏览器焦点白框

  // Lights
  scene.add(new THREE.AmbientLight(0x6a7585, 0.55))
  const key = new THREE.DirectionalLight(0xffe2c2, 1.05)
  key.position.set(6, 14, 4)
  scene.add(key)
  const fill = new THREE.PointLight(0x4ecdc4, 1.2, 40)
  fill.position.set(-8, 4, -6)
  scene.add(fill)

  buildArena(scene)

  const yawObject = new THREE.Object3D()
  yawObject.position.set(0, PLAYER_HEIGHT, 10)
  const pitchObject = new THREE.Object3D()
  yawObject.add(pitchObject)
  pitchObject.add(camera)
  scene.add(yawObject)

  /** @type {Array<{ mesh: THREE.Mesh, vel: THREE.Vector3, hp: number, points: number, alive: boolean }>} */
  const targets = []
  /** @type {Array<{ mesh: THREE.Mesh, life: number, vel: THREE.Vector3 }>} */
  const particles = []
  let muzzleLight = null
  let muzzleLightLife = 0

  const raycaster = new THREE.Raycaster()
  const ndcCenter = new THREE.Vector2(0, 0)

  const keys = new Set()
  let pointerLocked = false
  let isDragging = false
  let prevX = 0
  let prevY = 0
  let playing = false
  let over = false
  let score = 0
  let hits = 0
  let timeLeft = GAME_DURATION
  let spawnAcc = 0
  let wave = 1
  let lastFrame = performance.now()
  let disposed = false
  let raf = 0

  const canvas = renderer.domElement

  let lastHudScore = -1
  let lastHudTime = -1
  let lastHudHits = -1
  let lastPlaying = false
  let lastOver = false

  function emitHud() {
    const t = Math.ceil(timeLeft)
    if (
      score === lastHudScore &&
      t === lastHudTime &&
      hits === lastHudHits &&
      playing === lastPlaying &&
      over === lastOver
    ) {
      return
    }
    lastHudScore = score
    lastHudTime = t
    lastHudHits = hits
    lastPlaying = playing
    lastOver = over
    onHud({ score, timeLeft, hits, playing, over })
  }

  function resetState() {
    for (const t of targets) scene.remove(t.mesh)
    targets.length = 0
    for (const p of particles) scene.remove(p.mesh)
    particles.length = 0
    if (muzzleLight) {
      camera.remove(muzzleLight)
      muzzleLight.dispose()
      muzzleLight = null
      muzzleLightLife = 0
    }

    yawObject.position.set(0, PLAYER_HEIGHT, 10)
    yawObject.rotation.set(0, 0, 0)
    pitchObject.rotation.set(0, 0, 0)

    score = 0
    hits = 0
    timeLeft = GAME_DURATION
    spawnAcc = 0
    wave = 1
    playing = true
    over = false
    emitHud()

    for (let i = 0; i < 4; i++) spawnTarget()
  }

  function endGame() {
    playing = false
    over = true
    emitHud()
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock()
    }
  }

  function spawnTarget() {
    const kind = Math.random()
    let geo
    let color
    let points
    let speed
    let scale

    if (kind < 0.55) {
      geo = new THREE.IcosahedronGeometry(0.55, 0)
      color = 0x4ecdc4
      points = 10
      speed = 2.2 + wave * 0.15
      scale = 1
    } else if (kind < 0.85) {
      geo = new THREE.OctahedronGeometry(0.45, 0)
      color = 0xffb347
      points = 20
      speed = 3.2 + wave * 0.2
      scale = 0.85
    } else {
      geo = new THREE.TetrahedronGeometry(0.7, 0)
      color = 0xff6b6b
      points = 35
      speed = 4 + wave * 0.25
      scale = 1.1
    }

    const mat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.35,
      metalness: 0.2,
      roughness: 0.35,
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.scale.setScalar(scale)

    const angle = Math.random() * Math.PI * 2
    const radius = 6 + Math.random() * 8
    mesh.position.set(
      Math.cos(angle) * radius,
      1.2 + Math.random() * 3.5,
      Math.sin(angle) * radius - 2,
    )

    const toCenter = new THREE.Vector3(-mesh.position.x, 0, -mesh.position.z)
      .normalize()
      .multiplyScalar(speed * (0.35 + Math.random() * 0.5))
    const drift = new THREE.Vector3(
      (Math.random() - 0.5) * speed,
      (Math.random() - 0.5) * 0.8,
      (Math.random() - 0.5) * speed,
    )

    scene.add(mesh)
    targets.push({
      mesh,
      vel: toCenter.add(drift),
      hp: 1,
      points,
      alive: true,
    })
  }

  function shatter(target) {
    const base = target.mesh.position.clone()
    const color = target.mesh.material.color.getHex()
    scene.remove(target.mesh)
    target.mesh.geometry.dispose()
    target.mesh.material.dispose()
    target.alive = false

    for (let i = 0; i < 12; i++) {
      const pGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12)
      const pMat = new THREE.MeshBasicMaterial({ color })
      const pMesh = new THREE.Mesh(pGeo, pMat)
      pMesh.position.copy(base)
      scene.add(pMesh)
      particles.push({
        mesh: pMesh,
        life: 0.45 + Math.random() * 0.35,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 8,
          Math.random() * 6,
          (Math.random() - 0.5) * 8,
        ),
      })
    }
  }

  function muzzleFlash() {
    if (!muzzleLight) {
      muzzleLight = new THREE.PointLight(0xffe6a8, 0, 4, 2)
      muzzleLight.position.set(0.2, -0.1, -0.6)
      camera.add(muzzleLight)
    }
    muzzleLight.intensity = 2.4
    muzzleLightLife = 0.06
  }

  function shoot() {
    if (!playing) return

    muzzleFlash()
    raycaster.setFromCamera(ndcCenter, camera)
    const meshes = targets.filter((t) => t.alive).map((t) => t.mesh)
    const hitsList = raycaster.intersectObjects(meshes, false)

    if (hitsList.length) {
      const hitMesh = hitsList[0].object
      const target = targets.find((t) => t.mesh === hitMesh && t.alive)
      if (target) {
        score += target.points
        hits += 1
        shatter(target)
        emitHud()
      }
    }
  }

  function applyLook(dx, dy, sens) {
    yawObject.rotation.y -= dx * sens
    pitchObject.rotation.x -= dy * sens
    const lim = Math.PI / 2.2
    pitchObject.rotation.x = Math.max(-lim, Math.min(lim, pitchObject.rotation.x))
  }

  function onKeyDown(e) {
    keys.add(e.code)
    if (e.code === 'Space') e.preventDefault()
  }
  function onKeyUp(e) {
    keys.delete(e.code)
  }

  function onPointerDown(e) {
    if (!playing) return
    if (e.pointerType === 'mouse') {
      if (document.pointerLockElement !== canvas) {
        canvas.requestPointerLock()
        return
      }
      shoot()
      return
    }
    isDragging = true
    prevX = e.clientX
    prevY = e.clientY
    canvas.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e) {
    if (!playing) return
    if (pointerLocked && e.pointerType === 'mouse') {
      applyLook(e.movementX, e.movementY, LOOK_SENS)
      return
    }
    if (!isDragging) return
    const dx = e.clientX - prevX
    const dy = e.clientY - prevY
    prevX = e.clientX
    prevY = e.clientY
    applyLook(dx, dy, TOUCH_LOOK_SENS)
  }

  function onPointerUp() {
    isDragging = false
  }

  function onPointerLockChange() {
    pointerLocked = document.pointerLockElement === canvas
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(window.innerWidth, window.innerHeight)
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  document.addEventListener('pointerlockchange', onPointerLockChange)
  window.addEventListener('resize', onResize)

  function updatePlayer(dt) {
    const forward = new THREE.Vector3()
    camera.getWorldDirection(forward)
    forward.y = 0
    forward.normalize()
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize()

    const move = new THREE.Vector3()
    if (keys.has('KeyW') || keys.has('ArrowUp')) move.add(forward)
    if (keys.has('KeyS') || keys.has('ArrowDown')) move.sub(forward)
    if (keys.has('KeyA') || keys.has('ArrowLeft')) move.sub(right)
    if (keys.has('KeyD') || keys.has('ArrowRight')) move.add(right)

    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(MOVE_SPEED * dt)
      yawObject.position.add(move)
    }

    yawObject.position.x = THREE.MathUtils.clamp(yawObject.position.x, -ARENA + 1.2, ARENA - 1.2)
    yawObject.position.z = THREE.MathUtils.clamp(yawObject.position.z, -ARENA + 1.2, ARENA - 1.2)
    yawObject.position.y = PLAYER_HEIGHT
  }

  function updateTargets(dt) {
    for (const t of targets) {
      if (!t.alive) continue
      t.mesh.position.addScaledVector(t.vel, dt)
      t.mesh.rotation.x += dt * 1.4
      t.mesh.rotation.y += dt * 1.8

      // bounce inside arena
      if (Math.abs(t.mesh.position.x) > ARENA - 1) t.vel.x *= -1
      if (Math.abs(t.mesh.position.z) > ARENA - 1) t.vel.z *= -1
      if (t.mesh.position.y < 0.8 || t.mesh.position.y > 5.5) t.vel.y *= -1
      t.mesh.position.y = THREE.MathUtils.clamp(t.mesh.position.y, 0.8, 5.5)
    }

    // cleanup dead refs occasionally
    for (let i = targets.length - 1; i >= 0; i--) {
      if (!targets[i].alive) targets.splice(i, 1)
    }
  }

  function updateFx(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      p.life -= dt
      p.vel.y -= 12 * dt
      p.mesh.position.addScaledVector(p.vel, dt)
      p.mesh.rotation.x += dt * 6
      p.mesh.material.opacity = Math.max(0, p.life * 2)
      p.mesh.material.transparent = true
      if (p.life <= 0) {
        scene.remove(p.mesh)
        p.mesh.geometry.dispose()
        p.mesh.material.dispose()
        particles.splice(i, 1)
      }
    }

    if (muzzleLight && muzzleLightLife > 0) {
      muzzleLightLife -= dt
      muzzleLight.intensity = Math.max(0, (muzzleLightLife / 0.06) * 2.4)
      if (muzzleLightLife <= 0) muzzleLight.intensity = 0
    }
  }

  function animate(now = performance.now()) {
    if (disposed) return
    raf = requestAnimationFrame(animate)
    const dt = Math.min(0.05, (now - lastFrame) / 1000)
    lastFrame = now

    if (playing) {
      timeLeft -= dt
      if (timeLeft <= 0) {
        timeLeft = 0
        endGame()
      } else {
        spawnAcc += dt
        const interval = Math.max(0.55, 1.6 - wave * 0.08)
        if (spawnAcc >= interval) {
          spawnAcc = 0
          const count = 1 + Math.floor(wave / 4)
          for (let i = 0; i < count; i++) spawnTarget()
        }
        wave = 1 + Math.floor((GAME_DURATION - timeLeft) / 12)
        updatePlayer(dt)
        updateTargets(dt)
        emitHud()
      }
    }

    updateFx(dt)
    renderer.render(scene, camera)
  }

  raf = requestAnimationFrame(animate)
  emitHud()

  return {
    start() {
      resetState()
      // desktop: ask pointer lock soon after click from UI
      try {
        canvas.requestPointerLock?.()
      } catch {
        // ignore
      }
    },
    shoot,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      if (document.pointerLockElement === canvas) document.exitPointerLock()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('pointerlockchange', onPointerLockChange)
      window.removeEventListener('resize', onResize)

      for (const t of targets) {
        scene.remove(t.mesh)
        t.mesh.geometry.dispose()
        t.mesh.material.dispose()
      }
      for (const p of particles) {
        scene.remove(p.mesh)
        p.mesh.geometry.dispose()
        p.mesh.material.dispose()
      }
      if (muzzleLight) {
        camera.remove(muzzleLight)
        muzzleLight.dispose()
        muzzleLight = null
      }
      renderer.dispose()
      wrap.removeChild(canvas)
    },
  }
}

function buildArena(scene) {
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x12161c,
    metalness: 0.15,
    roughness: 0.9,
  })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), floorMat)
  floor.rotation.x = -Math.PI / 2
  scene.add(floor)

  const grid = new THREE.GridHelper(ARENA * 2, 24, 0x2a3340, 0x1a2028)
  grid.position.y = 0.01
  scene.add(grid)

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x151a22,
    metalness: 0.1,
    roughness: 0.85,
    side: THREE.DoubleSide,
  })
  const wallH = 5
  const wallLen = ARENA * 2
  const walls = [
    { x: 0, z: -ARENA, rotY: 0 },
    { x: 0, z: ARENA, rotY: 0 },
    { x: -ARENA, z: 0, rotY: Math.PI / 2 },
    { x: ARENA, z: 0, rotY: Math.PI / 2 },
  ]
  for (const w of walls) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wallLen, wallH), wallMat)
    mesh.position.set(w.x, wallH / 2, w.z)
    mesh.rotation.y = w.rotY
    scene.add(mesh)
  }

  // accent rings on floor
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(4.8, 5, 48),
    new THREE.MeshBasicMaterial({ color: 0x4ecdc4, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.02
  scene.add(ring)
}
