<script setup>
import { createRacerGame } from './createRacerGame.js'

const router = useRouter()
const rootRef = ref(null)
const started = ref(false)
const over = ref(false)
const won = ref(false)
const speed = ref(0)
const lap = ref(1)
const laps = ref(3)
const time = ref(0)
const nitro = ref(100)
const boosting = ref(false)
const isTouch = ref(false)

/** @type {null | { start: Function, setTouch: Function, dispose: Function }} */
let game = null

onMounted(() => {
  isTouch.value = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window
  game = createRacerGame(rootRef.value, {
    onHud(state) {
      speed.value = state.speed
      lap.value = state.lap
      laps.value = state.laps
      time.value = state.time
      nitro.value = state.nitro ?? 100
      boosting.value = !!state.boosting
      over.value = state.over
      won.value = state.won
    },
  })
})

onBeforeUnmount(() => {
  game?.dispose()
  game = null
})

function formatTime(sec) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

function startGame() {
  started.value = true
  over.value = false
  won.value = false
  game?.start()
}

function retry() {
  over.value = false
  won.value = false
  game?.start()
}

function goHome() {
  router.push('/')
}

function bindPad(key) {
  return {
    onPointerdown: (e) => {
      e.preventDefault()
      game?.setTouch({ [key]: true })
    },
    onPointerup: () => game?.setTouch({ [key]: false }),
    onPointercancel: () => game?.setTouch({ [key]: false }),
    onPointerleave: () => game?.setTouch({ [key]: false }),
  }
}
</script>

<template>
  <div ref="rootRef" class="racer-page">
    <div id="canvas-wrap"></div>

    <div class="hud" :class="{ show: started && !over }">
      <div class="hud-pill">
        <span>圈速</span>
        <strong>{{ formatTime(time) }}</strong>
      </div>
      <div class="hud-pill">
        <span>圈数</span>
        <strong>{{ lap }}/{{ laps }}</strong>
      </div>
      <div class="hud-pill">
        <span>时速</span>
        <strong>{{ speed }}</strong>
      </div>
    </div>

    <div class="nitro" :class="{ show: started && !over, on: boosting }">
      <span>喷气</span>
      <div class="nitro-bar">
        <i :style="{ width: `${nitro}%` }"></i>
      </div>
    </div>

    <div class="hint" :class="{ show: started && !over }">WASD / 方向键 · Shift 喷气加速</div>

    <div class="controls" :class="{ show: started && !over && isTouch }">
      <div class="pad pad--steer">
        <button type="button" class="pad-btn" v-bind="bindPad('left')">←</button>
        <button type="button" class="pad-btn" v-bind="bindPad('right')">→</button>
      </div>
      <div class="pad pad--drive">
        <button type="button" class="pad-btn pad-btn--boost" v-bind="bindPad('boost')">喷</button>
        <button type="button" class="pad-btn" v-bind="bindPad('up')">▲</button>
        <button type="button" class="pad-btn" v-bind="bindPad('down')">▼</button>
      </div>
    </div>

    <div class="gate" :class="{ hide: started }">
      <div class="gate-card">
        <div class="gate-title">城市到海边</div>
        <p class="gate-desc">白天环线：先在城里左右弯，再开到海边看沙滩和海，最后回到城市。开小米 SU7 Max 跑完 3 圈。</p>
        <div class="gate-controls">
          <div>桌面：W/↑ 加速，S/↓ 刹车，A/D 转向，Shift 喷气</div>
          <div>手机：左侧转向，右侧油门 / 刹车 / 喷气</div>
        </div>
        <button type="button" class="gate-btn" @click="startGame">开始比赛</button>
      </div>
    </div>

    <div class="overlay" :class="{ show: over }">
      <div class="overlay-card">
        <h2>{{ won ? 'FINISH' : 'RETIRED' }}</h2>
        <div class="overlay-score">{{ formatTime(time) }}</div>
        <div class="overlay-meta">{{ won ? `完成 ${laps} 圈` : '再试一次吧' }}</div>
        <div class="overlay-actions">
          <button type="button" class="overlay-btn primary" @click="retry">再来一局</button>
          <button type="button" class="overlay-btn" @click="goHome">返回首页</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="less">
@import './racer.less';
</style>
