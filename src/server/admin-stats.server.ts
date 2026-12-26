// The admin's Overview tab: the site at a glance. Users, shows and episodes
// counted, listeners' plays and downloads (from episode_activity), bandwidth
// (from bandwidth_usage, see bandwidth.server.ts) and disk use (the last
// measurement, see disk-use.server.ts). Callers check isAdmin.
import '@tanstack/react-start/server-only'
import { and, count, countDistinct, desc, eq, gte, inArray, isNotNull, lt, or, sql, sum } from 'drizzle-orm'
import { activityPeriod, summariseActivity } from '~/server/activity.server'
import { flushBandwidth } from '~/server/bandwidth.server'
import { db } from '~/server/db/client.server'
import { bandwidthUsage, channels, episodeActivity, episodes, shows, users } from '~/server/db/schema'
import { lastDiskUse, measuringDiskUse } from '~/server/disk-use.server'
import { showRefColumns } from '~/server/shows.server'

export type AdminStats = Awaited<ReturnType<typeof getAdminStats>>

const topCount = 10

// A bigint sum as a number (Postgres gives sums of bigints as text).
const total = (column: Parameters<typeof sum>[0]) => sql<number>`coalesce(${sum(column)}, 0)::float8`

export async function getAdminStats(days: number, now = new Date()) {
  // So the last minute's traffic is in it.
  await flushBandwidth().catch(() => {})
  const { start, end } = activityPeriod(days, now)
  const startDay = start.toISOString().slice(0, 10)
  const endDay = end.toISOString().slice(0, 10)
  const inPeriod = and(gte(bandwidthUsage.day, startDay), lt(bandwidthUsage.day, endDay))

  const [
    [userCounts],
    [showCounts],
    [episodeCounts],
    activity,
    bandwidthByKind,
    bandwidthDaily,
    [allTimeOut],
    disk,
    topShows,
    topUsers,
  ] = await Promise.all([
    db
      .select({
        total: count(),
        admins: count(sql`case when ${users.isAdmin} then 1 end`),
        locked: count(sql`case when ${or(isNotNull(users.disabledAt), isNotNull(users.onHoldAt))} then 1 end`),
        withShows: count(sql`case when exists (select 1 from ${shows} where ${shows.userId} = ${users.id}) then 1 end`),
      })
      .from(users),
    db
      .select({
        total: count(),
        private: count(sql`case when ${shows.private} then 1 end`),
        following: countDistinct(channels.showId),
        new: count(sql`case when ${shows.createdAt} >= ${start} then 1 end`),
      })
      .from(shows)
      .leftJoin(channels, eq(channels.showId, shows.id)),
    db
      .select({
        total: count(),
        ready: count(sql`case when ${episodes.status} = 'ready' then 1 end`),
        processing: count(sql`case when ${episodes.status} in ('pending', 'processing') then 1 end`),
        failed: count(sql`case when ${episodes.status} = 'failed' then 1 end`),
        new: count(sql`case when ${episodes.createdAt} >= ${start} then 1 end`),
        seconds: total(episodes.durationSeconds),
        audioBytes: total(episodes.audioSizeBytes),
      })
      .from(episodes),
    summariseActivity({ site: true, days, now }),
    db
      .select({ direction: bandwidthUsage.direction, kind: bandwidthUsage.kind, bytes: total(bandwidthUsage.bytes) })
      .from(bandwidthUsage)
      .where(inPeriod)
      .groupBy(bandwidthUsage.direction, bandwidthUsage.kind),
    db
      .select({ day: bandwidthUsage.day, kind: bandwidthUsage.kind, bytes: total(bandwidthUsage.bytes) })
      .from(bandwidthUsage)
      .where(and(inPeriod, eq(bandwidthUsage.direction, 'out')))
      .groupBy(bandwidthUsage.day, bandwidthUsage.kind),
    db.select({ bytes: total(bandwidthUsage.bytes) }).from(bandwidthUsage).where(eq(bandwidthUsage.direction, 'out')),
    lastDiskUse(),
    topShowsIn(start, end, startDay, endDay),
    topUsersIn(startDay, endDay),
  ])

  const bandwidth = {
    out: { audio: 0, hls: 0, live: 0, images: 0, total: 0 },
    in: { upload: 0, download: 0, total: 0 },
  }
  for (const row of bandwidthByKind) {
    const into = bandwidth[row.direction] as Record<string, number>
    into[row.kind] = row.bytes
    into.total! += row.bytes
  }
  // Out per day, with episodes' HLS and live video together as streaming.
  const daily = Array.from({ length: days }, (_, i) => ({
    day: new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10),
    audio: 0,
    streaming: 0,
    images: 0,
  }))
  const dayIndex = new Map(daily.map((entry, i) => [entry.day, i]))
  for (const row of bandwidthDaily) {
    const entry = daily[dayIndex.get(row.day) ?? -1]
    if (!entry) continue
    if (row.kind === 'audio') entry.audio += row.bytes
    else if (row.kind === 'hls' || row.kind === 'live') entry.streaming += row.bytes
    else if (row.kind === 'images') entry.images += row.bytes
  }

  return {
    days,
    users: userCounts!,
    shows: showCounts!,
    episodes: episodeCounts!,
    activity,
    bandwidth: { ...bandwidth, daily, allTimeOut: allTimeOut?.bytes ?? 0 },
    disk: { report: disk, measuring: measuringDiskUse() },
    topShows,
    topUsers,
  }
}

// The shows with the most plays and downloads in the period, with their
// episodes, stored MP3s and what the app sent for them.
async function topShowsIn(start: Date, end: Date, startDay: string, endDay: string) {
  const listens = db
    .select({ showId: episodeActivity.showId, listens: count().as('listens') })
    .from(episodeActivity)
    .where(
      and(
        inArray(episodeActivity.type, ['play', 'download']),
        gte(episodeActivity.occurredAt, start),
        lt(episodeActivity.occurredAt, end),
      ),
    )
    .groupBy(episodeActivity.showId)
    .as('listens')
  const ranked = await db
    .select({ id: shows.id, title: shows.title, ...showRefColumns, ownerName: users.name, listens: listens.listens })
    .from(listens)
    .innerJoin(shows, eq(shows.id, listens.showId))
    .innerJoin(users, eq(users.id, shows.userId))
    .orderBy(desc(listens.listens), shows.title)
    .limit(topCount)
  if (ranked.length === 0) return []
  const ids = ranked.map((show) => show.id)
  const [episodeTotals, sent] = await Promise.all([
    db
      .select({ showId: episodes.showId, episodes: count(), audioBytes: total(episodes.audioSizeBytes) })
      .from(episodes)
      .where(inArray(episodes.showId, ids))
      .groupBy(episodes.showId),
    db
      .select({ showId: bandwidthUsage.showId, bytes: total(bandwidthUsage.bytes) })
      .from(bandwidthUsage)
      .where(
        and(
          inArray(bandwidthUsage.showId, ids),
          eq(bandwidthUsage.direction, 'out'),
          gte(bandwidthUsage.day, startDay),
          lt(bandwidthUsage.day, endDay),
        ),
      )
      .groupBy(bandwidthUsage.showId),
  ])
  const episodesBy = new Map(episodeTotals.map((row) => [row.showId, row]))
  const sentBy = new Map(sent.map((row) => [row.showId, row.bytes]))
  return ranked.map((show) => ({
    ...show,
    episodes: episodesBy.get(show.id)?.episodes ?? 0,
    audioBytes: episodesBy.get(show.id)?.audioBytes ?? 0,
    bytesOut: sentBy.get(show.id) ?? 0,
  }))
}

// The users whose shows' MP3s take the most room, with what the app sent
// for their shows and took in from them in the period.
async function topUsersIn(startDay: string, endDay: string) {
  const ranked = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      shows: countDistinct(shows.id),
      episodes: count(episodes.id),
      seconds: total(episodes.durationSeconds),
      audioBytes: total(episodes.audioSizeBytes),
    })
    .from(users)
    .innerJoin(shows, eq(shows.userId, users.id))
    .leftJoin(episodes, eq(episodes.showId, shows.id))
    .groupBy(users.id)
    .orderBy(desc(total(episodes.audioSizeBytes)), users.name)
    .limit(topCount)
  if (ranked.length === 0) return []
  const traffic = await db
    .select({ userId: bandwidthUsage.userId, direction: bandwidthUsage.direction, bytes: total(bandwidthUsage.bytes) })
    .from(bandwidthUsage)
    .where(
      and(
        inArray(
          bandwidthUsage.userId,
          ranked.map((user) => user.id),
        ),
        gte(bandwidthUsage.day, startDay),
        lt(bandwidthUsage.day, endDay),
      ),
    )
    .groupBy(bandwidthUsage.userId, bandwidthUsage.direction)
  return ranked.map((user) => ({
    ...user,
    bytesOut: traffic.find((row) => row.userId === user.id && row.direction === 'out')?.bytes ?? 0,
    bytesIn: traffic.find((row) => row.userId === user.id && row.direction === 'in')?.bytes ?? 0,
  }))
}
