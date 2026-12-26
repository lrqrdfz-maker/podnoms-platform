import { useEffect, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { countryName, DailyChart, TopList } from '~/components/activity-panel'
import { Button } from '~/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '~/components/ui/chart'
import { Skeleton } from '~/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { fetchAdminStats, measureAdminDiskUse } from '~/functions/admin'
import { activityPeriods } from '~/lib/activity-schema'
import { formatBytes, formatDateTime, formatLength } from '~/lib/format'
import { showPath } from '~/lib/paths'

type Period = (typeof activityPeriods)[number]
type Stats = Awaited<ReturnType<typeof fetchAdminStats>>

const number = new Intl.NumberFormat('en')
const dayLabel = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' })

// formatBytes rounds anything up to 1 KB; nothing at all should say so.
const bytes = (value: number) => (value > 0 ? formatBytes(value) : '0')

// Downloads in the activity chart's orange; streaming in its blue. Checked
// for contrast and colour-blind separation in both themes.
const bandwidthConfig = {
  audio: { label: 'MP3 downloads', theme: { light: '#eb6834', dark: '#d95926' } },
  streaming: { label: 'Streaming', theme: { light: '#2a78d6', dark: '#3987e5' } },
  images: { label: 'Images', theme: { light: '#00b894', dark: '#00a888' } },
} satisfies ChartConfig

// The admin page's Overview tab. Fetched when shown, so the rest of the
// admin page doesn't wait for it.
export function AdminStats() {
  const [days, setDays] = useState<Period>(30)
  const [stats, setStats] = useState<Stats | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    setFailed(false)
    fetchAdminStats({ data: { days } }).then(
      (result) => current && setStats(result),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [days, reload])

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-end">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={String(days)}
          onValueChange={(value) => value && setDays(Number(value) as Period)}
          aria-label="Period"
        >
          {activityPeriods.map((period) => (
            <ToggleGroupItem key={period} value={String(period)}>
              {period} days
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {failed ? (
        <p className="text-sm text-muted-foreground">Couldn't load the stats. Try again later.</p>
      ) : !stats ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <Overview stats={stats} onChanged={() => setReload((n) => n + 1)} />
      )}
    </div>
  )
}

function Overview({ stats, onChanged }: { stats: Stats; onChanged: () => void }) {
  const { users, shows, episodes, activity, bandwidth, disk } = stats
  const period = `last ${stats.days} days`
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Users" value={number.format(users.total)}>
          {number.format(users.withShows)} with shows · {number.format(users.admins)} admin
          {users.admins === 1 ? '' : 's'}
          {users.locked > 0 && ` · ${number.format(users.locked)} disabled or on hold`}
        </Tile>
        <Tile label="Shows" value={number.format(shows.total)}>
          {number.format(shows.new)} new · {number.format(shows.private)} private · {number.format(shows.following)} from
          channels
        </Tile>
        <Tile label="Episodes" value={number.format(episodes.total)}>
          {episodes.seconds > 0 ? formatLength(episodes.seconds) : 'No audio'} · {number.format(episodes.new)} new
          {episodes.processing > 0 && ` · ${number.format(episodes.processing)} processing`}
          {episodes.failed > 0 && ` · ${number.format(episodes.failed)} failed`}
        </Tile>
        <Tile label="Disk use" value={disk.report ? bytes(disk.report.total) : 'Not measured'}>
          {bytes(episodes.audioBytes)} of MP3s
        </Tile>
        <Tile label="Plays" value={number.format(activity.totals.play)}>
          {period}
        </Tile>
        <Tile label="Downloads" value={number.format(activity.totals.download)}>
          {period}
        </Tile>
        <Tile label="Sent" value={bytes(bandwidth.out.total)}>
          {period} · {bytes(bandwidth.allTimeOut)} in all
        </Tile>
        <Tile label="Received" value={bytes(bandwidth.in.total)}>
          {bytes(bandwidth.in.upload)} uploaded · {bytes(bandwidth.in.download)} from platforms
        </Tile>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Listening</CardTitle>
            <CardDescription>Plays and downloads across every show.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <DailyChart daily={activity.daily} />
            <div className="grid gap-5 sm:grid-cols-2">
              <TopList
                title="Countries"
                rows={activity.countries.map((row) => ({ ...row, label: countryName(row.value) }))}
                footnote="Locations from GeoLite2 data created by MaxMind."
              />
              <TopList title="Apps" rows={activity.clients.map((row) => ({ ...row, label: row.value }))} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Bandwidth</CardTitle>
            <CardDescription>What the server sent. Anything a CDN serves from its cache isn't counted.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <BandwidthChart daily={bandwidth.daily} />
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
              <Row label="MP3 downloads" value={bytes(bandwidth.out.audio)} />
              <Row label="Episode streams" value={bytes(bandwidth.out.hls)} />
              <Row label="Live video" value={bytes(bandwidth.out.live)} />
              <Row label="Images" value={bytes(bandwidth.out.images)} />
            </dl>
          </CardContent>
        </Card>
      </div>

      <DiskUse disk={disk} onChanged={onChanged} />
      <TopShows shows={stats.topShows} period={period} />
      <TopUsers users={stats.topUsers} period={period} />
    </>
  )
}

function Tile({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="flex flex-col gap-1">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </CardContent>
    </Card>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}

// Bytes sent per day, stacked by what they were.
function BandwidthChart({ daily }: { daily: Stats['bandwidth']['daily'] }) {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="sr-only">Bytes sent per day</figcaption>
      <ChartContainer config={bandwidthConfig} className="aspect-auto h-56 w-full">
        <BarChart data={daily} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={24}
            tickFormatter={(day: string) => dayLabel.format(new Date(day))}
          />
          <YAxis tickLine={false} axisLine={false} width={64} tickFormatter={(value: number) => bytes(value)} />
          <ChartTooltip
            cursor={{ fillOpacity: 0.5 }}
            content={
              <ChartTooltipContent
                labelFormatter={(day) => dayLabel.format(new Date(String(day)))}
                formatter={(value, name) => (
                  <div className="flex flex-1 justify-between gap-3">
                    <span className="text-muted-foreground">
                      {bandwidthConfig[name as keyof typeof bandwidthConfig]?.label ?? name}
                    </span>
                    <span className="font-mono tabular-nums">{bytes(Number(value))}</span>
                  </div>
                )}
              />
            }
          />
          <ChartLegend verticalAlign="top" content={<ChartLegendContent className="justify-end pt-0 pb-3" />} />
          {/* The card-coloured stroke is the gap between the stacked segments. */}
          <Bar dataKey="audio" stackId="bytes" fill="var(--color-audio)" stroke="var(--card)" strokeWidth={2} maxBarSize={24} />
          <Bar dataKey="streaming" stackId="bytes" fill="var(--color-streaming)" stroke="var(--card)" strokeWidth={2} maxBarSize={24} />
          <Bar
            dataKey="images"
            stackId="bytes"
            fill="var(--color-images)"
            stroke="var(--card)"
            strokeWidth={2}
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
          />
        </BarChart>
      </ChartContainer>
      {/* The chart's numbers, for screen readers. */}
      <table className="sr-only">
        <caption>Bytes sent per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">MP3 downloads</th>
            <th scope="col">Streaming</th>
            <th scope="col">Images</th>
          </tr>
        </thead>
        <tbody>
          {daily.map((entry) => (
            <tr key={entry.day}>
              <th scope="row">{dayLabel.format(new Date(entry.day))}</th>
              <td>{bytes(entry.audio)}</td>
              <td>{bytes(entry.streaming)}</td>
              <td>{bytes(entry.images)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

// MEDIA_DIR's folders as last measured, largest first.
function DiskUse({ disk, onChanged }: { disk: Stats['disk']; onChanged: () => void }) {
  const [asked, setAsked] = useState(false)
  const measuring = disk.measuring || asked
  const largest = disk.report?.folders[0]?.bytes ?? 0

  async function measure() {
    setAsked(true)
    try {
      await measureAdminDiskUse()
    } catch {
      setAsked(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Disk use</CardTitle>
        <CardDescription>
          {disk.report ? `Measured ${formatDateTime(disk.report.measuredAt)}. ` : ''}Measured every night.
        </CardDescription>
        <CardAction className="flex items-center gap-2">
          {asked && (
            <Button size="sm" variant="ghost" onClick={onChanged}>
              Reload
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={measuring} onClick={() => void measure()}>
            {measuring ? 'Measuring…' : 'Measure now'}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {!disk.report ? (
          <p className="text-sm text-muted-foreground">Not measured yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Folder</TableHead>
                <TableHead className="w-1/3">
                  <span className="sr-only">Share</span>
                </TableHead>
                <TableHead className="text-end">Files</TableHead>
                <TableHead className="text-end">Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {disk.report.folders.map((folder) => (
                <TableRow key={folder.name}>
                  <TableCell className="font-mono text-sm">{folder.name}</TableCell>
                  <TableCell>
                    <div className="h-1.5 rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${largest ? Math.max(1, (folder.bytes / largest) * 100) : 0}%` }}
                      />
                    </div>
                  </TableCell>
                  <TableCell className="text-end text-muted-foreground tabular-nums">{number.format(folder.files)}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(folder.bytes)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function TopShows({ shows, period }: { shows: Stats['topShows']; period: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top shows</CardTitle>
        <CardDescription>By plays and downloads, {period}.</CardDescription>
      </CardHeader>
      <CardContent>
        {shows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No plays or downloads yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Show</TableHead>
                <TableHead className="text-end">Plays and downloads</TableHead>
                <TableHead className="text-end">Episodes</TableHead>
                <TableHead className="text-end">MP3s</TableHead>
                <TableHead className="text-end">Sent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shows.map((show) => (
                <TableRow key={show.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <a href={showPath(show)} className="font-medium hover:underline">
                        {show.title}
                      </a>
                      <span className="text-xs text-muted-foreground">{show.ownerName ?? show.ownerSlug}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{number.format(show.listens)}</TableCell>
                  <TableCell className="text-end tabular-nums">{number.format(show.episodes)}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(show.audioBytes)}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(show.bytesOut)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function TopUsers({ users, period }: { users: Stats['topUsers']; period: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top users</CardTitle>
        <CardDescription>By the room their MP3s take. Sent and received are for the {period}.</CardDescription>
      </CardHeader>
      <CardContent>
        {users.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one has a show yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead className="text-end">Shows</TableHead>
                <TableHead className="text-end">Episodes</TableHead>
                <TableHead className="text-end">Audio</TableHead>
                <TableHead className="text-end">MP3s</TableHead>
                <TableHead className="text-end">Sent</TableHead>
                <TableHead className="text-end">Received</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    <Link to="/admin/users/$userId" params={{ userId: user.id }} className="font-medium hover:underline">
                      {user.name ?? user.email}
                    </Link>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{number.format(user.shows)}</TableCell>
                  <TableCell className="text-end tabular-nums">{number.format(user.episodes)}</TableCell>
                  <TableCell className="text-end tabular-nums">{user.seconds > 0 ? formatLength(user.seconds) : '–'}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(user.audioBytes)}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(user.bytesOut)}</TableCell>
                  <TableCell className="text-end tabular-nums">{bytes(user.bytesIn)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
