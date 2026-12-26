import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { countBytes, countResponse, flushBandwidth, resetBandwidthCounts } from '~/server/bandwidth.server'
import { bandwidthUsage } from '~/server/db/schema'
import { serveEpisodeAudio } from '~/server/episode-audio.server'
import { audioPath } from '~/server/storage.server'
import { resetDb } from '../db'
import { createEpisode, createShow, createUser, db } from '../helpers'

beforeEach(async () => {
  await resetDb(db)
  resetBandwidthCounts()
})

const day = new Date('2026-12-01T10:00:00Z')

async function rows() {
  return (await db.select().from(bandwidthUsage)).sort((a, b) => a.kind.localeCompare(b.kind))
}

describe('counting bandwidth', () => {
  it("adds up an episode's bytes under its show and owner", async () => {
    const user = await createUser()
    const show = await createShow(user.id)
    const first = await createEpisode(show.id)
    const second = await createEpisode(show.id)
    countBytes('out', 'hls', 100, { episodeId: first.id }, day)
    countBytes('out', 'hls', 50, { episodeId: second.id }, day)
    await flushBandwidth()

    expect(await rows()).toEqual([
      { day: '2026-12-01', direction: 'out', kind: 'hls', showId: show.id, userId: user.id, bytes: 150, requests: 2 },
    ])
  })

  it('adds to what an earlier flush wrote', async () => {
    const user = await createUser()
    countBytes('in', 'upload', 1000, { userId: user.id }, day)
    await flushBandwidth()
    countBytes('in', 'upload', 500, { userId: user.id }, day)
    await flushBandwidth()

    expect(await rows()).toMatchObject([{ kind: 'upload', showId: null, userId: user.id, bytes: 1500, requests: 2 }])
  })

  it("keeps site-wide rows apart by day, and live video under the show's owner", async () => {
    const user = await createUser()
    const show = await createShow(user.id)
    countBytes('out', 'images', 10, null, day)
    countBytes('out', 'images', 20, null, day)
    countBytes('out', 'images', 5, null, new Date('2026-12-02T10:00:00Z'))
    countBytes('out', 'live', 70, { showId: show.id }, day)
    await flushBandwidth()
    countBytes('out', 'images', 1, null, day)
    await flushBandwidth()

    const saved = await rows()
    expect(saved.filter((row) => row.kind === 'images').map((row) => [row.day, row.bytes])).toEqual(
      expect.arrayContaining([
        ['2026-12-01', 31],
        ['2026-12-02', 5],
      ]),
    )
    expect(saved.find((row) => row.kind === 'live')).toMatchObject({ showId: show.id, userId: user.id, bytes: 70 })
  })

  it('ignores nothing and unknown lengths', async () => {
    countBytes('out', 'images', 0)
    countBytes('out', 'images', Number.NaN)
    await flushBandwidth()
    expect(await rows()).toEqual([])
  })

  it('counts responses with a body, but not HEAD requests or errors', async () => {
    const ok = () => new Response('hello', { headers: { 'content-length': '5' } })
    countResponse(new Request('https://x.test/a'), ok(), 'images', null)
    countResponse(new Request('https://x.test/a', { method: 'HEAD' }), ok(), 'images', null)
    countResponse(new Request('https://x.test/a'), new Response('nope', { status: 404, headers: { 'content-length': '4' } }), 'images', null)
    await flushBandwidth()
    expect(await rows()).toMatchObject([{ kind: 'images', bytes: 5, requests: 1 }])
  })

  it('counts the bytes of audio served, ranges included', async () => {
    const user = await createUser()
    const show = await createShow(user.id)
    const episode = await createEpisode(show.id, { status: 'ready', audioUrl: '/api/episodes/x/audio' })
    await mkdir(dirname(audioPath(episode.id)), { recursive: true })
    await writeFile(audioPath(episode.id), Buffer.alloc(4000))

    const url = `https://x.test/api/episodes/${episode.id}/audio`
    expect((await serveEpisodeAudio(new Request(url), episode.id)).status).toBe(200)
    expect((await serveEpisodeAudio(new Request(url, { headers: { range: 'bytes=0-999' } }), episode.id)).status).toBe(206)
    await serveEpisodeAudio(new Request(url, { method: 'HEAD' }), episode.id)
    await flushBandwidth()

    expect(await rows()).toMatchObject([{ kind: 'audio', direction: 'out', showId: show.id, bytes: 5000, requests: 2 }])
  })
})
