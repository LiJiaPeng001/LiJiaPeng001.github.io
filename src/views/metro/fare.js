/** 2026-12-01 起上海轨道交通基准票价。不含磁浮、金山铁路、市域机场线。 */

const NEW_EDGES = [4, 8, 12, 16, 23, 30, 40, 50, 65, 80, 95, 110, 125]

export const COUNT_PASSES = [
  { id: '35', times: 35, cents: 19000 },
  { id: '45', times: 45, cents: 21000 },
  { id: '60', times: 60, cents: 27000 },
  { id: '90', times: 90, cents: 39000 },
]

export function yuanText(cents) {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.round(cents))
  const yuan = Math.floor(abs / 100)
  const fen = abs % 100
  if (fen === 0) return `${sign}${yuan}`
  if (fen % 10 === 0) return `${sign}${yuan}.${fen / 10}`
  return `${sign}${yuan}.${String(fen).padStart(2, '0')}`
}

/** 上限含入。0–4 公里 3 元；之后按 4、4、4、7、7、10、10 公里加 1 元；50 公里以上每 15 公里加 1 元。 */
export function newFareAt(km) {
  if (!(km > 0)) return null
  let price = 3
  for (const edge of NEW_EDGES) {
    if (km <= edge) return price
    price += 1
  }
  return 15 + Math.ceil((km - 125) / 15)
}

/** 2005–2026.11：0–6 公里 3 元，其后每 10 公里加 1 元，15 元封顶。上限含入。 */
export function oldFareAt(km) {
  if (!(km > 0)) return null
  if (km <= 6) return 3
  return Math.min(15, 3 + Math.ceil((km - 6) / 10))
}

/** 同一支付渠道本月累计实付满 90 元后，后面的车程按 9 折。跨过 90 元的那一趟仍是原价。 */
export function payAsYouGo(fareYuan, rides) {
  const fareCents = Math.round(Number(fareYuan) * 100)
  const count = Math.max(0, Math.floor(Number(rides) || 0))
  let accumulated = 0
  let total = 0
  let discountRides = 0
  for (let index = 0; index < count; index += 1) {
    const discounted = accumulated >= 9000
    const price = discounted ? Math.round((fareCents * 9) / 10) : fareCents
    if (discounted) discountRides += 1
    total += price
    accumulated += price
  }
  return { totalCents: total, discountRides }
}
