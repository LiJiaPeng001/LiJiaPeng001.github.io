import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'

/**
 * Kenney CC0 轻量模型，来源 https://kenney.nl
 * 楼、店、人、宠物和海边道具尽量用不同造型。
 */
const ROOT = `${import.meta.env.BASE_URL}models/kenney`

const CATALOG = {
  shops: rangeLetters('city-commercial/building-', 'abcdefghijklmn'),
  low: [
    ...rangeLetters('city-suburban/building-type-', 'abcdefghijklmnopqrstu'),
    ...rangeLetters('city-commercial/building-', 'abcdef'),
  ],
  mid: [
    ...rangeLetters('city-commercial/building-', 'abcdefghijklmn'),
    'city-industrial/building-a.glb',
    'city-industrial/building-c.glb',
    'city-industrial/building-e.glb',
    'city-industrial/building-h.glb',
  ],
  tall: [
    ...rangeLetters('city-commercial/building-skyscraper-', 'abcde'),
    ...rangeLetters('city-commercial/low-detail-building-', 'abcdefghijklmn'),
    'city-commercial/low-detail-building-wide-a.glb',
    'city-commercial/low-detail-building-wide-b.glb',
    'city-industrial/building-k.glb',
    'city-industrial/building-n.glb',
    'city-industrial/building-q.glb',
    'city-industrial/building-t.glb',
  ],
  people: [
    ...rangeLetters('mini-characters/character-male-', 'abcdef'),
    ...rangeLetters('mini-characters/character-female-', 'abcdef'),
  ],
  pets: [
    'cube-pets/animal-cat.glb',
    'cube-pets/animal-dog.glb',
    'cube-pets/animal-bunny.glb',
    'cube-pets/animal-fox.glb',
    'cube-pets/animal-pig.glb',
    'cube-pets/animal-chick.glb',
    'cube-pets/animal-parrot.glb',
  ],
  crabs: ['cube-pets/animal-crab.glb'],
  palms: [
    'nature/tree_palm.glb',
    'nature/tree_palmBend.glb',
    'nature/tree_palmTall.glb',
    'nature/tree_palmShort.glb',
    'nature/tree_palmDetailedTall.glb',
    'nature/tree_palmDetailedShort.glb',
  ],
  trees: ['city-suburban/tree-large.glb', 'city-suburban/tree-small.glb'],
  bushes: ['nature/plant_bush.glb', 'nature/plant_bushLarge.glb'],
  lamps: [
    'city-roads/light-curved.glb',
    'city-roads/light-square.glb',
    'city-roads/light-curved-double.glb',
    'city-roads/light-square-double.glb',
  ],
  parasols: ['city-commercial/detail-parasol-a.glb', 'city-commercial/detail-parasol-b.glb'],
  awnings: ['city-commercial/detail-awning.glb', 'city-commercial/detail-awning-wide.glb'],
  market: ['mini-market/display-fruit.glb', 'mini-market/display-bread.glb', 'mini-market/shopping-cart.glb'],
  street: [
    'furniture/bench.glb',
    'furniture/trashcan.glb',
    'furniture/pottedPlant.glb',
    'city-suburban/planter.glb',
    'city-roads/construction-cone.glb',
  ],
  lounge: ['furniture/loungeChair.glb', 'furniture/loungeChairRelax.glb'],
  boats: [
    'watercraft/boat-sail-a.glb',
    'watercraft/boat-sail-b.glb',
    'watercraft/boat-row-small.glb',
    'nature/canoe.glb',
  ],
  buoys: ['watercraft/buoy.glb', 'watercraft/buoy-flag.glb'],
}

function rangeLetters(prefix, letters) {
  return [...letters].map((ch) => `${prefix}${ch}.glb`)
}

function uniquePaths() {
  return [...new Set(Object.values(CATALOG).flat())]
}

function loadOne(loader, rel) {
  return new Promise((resolve) => {
    loader.load(
      `${ROOT}/${rel}`,
      (gltf) => resolve([rel, gltf]),
      undefined,
      () => resolve([rel, null]),
    )
  })
}

function collect(map, paths) {
  return paths.map((path) => map.get(path)).filter(Boolean)
}

/** 载入场景道具；一类都没有时返回 null，方便退回程序化几何 */
export async function loadPropLibrary() {
  const loader = new GLTFLoader()
  const entries = await Promise.all(uniquePaths().map((rel) => loadOne(loader, rel)))
  const map = new Map(entries.filter(([, gltf]) => gltf))
  const lib = {}
  for (const [key, paths] of Object.entries(CATALOG)) lib[key] = collect(map, paths)
  if (!lib.shops.length && !lib.low.length && !lib.people.length) return null
  return lib
}

export function pickProp(list, seed) {
  if (!list?.length) return null
  return list[Math.abs(seed) % list.length]
}

function findClip(gltf, names) {
  const clips = gltf.animations || []
  for (const name of names) {
    const clip = clips.find((item) => item.name === name)
    if (clip) return clip
  }
  return clips[0] || null
}

/**
 * 克隆并按目标高度落地。角色会定在 idle / sit 姿势。
 * @returns {THREE.Group | null}
 */
export function makeProp(gltf, options = {}) {
  if (!gltf) return null
  const {
    height,
    maxSpan,
    pose = 'idle',
    yaw = 0,
  } = options
  const model = cloneSkinned(gltf.scene)
  model.traverse((obj) => {
    if (!obj.isMesh) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const mat of mats) {
      if (!mat) continue
      // Kenney 部分模型把 metalness 写成 1，白天会发黑
      if ('metalness' in mat) mat.metalness = 0
      if ('roughness' in mat) mat.roughness = Math.max(mat.roughness ?? 0.7, 0.55)
    }
  })
  model.updateMatrixWorld(true)

  const clip = findClip(gltf, pose === 'sit' ? ['sit', 'idle', 'static'] : ['idle', 'static', 'walk'])
  if (clip) {
    const mixer = new THREE.AnimationMixer(model)
    mixer.clipAction(clip).play()
    mixer.update(pose === 'sit' ? 0.2 : 0.05)
  }

  const box = new THREE.Box3().setFromObject(model)
  const size = box.getSize(new THREE.Vector3())
  let scale = 1
  if (height) scale = height / Math.max(size.y, 0.001)
  if (maxSpan) {
    const span = Math.max(size.x, size.z, 0.001) * scale
    if (span > maxSpan) scale *= maxSpan / span
  }
  model.scale.multiplyScalar(scale)
  model.updateMatrixWorld(true)

  const fitted = new THREE.Box3().setFromObject(model)
  const center = fitted.getCenter(new THREE.Vector3())
  model.position.x -= center.x
  model.position.z -= center.z
  model.position.y -= fitted.min.y

  const wrap = new THREE.Group()
  wrap.add(model)
  wrap.rotation.y = yaw
  return wrap
}

export function placeProp(parent, gltf, options = {}) {
  const prop = makeProp(gltf, options)
  if (!prop) return null
  prop.position.set(options.x || 0, options.y || 0, options.z || 0)
  parent.add(prop)
  return prop
}
