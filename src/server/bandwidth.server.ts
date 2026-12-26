// Counts the bytes the app sends and takes in, for the admin's stats.
// Counting is in memory and written to bandwidth_usage once a minute, so
// serving an HLS segment never waits on the database; a crash loses at most
// that minute. Only one instance runs (see episode-processor.server.ts), so
// the counts aren't shared between processes.
//
// It's what passes through the app: with a CDN in front, what the CDN
// answers from its cache isn't here. MEDIA_DIR on a bucket (an rclone
// mount, say) still is, as the app reads the files and sends them.
import '@tanstack/react-start/server-only'
import { eq, inArray, sql } from 'drizzle-orm'
import { db } from '~/server/db/client.server'
import { bandwidthUsage, episodes, shows } from '~/server/db/schema'
import { reportError } from '~/server/logger.server'

export type BandwidthDirection = (typeof bandwidthUsage.direction.enumValues)[number]
export type BandwidthKind = (typeof bandwidthUsage.kind.enumValues)[number]

// What the bytes were for: an episode, a show (live video), a user
// (uploads, before they're episodes), or the site (images).
export type BandwidthOwner = { episodeId: string } | { showId: string } | { userId: string } | null

type Pending = {
  day: string
  direction: BandwidthDirection
  kind: BandwidthKind
  owner: BandwidthOwner
  bytes: number
  requests: number
}

const flushIntervalMs = 60_000

// On globalThis, so Vite's reloads in development don't lose counts.
type State = { pending: Map<string, Pending>; timer?: NodeJS.Timeout }
const state: State = ((globalThis as { podnomsBandwidth?: State }).podnomsBandwidth ??= { pending: new Map() })

function ownerKey(owner: BandwidthOwner) {
  if (!owner) return ''
  if ('episodeId' in owner) return `e:${owner.episodeId}`
  if ('showId' in owner) return `s:${owner.showId}`
  return `u:${owner.userId}`
}

function addPending(entry: Pending) {
  const key = `${entry.day}|${entry.direction}|${entry.kind}|${ownerKey(entry.owner)}`
  const pending = state.pending.get(key)
  if (pending) {
    pending.bytes += entry.bytes
    pending.requests += entry.requests
  } else {
    state.pending.set(key, { ...entry })
  }
}

// Adds bytes the app sent or took in. Never throws: counting mustn't get
// in the way of serving.
export function countBytes(
  direction: BandwidthDirection,
  kind: BandwidthKind,
  bytes: number,
  owner: BandwidthOwner = null,
  now = new Date(),
) {
  if (!Number.isFinite(bytes) || bytes <= 0) return
  addPending({ day: now.toISOString().slice(0, 10), direction, kind, owner, bytes, requests: 1 })
  if (!state.timer) {
    state.timer = setInterval(() => {
      flushBandwidth().catch((error: unknown) => reportError(error, { msg: 'Could not save bandwidth counts' }))
    }, flushIntervalMs)
    state.timer.unref()
  }
}

// The response's length, for a response that has a body (not HEAD, 304s
// or errors), counted as bytes out.
export function countResponse(request: Request, response: Response, kind: BandwidthKind, owner: BandwidthOwner) {
  if (request.method === 'HEAD' || !response.body || response.status >= 300) return response
  countBytes('out', kind, Number(response.headers.get('content-length')), owner)
  return response
}

// Writes what's been counted, adding to each day's rows. Episodes and shows
// are looked up here, once per flush, rather than on every request.
export async function flushBandwidth() {
  if (state.pending.size === 0) return
  const entries = [...state.pending.values()]
  state.pending.clear()
  try {
    const episodeIds = new Set<string>()
    const showIds = new Set<string>()
    for (const { owner } of entries) {
      if (owner && 'episodeId' in owner) episodeIds.add(owner.episodeId)
      if (owner && 'showId' in owner) showIds.add(owner.showId)
    }
    const episodeShows = new Map(
      episodeIds.size
        ? (
            await db
              .select({ id: episodes.id, showId: episodes.showId, userId: shows.userId })
              .from(episodes)
              .innerJoin(shows, eq(shows.id, episodes.showId))
              .where(inArray(episodes.id, [...episodeIds]))
          ).map((row) => [row.id, row] as const)
        : [],
    )
    const showOwners = new Map(
      showIds.size
        ? (await db.select({ id: shows.id, userId: shows.userId }).from(shows).where(inArray(shows.id, [...showIds]))).map(
            (row) => [row.id, row.userId] as const,
          )
        : [],
    )

    // Entries for different episodes of one show become one row.
    const rows = new Map<string, typeof bandwidthUsage.$inferInsert>()
    for (const entry of entries) {
      let showId: string | null = null
      let userId: string | null = null
      if (entry.owner && 'episodeId' in entry.owner) {
        const found = episodeShows.get(entry.owner.episodeId)
        showId = found?.showId ?? null
        userId = found?.userId ?? null
      } else if (entry.owner && 'showId' in entry.owner) {
        showId = entry.owner.showId
        userId = showOwners.get(entry.owner.showId) ?? null
      } else if (entry.owner) {
        userId = entry.owner.userId
      }
      const key = [entry.day, entry.direction, entry.kind, showId, userId].join('|')
      const row = rows.get(key)
      if (row) {
        row.bytes! += entry.bytes
        row.requests! += entry.requests
      } else {
        rows.set(key, { ...entry, showId, userId })
      }
    }

    await db
      .insert(bandwidthUsage)
      .values([...rows.values()])
      .onConflictDoUpdate({
        target: [bandwidthUsage.day, bandwidthUsage.direction, bandwidthUsage.kind, bandwidthUsage.showId, bandwidthUsage.userId],
        set: {
          bytes: sql`${bandwidthUsage.bytes} + excluded."bytes"`,
          requests: sql`${bandwidthUsage.requests} + excluded."requests"`,
        },
      })
  } catch (error) {
    // Put them back, to try again next time.
    for (const entry of entries) addPending(entry)
    throw error
  }
}

// For tests.
export function resetBandwidthCounts() {
  state.pending.clear()
}
