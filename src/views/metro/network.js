import network from './network.json'

const stations = network.stations.map((station, id) => ({
  id,
  name: station.n,
  lines: station.l,
}))

const byName = new Map(stations.map((station) => [station.name, station]))

const adjacent = stations.map(() => [])
for (const [from, to, meters] of network.edges) {
  adjacent[from].push([to, meters])
  adjacent[to].push([from, meters])
}

export { stations }

export function findStation(name) {
  return byName.get(name.trim()) ?? null
}

export function searchStations(query, limit = 12) {
  const text = query.trim()
  if (!text) return []
  const exact = []
  const starts = []
  const includes = []
  for (const station of stations) {
    if (station.name === text) exact.push(station)
    else if (station.name.startsWith(text)) starts.push(station)
    else if (station.name.includes(text)) includes.push(station)
  }
  return [...exact, ...starts, ...includes].slice(0, limit)
}

/** 相邻站间距累加后的最短路径，单位米。走不通时返回 null。 */
export function shortestMeters(fromId, toId) {
  if (fromId === toId) return 0
  const count = stations.length
  const distance = new Float64Array(count).fill(Number.POSITIVE_INFINITY)
  const used = new Uint8Array(count)
  distance[fromId] = 0

  for (let step = 0; step < count; step += 1) {
    let current = -1
    let best = Number.POSITIVE_INFINITY
    for (let index = 0; index < count; index += 1) {
      if (!used[index] && distance[index] < best) {
        best = distance[index]
        current = index
      }
    }
    if (current < 0 || current === toId) break
    used[current] = 1
    for (const [next, meters] of adjacent[current]) {
      const total = distance[current] + meters
      if (total < distance[next]) distance[next] = total
    }
  }

  return Number.isFinite(distance[toId]) ? distance[toId] : null
}
