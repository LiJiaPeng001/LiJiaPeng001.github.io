/** 2026-12-01 起上海轨道交通基准票价。不含磁浮、金山铁路、市域机场线。 */

const NEW_EDGES = [4, 8, 12, 16, 23, 30, 40, 50, 65, 80, 95, 110, 125]

export const COUNT_PASSES = [
  { id: '35', times: 35, cents: 19000 },
  { id: '45', times: 45, cents: 21000 },
  { id: '60', times: 60, cents: 27000 },
  { id: '90', times: 90, cents: 39000 },
]

export const OLD_PRICES = Array.from({ length: 13 }, (_, index) => index + 3)

export function yuanText(cents) {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.round(cents))
  const yuan = Math.floor(abs / 100)
  const fen = abs % 100
  if (fen === 0) return `${sign}${yuan}`
  if (fen % 10 === 0) return `${sign}${yuan}.${fen / 10}`
  return `${sign}${yuan}.${String(fen).padStart(2, '0')}`
}

export function formatKm(min, max) {
  if (max === Infinity) return `${trimKm(min)} 公里以上`
  if (min <= 0) return `0–${trimKm(max)} 公里`
  return `${trimKm(min)}–${trimKm(max)} 公里`
}

function trimKm(value) {
  return Number.isInteger(value) ? String(value) : String(value)
}

/** 上限含入。0–4 公里 3 元，其后按官方间距加价，110 公里以上 15 元封顶。 */
export function newFareAt(km) {
  if (!(km > 0)) return null
  let price = 3
  for (const edge of NEW_EDGES) {
    if (km <= edge) return price
    price += 1
  }
  return 15
}

/** 2005–2026.11：0–6 公里 3 元，其后每 10 公里加 1 元，15 元封顶。 */
export function oldFareAt(km) {
  if (!(km > 0)) return null
  if (km <= 6) return 3
  return Math.min(15, 3 + Math.ceil((km - 6) / 10))
}

export function bandForOldPrice(price) {
  const value = Number(price)
  if (!Number.isInteger(value) || value < 3 || value > 15) return null
  if (value === 3) return { min: 0, max: 6, price: 3 }
  if (value === 15) return { min: 116, max: Infinity, price: 15 }
  return {
    min: 6 + (value - 4) * 10,
    max: 6 + (value - 3) * 10,
    price: value,
  }
}

export function compareOldPrice(price) {
  const band = bandForOldPrice(price)
  if (!band) return null

  const edges = [0, ...NEW_EDGES, Infinity]
  const slices = []
  for (let index = 0; index < edges.length - 1; index += 1) {
    const min = Math.max(band.min, edges[index])
    const max = Math.min(band.max, edges[index + 1])
    if (max <= min) continue
    const sample = max === Infinity ? min + 1 : max
    const nextPrice = newFareAt(sample)
    const prev = slices.at(-1)
    if (prev && prev.price === nextPrice && prev.max === min) {
      prev.max = max
    } else {
      slices.push({ min, max, price: nextPrice, delta: nextPrice - band.price })
    }
  }

  const prices = slices.map((slice) => slice.price)
  let picked = slices[0]
  let pickedWidth = widthOf(picked)
  for (const slice of slices) {
    const width = widthOf(slice)
    if (width > pickedWidth) {
      picked = slice
      pickedWidth = width
    }
  }

  return {
    oldPrice: band.price,
    minKm: band.min,
    maxKm: band.max,
    slices,
    newMin: Math.min(...prices),
    newMax: Math.max(...prices),
    defaultFare: picked.price,
  }
}

function widthOf(slice) {
  if (slice.max === Infinity) return Number.POSITIVE_INFINITY
  return slice.max - slice.min
}

const SPLIT_EDGES = [0, 4, 6, 8, 12, 16, 23, 26, 30, 36, 40, 46, 50, 56, 65, 66, 76, 80, 86, 95, 96, 106, 110, 116, 125]

/** 每一段里，涨价前和现在都只有一个价。 */
export function fareRoutes() {
  const slices = SPLIT_EDGES.slice(0, -1).map((min, index) => {
    const max = SPLIT_EDGES[index + 1]
    return { min, max, oldPrice: oldFareAt(max), newPrice: newFareAt(max) }
  })
  slices.push({ min: 125, max: Infinity, oldPrice: 15, newPrice: 15 })

  const merged = []
  for (const slice of slices) {
    const prev = merged.at(-1)
    if (prev && prev.oldPrice === slice.oldPrice && prev.newPrice === slice.newPrice && prev.max === slice.min) {
      prev.max = slice.max
    } else {
      merged.push({ ...slice })
    }
  }

  return merged.map((slice, index) => ({
    id: String(index),
    min: slice.min,
    label: formatKm(slice.min, slice.max),
    oldPrice: slice.oldPrice,
    newPrice: slice.newPrice,
  }))
}

export function payAsYouGo(fareYuan, rides) {
  const fareCents = Math.round(Number(fareYuan) * 100)
  const count = Math.max(0, Math.floor(Number(rides) || 0))
  let accumulated = 0
  let total = 0
  let fullRides = 0
  let discountRides = 0
  for (let index = 0; index < count; index += 1) {
    const discounted = accumulated >= 9000
    const price = discounted ? Math.round((fareCents * 9) / 10) : fareCents
    if (discounted) discountRides += 1
    else fullRides += 1
    total += price
    accumulated += price
  }
  return { totalCents: total, fullRides, discountRides }
}

/** 第几次开始按 9 折计（1-based）。单程太便宜、算不满 90 元时返回 null。 */
export function firstDiscountRide(fareYuan, limit = 200) {
  const fareCents = Math.round(Number(fareYuan) * 100)
  if (fareCents <= 0) return null
  let accumulated = 0
  for (let ride = 1; ride <= limit; ride += 1) {
    if (accumulated >= 9000) return ride
    accumulated += fareCents
  }
  return null
}

export function passQuote(pass, fareYuan) {
  const fareCents = Math.round(Number(fareYuan) * 100)
  const unitCents = pass.cents / pass.times
  const cashAll = payAsYouGo(fareYuan, pass.times)
  const discountCents = Math.round((fareCents * 9) / 10)
  let breakEven = null
  if (fareCents > 0) {
    for (let count = 1; count <= pass.times; count += 1) {
      if (payAsYouGo(fareYuan, count).totalCents >= pass.cents) {
        breakEven = count
        break
      }
    }
  }
  return {
    ...pass,
    unitCents,
    perRideSaveCents: fareCents - unitCents,
    fullSaveCents: cashAll.totalCents - pass.cents,
    discountFareCents: discountCents,
    perRideSaveAfterDiscountCents: discountCents - unitCents,
    breakEvenRides: breakEven,
    paysOff: breakEven != null,
  }
}

/**
 * 30 天内坐 `rides` 次：买下整包计次票，不够的次数再按直接掏钱补。
 * 计次票金额不计入满 90 元，补票从 0 重新累计。
 */
export function passScenario(pass, fareYuan, rides) {
  const tripCount = Math.max(0, Math.floor(Number(rides) || 0))
  const used = Math.min(tripCount, pass.times)
  const extra = tripCount - used
  const wasted = pass.times - used
  const extraBill = payAsYouGo(fareYuan, extra)
  const cash = payAsYouGo(fareYuan, tripCount)
  const passPathCents = pass.cents + extraBill.totalCents
  return {
    ...passQuote(pass, fareYuan),
    rides: tripCount,
    used,
    extra,
    wasted,
    extraCents: extraBill.totalCents,
    passPathCents,
    cashCents: cash.totalCents,
    saveCents: cash.totalCents - passPathCents,
    cashDiscountRides: cash.discountRides,
  }
}
