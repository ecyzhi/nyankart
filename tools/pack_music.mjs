// Turns uncompressed songs in raw/music into small MP3 files in assets/music and writes assets/data/music.json:
//   node tools/pack_music.mjs [--force]
// Uses ffmpeg when installed, or Windows' built-in Media Foundation encoder on Windows.
// "Purrfect Menu" is kept for the menu; every other song joins the racing playlist.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAW = fileURLToPath(new URL('../raw/music', import.meta.url))
const OUT = fileURLToPath(new URL('../assets/music', import.meta.url))
const DATA = fileURLToPath(new URL('../assets/data/music.json', import.meta.url))
const MENU_ID = 'purrfect_menu'
const BITRATE = 128000
const force = process.argv.includes('--force')

const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

/** Reads sample rate and duration directly from a PCM WAV header. */
function wavInfo(path) {
  const b = readFileSync(path)
  let sampleRate = 48000, byteRate = 192000, dataSize = b.length
  let offset = 12
  while (offset + 8 <= b.length) {
    const id = b.toString('ascii', offset, offset + 4)
    const size = b.readUInt32LE(offset + 4)
    if (id === 'fmt ' && size >= 16) {
      sampleRate = b.readUInt32LE(offset + 12)
      byteRate = b.readUInt32LE(offset + 16)
    } else if (id === 'data') {
      dataSize = size
      break
    }
    offset += 8 + size + (size & 1)
  }
  return { sampleRate, duration: +(dataSize / Math.max(byteRate, 1)).toFixed(1) }
}

const hasFfmpeg = () => spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

function encodeWindows(jobs) {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskOp = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$asTaskProg = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress\`1' })[0]
function Await-Op($op, $type) { $t = $asTaskOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.GetAwaiter().GetResult() }
function Await-Prog($op, $type) { $t = $asTaskProg.MakeGenericMethod($type).Invoke($null, @($op)); $t.GetAwaiter().GetResult() }
[Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.MediaProperties.AudioEncodingQuality, Windows.Media.MediaProperties, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
foreach ($job in ($env:MUSIC_JOBS | ConvertFrom-Json)) {
  $tc = New-Object Windows.Media.Transcoding.MediaTranscoder
  $tc.HardwareAccelerationEnabled = $false
  $inBytes = [System.IO.File]::ReadAllBytes($job.src)
  $inMs = New-Object System.IO.MemoryStream(,$inBytes)
  $outRas = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $inRas = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($inMs)
  try {
    $prof = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp3([Windows.Media.MediaProperties.AudioEncodingQuality]::High)
    $prof.Audio.Bitrate = [uint32]$job.bitrate
    $prof.Audio.SampleRate = [uint32]$job.sampleRate
    $prep = Await-Op ($tc.PrepareStreamTranscodeAsync($inRas, $outRas, $prof)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
    if (-not $prep.CanTranscode) { throw "Cannot transcode $($job.src): $($prep.FailureReason)" }
    Await-Prog ($prep.TranscodeAsync()) ([double]) | Out-Null
    $outRas.Seek(0)
    $netOut = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($outRas)
    $outFs = [System.IO.File]::Create($job.dst)
    try { $netOut.CopyTo($outFs) } finally { $outFs.Dispose(); $netOut.Dispose() }
  } finally {
    $inRas.Dispose(); $outRas.Dispose(); $inMs.Dispose()
  }
}
[Environment]::Exit(0)
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  execFileSync('powershell', ['-NoProfile', '-EncodedCommand', encoded], {
    stdio: 'inherit',
    env: { ...process.env, MUSIC_JOBS: JSON.stringify(jobs) },
  })
}

function encodeFfmpeg(jobs) {
  for (const job of jobs) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', job.src, '-vn', '-ar', String(job.sampleRate), '-b:a', `${Math.round(job.bitrate / 1000)}k`, job.dst], { stdio: 'inherit' })
  }
}

mkdirSync(OUT, { recursive: true })
if (!existsSync(RAW)) {
  console.log('No raw/music folder found.')
  process.exit(0)
}

const wavs = readdirSync(RAW).filter(f => extname(f).toLowerCase() === '.wav').sort((a, b) => a.localeCompare(b))
const songs = []
const encodeJobs = []
const keepFiles = new Set()

for (const file of wavs) {
  const title = basename(file, extname(file)).trim()
  const id = slug(title)
  const outName = `${id}.mp3`
  const src = join(RAW, file)
  const dst = join(OUT, outName)
  const info = wavInfo(src)
  keepFiles.add(outName)
  songs.push({ id, title, file: `music/${outName}`, duration: info.duration, src, dst })
  const stale = force || !existsSync(dst) || statSync(dst).mtimeMs < statSync(src).mtimeMs
  if (stale) encodeJobs.push({ src, dst, bitrate: BITRATE, sampleRate: info.sampleRate })
}

if (encodeJobs.length > 0) {
  if (hasFfmpeg()) encodeFfmpeg(encodeJobs)
  else if (process.platform === 'win32') encodeWindows(encodeJobs)
  else throw new Error('Install ffmpeg to convert raw/music/*.wav to assets/music/*.mp3')
}

for (const existing of readdirSync(OUT)) {
  if (existing.endsWith('.mp3') && !keepFiles.has(existing)) unlinkSync(join(OUT, existing))
}

let rawTotal = 0, outTotal = 0
for (const s of songs) {
  const before = statSync(s.src).size, after = statSync(s.dst).size
  rawTotal += before
  outTotal += after
  console.log(s.title.padEnd(24), `${(before / 1e6).toFixed(2)} -> ${(after / 1e6).toFixed(2)} MB`, `(${s.duration}s)`)
}
console.log('TOTAL'.padEnd(24), `${(rawTotal / 1e6).toFixed(2)} -> ${(outTotal / 1e6).toFixed(2)} MB`)

const strip = ({ id, title, file, duration }) => ({ id, title, file, duration })
const menu = songs.find(s => s.id === MENU_ID) ?? songs[0] ?? null
const tracks = songs.filter(s => s !== menu).map(strip)
const manifest = {
  about: 'Made by tools/pack_music.mjs from raw/music. Purrfect Menu plays in menus; the rest play on tracks.',
  menu: menu ? strip(menu) : null,
  tracks,
}
writeFileSync(DATA, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Wrote assets/data/music.json (menu: ${menu?.title ?? 'none'}, tracks: ${tracks.length})`)
