<script setup>
import { createShooterGame } from './createShooterGame.js'

const router = useRouter()
const rootRef = ref(null)
const started = ref(false)
const over = ref(false)
const score = ref(0)
const timeLeft = ref(60)
const hits = ref(0)
const isTouch = ref(false)

/** @type {null | { start: Function, shoot: Function, dispose: Function }} */
let game = null

onMounted(() => {
  isTouch.value = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window
  game = createShooterGame(rootRef.value, {
    onHud(state) {
      score.value = state.score
      timeLeft.value = Math.ceil(state.timeLeft)
      hits.value = state.hits
      over.value = state.over
    },
  })
})

onBeforeUnmount(() => {
  game?.dispose()
  game = null
})

function startGame() {
  started.value = true
  over.value = false
  game?.start()
}

function retry() {
  over.value = false
  game?.start()
}

function goHome() {
  router.push('/')
}

function onMobileShoot(e) {
  e.preventDefault()
  e.stopPropagation()
  game?.shoot()
}
</script>

<template>
  <div ref="rootRef" class="shooter-page">
    <div id="canvas-wrap"></div>

    <div class="crosshair" :class="{ show: started && !over }"></div>

    <div class="hud" :class="{ show: started && !over }">
      <div class="hud-pill">
        <span>得分</span>
        <strong>{{ score }}</strong>
      </div>
      <div class="hud-pill" :class="{ 'hud-pill--warn': timeLeft <= 10 }">
        <span>时间</span>
        <strong>{{ timeLeft }}s</strong>
      </div>
      <div class="hud-pill">
        <span>命中</span>
        <strong>{{ hits }}</strong>
      </div>
    </div>

    <div class="hint" :class="{ show: started && !over }">
      WASD 移动 · 鼠标瞄准 · 单击射击
    </div>

    <button
      type="button"
      class="mobile-shoot"
      :class="{ show: started && !over && isTouch }"
      @pointerdown="onMobileShoot"
    >
      射击
    </button>

    <div class="gate" :class="{ hide: started }">
      <div class="gate-card">
        <div class="gate-title">TARGET RANGE</div>
        <p class="gate-desc">60 秒靶场射击。打中青色 / 橙色 / 红色目标得分递增。</p>
        <div class="gate-controls">
          <div>桌面：点击锁定鼠标后，WASD 移动，单击射击</div>
          <div>手机：拖拽环顾，点右下角按钮射击</div>
        </div>
        <button type="button" class="gate-btn" @click="startGame">开始游戏</button>
      </div>
    </div>

    <div class="overlay" :class="{ show: over }">
      <div class="overlay-card">
        <h2>TIME UP</h2>
        <div class="overlay-score">{{ score }}</div>
        <div class="overlay-meta">命中 {{ hits }} 个目标</div>
        <div class="overlay-actions">
          <button type="button" class="overlay-btn primary" @click="retry">再来一局</button>
          <button type="button" class="overlay-btn" @click="goHome">返回首页</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="less">
@import './shooter.less';
</style>
