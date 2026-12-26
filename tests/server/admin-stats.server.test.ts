import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { env } from '~/env'
import { getAdminStats } from '~/server/admin-stats.server'
import { countBytes, flushBandwidth, resetBandwidthCounts } from '~/server/bandwidth.server'
import { episodeActivity } from '~/server/db/schema'
import { lastDiskUse, measureDiskUse } from '~/server/disk-use.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

beforeEach(async () => {
  await resetDb(db)
  resetBandwidthCounts()
})

async function writeBytes(path: string, bytes: number) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.alloc(bytes))
}

describe('measuring disk use', () => {
  it("measures each of MEDIA_DIR's folders, and keeps the result", async () => {
    await writeBytes(join(env.MEDIA_DIR, 'stats-a', 'one'), 300)
    await writeBytes(join(env.MEDIA_DIR, 'stats-a', 'deep', 'er', 'two'), 200)
    await writeBytes(join(env.MEDIA_DIR, 'stats-b', 'three'), 100)

    const report = await measureDiskUse()
    expect(report.folders).toEqual(
      expect.arrayContaining([
        { name: 'stats-a', bytes: 500, files: 2 },
        { name: 'stats-b', bytes: 100, files: 1 },
      ]),
    )
    expect(report.total).toBeGreaterThanOrEqual(600)
    expect(await lastDiskUse()).toEqual(report)
  })
})

describe("the admin's overview", () => {
  it('counts users, shows, episodes, listening and bandwidth over the period', async () => {
    const now = new Date('2026-12-20T12:00:00Z')
    const ann = await createUser({ name: 'Ann', isAdmin: true })
    const bob = await createUser({ name: 'Bob', disabledAt: now })
    await createUser({ name: 'Listener' })
    const big = await createShow(ann.id, { title: 'Big' })
    const small = await createShow(bob.id, { title: 'Small', private: true })
    const ready = await createEpisode(big.id, { status: 'ready', durationSeconds: 3600, audioSizeBytes: 9000 })
    await createEpisode(big.id, { status: 'failed' })
    const bobs = await createEpisode(small.id, { status: 'ready', durationSeconds: 60, audioSizeBytes: 100 })

    const listen = (episodeId: string, showId: string, type: 'play' | 'download', occurredAt: Date) => ({
      episodeId,
      showId,
      type,
      source: 'web' as const,
      visitorHash: crypto.randomUUID(),
      occurredAt,
    })
    await db.insert(episodeActivity).values([
      listen(ready.id, big.id, 'play', new Date('2026-12-19T10:00:00Z')),
      listen(ready.id, big.id, 'download', new Date('2026-12-18T10:00:00Z')),
      listen(bobs.id, small.id, 'play', new Date('2026-12-18T10:00:00Z')),
      // Before the period.
      listen(bobs.id, small.id, 'play', new Date('2026-10-01T10:00:00Z')),
    ])
    countBytes('out', 'audio', 4000, { episodeId: ready.id }, new Date('2026-12-19T10:00:00Z'))
    countBytes('out', 'hls', 1000, { episodeId: ready.id }, new Date('2026-12-19T11:00:00Z'))
    countBytes('out', 'images', 10, null, new Date('2026-12-19T11:00:00Z'))
    countBytes('out', 'audio', 777, { episodeId: ready.id }, new Date('2026-10-01T10:00:00Z'))
    countBytes('in', 'upload', 2500, { userId: bob.id }, new Date('2026-12-18T10:00:00Z'))
    await flushBandwidth()

    const stats = await getAdminStats(30, now)
    expect(stats.users).toEqual({ total: 3, admins: 1, locked: 1, withShows: 2 })
    expect(stats.shows).toMatchObject({ total: 2, private: 1, following: 0 })
    expect(stats.episodes).toMatchObject({ total: 3, ready: 2, failed: 1, processing: 0, seconds: 3660, audioBytes: 9100 })
    expect(stats.activity.totals).toMatchObject({ play: 2, download: 1 })
    expect(stats.bandwidth.out).toEqual({ audio: 4000, hls: 1000, live: 0, images: 10, total: 5010 })
    expect(stats.bandwidth.in).toEqual({ upload: 2500, download: 0, total: 2500 })
    expect(stats.bandwidth.allTimeOut).toBe(5787)
    expect(stats.bandwidth.daily.find((entry) => entry.day === '2026-12-19')).toEqual({
      day: '2026-12-19',
      audio: 4000,
      streaming: 1000,
      images: 10,
    })

    expect(stats.topShows.map((show) => [show.title, show.listens, show.episodes, show.audioBytes, show.bytesOut])).toEqual([
      ['Big', 2, 2, 9000, 5000],
      ['Small', 1, 1, 100, 0],
    ])
    expect(stats.topUsers.map((user) => [user.name, user.shows, user.episodes, user.audioBytes, user.bytesOut, user.bytesIn])).toEqual([
      ['Ann', 1, 2, 9000, 5000, 0],
      ['Bob', 1, 1, 100, 0, 2500],
    ])
  })

  it('is all zeros on an empty site', async () => {
    const stats = await getAdminStats(7)
    expect(stats.users.total).toBe(0)
    expect(stats.bandwidth.out.total).toBe(0)
    expect(stats.bandwidth.daily).toHaveLength(7)
    expect(stats.topShows).toEqual([])
    expect(stats.topUsers).toEqual([])
  })
})
