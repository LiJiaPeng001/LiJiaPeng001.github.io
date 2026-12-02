<script setup>
import { COUNT_PASSES, oldFareAt, newFareAt, payAsYouGo, yuanText } from './fare.js'
import { findStation, searchStations, shortestMeters } from './network.js'

const router = useRouter()
const defaultFrom = findStation('嘉定新城')
const defaultTo = findStation('宜山路')
const fromText = ref(defaultFrom?.name ?? '')
const toText = ref(defaultTo?.name ?? '')
const fromId = ref(defaultFrom?.id ?? null)
const toId = ref(defaultTo?.id ?? null)
const fromOpen = ref(false)
const toOpen = ref(false)
const rides = ref(48)

const fromMatches = computed(() => (fromOpen.value ? searchStations(fromText.value) : []))
const toMatches = computed(() => (toOpen.value ? searchStations(toText.value) : []))

const trip = computed(() => {
  if (fromId.value == null || toId.value == null) return null
  if (fromId.value === toId.value) return { same: true }
  const meters = shortestMeters(fromId.value, toId.value)
  if (meters == null) return { missing: true }
  const km = meters / 1000
  return {
    km,
    oldPrice: oldFareAt(km),
    newPrice: newFareAt(km),
  }
})

const bill = computed(() => {
  if (trip.value?.newPrice == null) return null
  const count = rides.value
  const nfc = payAsYouGo(trip.value.newPrice, count)
  return {
    count,
    oldCents: trip.value.oldPrice * 100 * count,
    nowCents: trip.value.newPrice * 100 * count,
    nfc,
  }
})

const passes = computed(() => {
  if (!bill.value) return []
  const fareCents = trip.value.newPrice * 100
  return COUNT_PASSES.map((pass) => {
    const extra = Math.max(0, bill.value.count - pass.times)
    const wasted = Math.max(0, pass.times - bill.value.count)
    const passPathCents = pass.cents + extra * fareCents
    return {
      ...pass,
      extra,
      wasted,
      passPathCents,
      cheaper: passPathCents < bill.value.nowCents,
    }
  })
})

watch(fromText, (value) => {
  fromId.value = findStation(value)?.id ?? null
})

watch(toText, (value) => {
  toId.value = findStation(value)?.id ?? null
})

onMounted(() => {
  document.title = '上海地铁涨价对照'
})

onBeforeUnmount(() => {
  document.title = 'peeeng · 个人站'
})

function goHome() {
  router.push('/')
}

function chooseFrom(station) {
  fromText.value = station.name
  fromId.value = station.id
  fromOpen.value = false
}

function chooseTo(station) {
  toText.value = station.name
  toId.value = station.id
  toOpen.value = false
}

function swapStations() {
  const text = fromText.value
  const id = fromId.value
  fromText.value = toText.value
  fromId.value = toId.value
  toText.value = text
  toId.value = id
  fromOpen.value = false
  toOpen.value = false
}

function onRidesInput(event) {
  const raw = event.target.value
  if (raw === '') return
  const value = Math.round(Number(raw))
  if (!Number.isFinite(value)) return
  rides.value = Math.min(200, Math.max(1, value))
}

function onRidesBlur(event) {
  event.target.value = String(rides.value)
}

function money(cents) {
  return yuanText(cents)
}
</script>

<template>
  <main class="metro">
    <header class="metro__bar">
      <button type="button" class="metro__back" @click="goHome">返回</button>
      <p class="metro__mark">peeeng</p>
    </header>

    <div class="metro__wrap">
      <h1 class="metro__title">票价对照</h1>
      <p class="metro__lead">选出发站和到达站。右边按每月次数合计。</p>

      <div class="metro__route">
        <div class="metro__fields">
          <div class="metro__field">
            <label for="from-station">出发</label>
            <input
              id="from-station"
              v-model="fromText"
              class="metro__input"
              type="text"
              autocomplete="off"
              placeholder="例如 人民广场"
              @focus="fromOpen = true"
              @blur="fromOpen = false"
            />
            <ul v-if="fromMatches.length" class="metro__suggest">
              <li v-for="station in fromMatches" :key="station.id">
                <button type="button" @pointerdown.prevent="chooseFrom(station)">
                  {{ station.name }}
                  <small>{{ station.lines.join(' ') }}</small>
                </button>
              </li>
            </ul>
          </div>

          <div class="metro__field">
            <label for="to-station">到达</label>
            <input
              id="to-station"
              v-model="toText"
              class="metro__input"
              type="text"
              autocomplete="off"
              placeholder="例如 陆家嘴"
              @focus="toOpen = true"
              @blur="toOpen = false"
            />
            <ul v-if="toMatches.length" class="metro__suggest">
              <li v-for="station in toMatches" :key="station.id">
                <button type="button" @pointerdown.prevent="chooseTo(station)">
                  {{ station.name }}
                  <small>{{ station.lines.join(' ') }}</small>
                </button>
              </li>
            </ul>
          </div>
        </div>

        <button type="button" class="metro__swap" aria-label="互换出发和到达" @click="swapStations">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M8 7v10M8 17l-3-3M8 17l3-3M16 17V7M16 7l-3 3M16 7l3 3"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>

      <div class="metro__count">
        <label for="ride-count">每月</label>
        <input
          id="ride-count"
          class="metro__input"
          type="number"
          inputmode="numeric"
          min="1"
          max="200"
          :value="rides"
          @input="onRidesInput"
          @blur="onRidesBlur"
        />
        <span>次</span>
      </div>

      <p v-if="trip?.same" class="metro__note">出发和到达是同一站。</p>
      <p v-else-if="trip?.missing" class="metro__note">这两站之间没有算出通路。</p>

      <template v-else-if="trip">
        <p class="metro__distance">约 {{ trip.km.toFixed(2) }} 公里</p>
        <ul class="metro__list">
          <li>
            <span>原先 <small>每次 {{ trip.oldPrice }} 元</small></span>
            <b>{{ money(bill.oldCents) }} 元</b>
          </li>
          <li>
            <span>现在 <small>每次 {{ trip.newPrice }} 元</small></span>
            <b :class="{ 'is-up': trip.newPrice > trip.oldPrice }">{{ money(bill.nowCents) }} 元</b>
          </li>
          <li>
            <span>
              NFC
              <small v-if="bill.nfc.discountRides">{{ bill.nfc.discountRides }} 次 9 折</small>
              <small v-else>未满 90 元</small>
            </span>
            <b :class="{ 'is-save': bill.nfc.totalCents < bill.nowCents }">{{ money(bill.nfc.totalCents) }} 元</b>
          </li>
          <li v-for="pass in passes" :key="pass.id">
            <span>
              {{ pass.times }} 次卡
              <small>{{ money(pass.cents) }} 元</small>
              <small v-if="pass.wasted">余 {{ pass.wasted }} 次</small>
              <small v-else-if="pass.extra">另 {{ pass.extra }} 次</small>
            </span>
            <b :class="{ 'is-save': pass.cheaper }">{{ money(pass.passPathCents) }} 元</b>
          </li>
        </ul>
      </template>

      <p class="metro__note">
        距离按相邻站公开站间距取最短路径。NFC 本月刷满 90 元后，后面的车程 9 折。次卡不参加，次数不够再按现价补。绿色表示这个月比按现价付便宜。
      </p>
    </div>
  </main>
</template>

<style scoped lang="less">
@import './metro.less';
</style>
