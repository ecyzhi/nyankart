import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { type MusicCatalog, MusicDeck } from '../src/game/music.ts'
import { defaultSettings, sanitizeSettings } from '../src/game/store.ts'

const CATALOG: MusicCatalog = {
  menu: { id: 'purrfect_menu', title: 'Purrfect Menu', file: 'music/purrfect_menu.mp3', duration: 105 },
  tracks: [
    { id: 'a', title: 'Track A', file: 'music/a.mp3', duration: 100 },
    { id: 'b', title: 'Track B', file: 'music/b.mp3', duration: 110 },
    { id: 'c', title: 'Track C', file: 'music/c.mp3', duration: 120 },
  ],
}

const fixedRng = (seed = 42) => {
  let x = seed >>> 0
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0
    return x / 0x100000000
  }
}

test('music deck keeps Purrfect Menu for menu mode and plays only track songs when racing', () => {
  const deck = new MusicDeck(CATALOG, fixedRng(7))
  assert.equal(deck.mode, 'menu')
  assert.equal(deck.current?.id, 'purrfect_menu')
  assert.equal(deck.index, 0)
  assert.equal(deck.next(), false, 'menu BGM does not skip into racing tracks')

  assert.equal(deck.setMode('track', { fresh: true }), true)
  assert.equal(deck.mode, 'track')
  assert.notEqual(deck.current?.id, 'purrfect_menu')
  assert.equal(deck.index, 1)
  assert.equal(deck.total, 3)

  // Staying in track mode without fresh keeps the current song (e.g. pause -> resume).
  const firstTrack = deck.current?.id
  const changeBefore = deck.changeId
  assert.equal(deck.setMode('track'), false)
  assert.equal(deck.current?.id, firstTrack)
  assert.equal(deck.changeId, changeBefore)

  // Returning to menu restores Purrfect Menu.
  assert.equal(deck.setMode('menu'), true)
  assert.equal(deck.current?.id, 'purrfect_menu')
})

test('track playlist visits every song once before reshuffling and never repeats back-to-back', () => {
  const deck = new MusicDeck(CATALOG, fixedRng(123))
  deck.setMode('track', { fresh: true })
  const firstPass = [deck.current!.id]
  for (let i = 1; i < CATALOG.tracks.length; i++) {
    assert.equal(deck.next(), true)
    firstPass.push(deck.current!.id)
  }
  assert.equal(new Set(firstPass).size, CATALOG.tracks.length)

  // Crossing the end of the bag reshuffles without repeating the last track immediately.
  const lastOfFirstPass = firstPass.at(-1)!
  assert.equal(deck.onEnded(), true)
  assert.equal(deck.index, 1)
  assert.notEqual(deck.current!.id, lastOfFirstPass)

  // Prev wraps cleanly back to the end of the current order and selectTrack jumps directly.
  assert.equal(deck.prev(), true)
  assert.equal(deck.index, CATALOG.tracks.length)
  assert.equal(deck.selectTrack('b'), deck.current!.id !== 'b' || true)
  assert.equal(deck.current!.id, 'b')
})

test('music volume setting defaults and clamps safely during sanitization', () => {
  const defaults = defaultSettings(false)
  assert.ok(defaults.music > 0 && defaults.music <= 1)
  assert.equal(sanitizeSettings({ music: 0.4 }, defaults).music, 0.4)
  assert.equal(sanitizeSettings({ music: 3.5 }, defaults).music, 1)
  assert.equal(sanitizeSettings({ music: -1 }, defaults).music, 0)
  assert.equal(sanitizeSettings({}, defaults).music, defaults.music)
})

test('generated assets/data/music.json references Purrfect Menu and existing MP3 files', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/data/music.json', import.meta.url), 'utf8')) as MusicCatalog
  assert.equal(manifest.menu?.id, 'purrfect_menu')
  assert.equal(manifest.menu?.title, 'Purrfect Menu')
  assert.ok(manifest.tracks.length >= 1, 'expected at least one racing track song')
  for (const song of [manifest.menu!, ...manifest.tracks]) {
    const filePath = new URL(`../assets/${song.file}`, import.meta.url)
    assert.ok(existsSync(filePath), `missing packed music file ${song.file}`)
    assert.ok(song.title.length > 0 && song.duration > 0)
  }
})
