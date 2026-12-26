// How much of MEDIA_DIR each of its folders takes up, for the admin's stats.
// Measured by the daily `disk-use` job (or an admin asking), never on a page
// load: MEDIA_DIR may be a bucket mounted with rclone, where every folder
// listed is a request to the provider, and HLS streams are thousands of
// files. The last measurement is kept as the app's own `__diskUse` setting.
import '@tanstack/react-start/server-only'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { env } from '~/env'
import { db } from '~/server/db/client.server'
import { siteSettings } from '~/server/db/schema'
import { logger } from '~/server/logger.server'
import { internalKeyPrefix } from '~/server/site-settings.server'

export const diskUseKey = `${internalKeyPrefix}diskUse`

const storedDiskUse = z.object({
  measuredAt: z.coerce.date(),
  // Each top-level folder of MEDIA_DIR, in bytes, with how many files.
  folders: z.array(z.object({ name: z.string(), bytes: z.number(), files: z.number() })),
  total: z.number(),
})

export type DiskUseReport = z.infer<typeof storedDiskUse>

// The size and number of the files under a folder, a few folders at a time.
async function measure(path: string): Promise<{ bytes: number; files: number }> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  let bytes = 0
  let files = 0
  const folders: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory()) folders.push(join(path, entry.name))
    else if (entry.isFile()) files++
  }
  // Sizes come from stat, which readdir's entries don't carry.
  const fileNames = entries.filter((entry) => entry.isFile()).map((entry) => join(path, entry.name))
  for (let i = 0; i < fileNames.length; i += 32) {
    const sizes = await Promise.all(fileNames.slice(i, i + 32).map((file) => stat(file).then((s) => s.size, () => 0)))
    for (const size of sizes) bytes += size
  }
  for (let i = 0; i < folders.length; i += 4) {
    for (const inner of await Promise.all(folders.slice(i, i + 4).map(measure))) {
      bytes += inner.bytes
      files += inner.files
    }
  }
  return { bytes, files }
}

let running: Promise<DiskUseReport> | null = null

// Measures MEDIA_DIR and keeps the result. One measurement at a time.
export function measureDiskUse() {
  running ??= (async () => {
    const root = resolve(env.MEDIA_DIR)
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    const folders = []
    for (const entry of entries) {
      if (entry.isDirectory()) folders.push({ name: entry.name, ...(await measure(join(root, entry.name))) })
    }
    folders.sort((a, b) => b.bytes - a.bytes)
    const report: DiskUseReport = {
      measuredAt: new Date(),
      folders,
      total: folders.reduce((sum, folder) => sum + folder.bytes, 0),
    }
    const value = { ...report, measuredAt: report.measuredAt.toISOString() }
    await db
      .insert(siteSettings)
      .values({ key: diskUseKey, value })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value, updatedAt: new Date() } })
    logger.info({ total: report.total }, 'Measured disk use')
    return report
  })().finally(() => {
    running = null
  })
  return running
}

export function measuringDiskUse() {
  return running !== null
}

// The last measurement, or null before the first.
export async function lastDiskUse(): Promise<DiskUseReport | null> {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, diskUseKey))
  const parsed = storedDiskUse.safeParse(row?.value)
  return parsed.success ? parsed.data : null
}
