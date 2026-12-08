"use client"

import { Howl, Howler } from "howler"
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings, type CharacterId } from "./types"

export type ArenaSoundKey =
  | "bgm"
  | "punch"
  | "kick"
  | "hit"
  | "jump"
  | "dodge"
  | "step"
  | "block"
  | "special"
  | "elimination"
  | "victory"
  | "countdown"
  | "round_start"
  | "select"
  | "combo"

export interface PlaySoundOptions {
  characterId?: CharacterId
  pan?: number // -1 (left) .. 0 (center) .. +1 (right)
  comboCount?: number
  rate?: number
}

const SAMPLE_RATE = 24000

const CHARACTER_AUDIO_PROFILES: Record<
  CharacterId,
  {
    basePitch: number
    waveMix: "plasma" | "heavy" | "blade" | "solar"
    punchHarmonic: number
    specialNotes: number[]
    stepPitch: number
  }
> = {
  "cyber-striker": {
    basePitch: 1.0,
    waveMix: "plasma",
    punchHarmonic: 2.0,
    specialNotes: [220, 440, 660, 880],
    stepPitch: 120,
  },
  "titan-vanguard": {
    basePitch: 0.62,
    waveMix: "heavy",
    punchHarmonic: 1.5,
    specialNotes: [65, 98, 130, 82],
    stepPitch: 74,
  },
  "shadow-ronin": {
    basePitch: 1.32,
    waveMix: "blade",
    punchHarmonic: 3.1,
    specialNotes: [520, 780, 1040, 1560],
    stepPitch: 165,
  },
  "nova-spark": {
    basePitch: 1.18,
    waveMix: "solar",
    punchHarmonic: 2.5,
    specialNotes: [392, 523.25, 659.25, 783.99],
    stepPitch: 142,
  },
}

const CHARACTER_SOUND_KEYS = new Set<ArenaSoundKey>([
  "punch",
  "kick",
  "hit",
  "jump",
  "dodge",
  "step",
  "block",
  "special",
  "select",
])

function encodeWavBase64(samples: Float32Array, sampleRate = SAMPLE_RATE): string {
  try {
    const numSamples = samples.length
    const buffer = new ArrayBuffer(44 + numSamples * 2)
    const view = new DataView(buffer)

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i))
      }
    }

    writeStr(0, "RIFF")
    view.setUint32(4, 36 + numSamples * 2, true)
    writeStr(8, "WAVE")
    writeStr(12, "fmt ")
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeStr(36, "data")
    view.setUint32(40, numSamples * 2, true)

    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]))
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }

    const bytes = new Uint8Array(buffer)
    let binary = ""
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return `data:audio/wav;base64,${btoa(binary)}`
  } catch {
    return ""
  }
}

function synthSamples(durationSec: number, fn: (t: number, progress: number) => number): Float32Array {
  const len = Math.floor(SAMPLE_RATE * durationSec)
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE
    out[i] = fn(t, i / len)
  }
  return out
}

function timbreWave(mode: "plasma" | "heavy" | "blade" | "solar", freq: number, t: number): number {
  const w = 2 * Math.PI * freq * t
  switch (mode) {
    case "plasma": {
      // Crisp FM electric zap
      const mod = Math.sin(w * 2.5) * 1.4
      return Math.sin(w + mod) * 0.72 + Math.sin(w * 2) * 0.25
    }
    case "heavy": {
      // Deep saturated sub-bass + metallic punch
      const raw = Math.sin(w) * 0.85 + Math.sin(w * 0.5) * 0.55
      return Math.tanh(raw * 1.8) * 0.85
    }
    case "blade": {
      // Sharp harmonic saw-like slice
      return (
        Math.sin(w) * 0.55 +
        Math.sin(w * 2) * 0.32 +
        Math.sin(w * 3.5) * 0.22 +
        Math.sin(w * 5.2) * 0.14
      )
    }
    case "solar": {
      // Bright crystalline bell/chime + warm fifth
      return (
        Math.sin(w) * 0.6 +
        Math.sin(w * 1.5) * 0.35 +
        Math.sin(w * 3.0) * 0.22
      )
    }
  }
}

function buildSoundDataUri(key: ArenaSoundKey, characterId: CharacterId = "cyber-striker"): string {
  const prof = CHARACTER_AUDIO_PROFILES[characterId] || CHARACTER_AUDIO_PROFILES["cyber-striker"]
  const pitch = prof.basePitch
  const mode = prof.waveMix

  switch (key) {
    case "punch":
      return encodeWavBase64(
        synthSamples(mode === "heavy" ? 0.19 : 0.14, (t, p) => {
          const freq = (260 * pitch) * Math.pow(0.24, p)
          const body = timbreWave(mode, freq, t)
          const snap = (Math.random() * 2 - 1) * (mode === "blade" ? 0.48 : 0.32)
          const ring = Math.sin(2 * Math.PI * freq * prof.punchHarmonic * t) * 0.24 * (1 - p)
          return (body * 0.72 + snap + ring) * Math.exp(-p * (mode === "heavy" ? 4.2 : 5.5))
        })
      )

    case "kick":
      return encodeWavBase64(
        synthSamples(mode === "heavy" ? 0.28 : 0.22, (t, p) => {
          const freq = (195 * pitch) * Math.pow(0.18, p)
          const body = timbreWave(mode, freq, t)
          const whoosh = (Math.random() * 2 - 1) * (mode === "blade" ? 0.52 : 0.38)
          const sub = Math.sin(2 * Math.PI * 68 * pitch * t) * (mode === "heavy" ? 0.55 : 0.25)
          return (body * 0.72 + whoosh + sub) * Math.exp(-p * 4.2)
        })
      )

    case "hit":
      return encodeWavBase64(
        synthSamples(0.2, (t, p) => {
          const freq = (155 - 95 * p) * pitch
          const thud = timbreWave(mode, freq, t)
          const crack = (Math.random() * 2 - 1) * 0.55
          return (thud * 0.68 + crack) * Math.exp(-p * 5.8)
        })
      )

    case "jump":
      return encodeWavBase64(
        synthSamples(0.2, (t, p) => {
          const f = (210 + 420 * p) * pitch
          return timbreWave(mode, f, t) * 0.48 * (1 - p)
        })
      )

    case "dodge":
      return encodeWavBase64(
        synthSamples(0.18, (t, p) => {
          const whoosh = (Math.random() * 2 - 1) * (mode === "blade" ? 0.45 : 0.32)
          const f = (520 - 280 * p) * pitch
          const tone = timbreWave(mode, f, t) * 0.42
          return (whoosh + tone) * Math.exp(-p * 3.8)
        })
      )

    case "step":
      return encodeWavBase64(
        synthSamples(mode === "heavy" ? 0.085 : 0.055, (t, p) => {
          const thump = Math.sin(2 * Math.PI * prof.stepPitch * (1 - p * 0.4) * t) * (mode === "heavy" ? 0.38 : 0.22)
          const grit = (Math.random() * 2 - 1) * (mode === "blade" ? 0.08 : 0.14)
          return (thump + grit) * Math.exp(-p * (mode === "heavy" ? 6.5 : 8.5))
        })
      )

    case "block":
      return encodeWavBase64(
        synthSamples(0.24, (t, p) => {
          const base = 460 * pitch
          const metallic =
            timbreWave(mode, base, t) * 0.45 +
            Math.sin(2 * Math.PI * base * 1.52 * t) * 0.32 +
            Math.sin(2 * Math.PI * base * 2.24 * t) * 0.24
          return metallic * Math.exp(-p * 5.2)
        })
      )

    case "special":
      return encodeWavBase64(
        synthSamples(0.65, (t, p) => {
          const notes = prof.specialNotes
          const idx = Math.min(notes.length - 1, Math.floor(p * notes.length))
          const f = notes[idx]
          const sweep = (140 + 620 * Math.sin(p * Math.PI)) * pitch
          const sub = Math.sin(2 * Math.PI * (mode === "heavy" ? 52 : 84) * t) * (mode === "heavy" ? 0.65 : 0.42)
          const lead = timbreWave(mode, f, t) * 0.5
          const charge = timbreWave(mode, sweep, t) * 0.32
          const crackle = (Math.random() * 2 - 1) * (mode === "blade" ? 0.22 : 0.12) * (1 - p)
          return Math.tanh((sub + lead + charge + crackle) * 1.2) * Math.exp(-p * 2.1)
        })
      )

    case "select":
      return encodeWavBase64(
        synthSamples(0.36, (t, p) => {
          const notes = prof.specialNotes
          const idx = Math.min(notes.length - 1, Math.floor(p * notes.length))
          const env = Math.exp(-((p * notes.length) % 1) * 2.2) * (1 - p * 0.15)
          return timbreWave(mode, notes[idx], t) * 0.45 * env
        })
      )

    case "combo":
      return encodeWavBase64(
        synthSamples(0.22, (t, p) => {
          const f1 = 587.33
          const f2 = 880
          const f = p < 0.45 ? f1 : f2
          return (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 2 * t) * 0.2) * Math.exp(-p * 4.5)
        })
      )

    case "elimination":
      return encodeWavBase64(
        synthSamples(0.62, (t, p) => {
          const freq = 440 * Math.pow(0.16, p)
          const tone = Math.sin(2 * Math.PI * freq * t) + 0.5 * Math.sin(2 * Math.PI * freq * 0.5 * t)
          const crash = (Math.random() * 2 - 1) * 0.25 * Math.exp(-p * 4)
          return (tone * 0.5 + crash) * Math.exp(-p * 2.6)
        })
      )

    case "victory":
      return encodeWavBase64(
        synthSamples(0.95, (t, p) => {
          const notes = [523.25, 659.25, 783.99, 1046.5]
          const idx = Math.min(3, Math.floor(p * 4))
          const f = notes[idx]
          const env = Math.exp(-((p * 4) % 1) * 2.2) * (1 - p * 0.15)
          return (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2 * t)) * 0.45 * env
        })
      )

    case "countdown":
      return encodeWavBase64(
        synthSamples(0.16, (t, p) => (Math.sin(2 * Math.PI * 660 * t) + 0.3 * Math.sin(2 * Math.PI * 1320 * t)) * 0.42 * Math.exp(-p * 5))
      )

    case "round_start":
      return encodeWavBase64(
        synthSamples(0.42, (t, p) => {
          const f = p < 0.4 ? 523.25 : 1046.5
          return (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 1.5 * t) * 0.25) * Math.exp(-p * 2.8)
        })
      )

    case "bgm":
      // 4-second energetic 120 BPM cyber-arena synthwave loop
      return encodeWavBase64(
        synthSamples(4.0, (t) => {
          const bassNotes = [110, 110, 130.81, 146.83, 110, 110, 98.0, 164.81]
          const arpNotes = [220, 261.63, 329.63, 440, 220, 293.66, 392.0, 523.25]
          const step8 = Math.floor(t * 2) % bassNotes.length
          const beatPos = (t * 2) % 1 // 2 beats/sec = 120 BPM
          const sixteenth = (t * 4) % 1
          const arpIdx = Math.floor(t * 4) % arpNotes.length

          // Punchy kick on every beat
          const kickFreq = 135 * Math.exp(-beatPos * 14) + 42
          const kick = Math.sin(2 * Math.PI * kickFreq * beatPos) * 0.36 * Math.exp(-beatPos * 6.5)

          // Crisp offbeat hi-hat
          const hatEnv = sixteenth > 0.45 ? Math.exp(-(sixteenth - 0.45) * 28) : 0
          const hat = (Math.random() * 2 - 1) * 0.08 * hatEnv

          // Driving synth bass
          const bf = bassNotes[step8]
          const bass = (Math.sin(2 * Math.PI * bf * t) + 0.35 * Math.sin(2 * Math.PI * bf * 2 * t)) * 0.2 * Math.exp(-beatPos * 2.2)

          // Shimmering cyber arpeggio
          const af = arpNotes[arpIdx]
          const arp = Math.sin(2 * Math.PI * af * t) * 0.08 * Math.exp(-sixteenth * 4.5)

          return Math.tanh((kick + hat + bass + arp) * 1.1)
        })
      )
  }
}

class ArenaSoundManager {
  private howls = new Map<string, Howl>()
  private settings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS }
  private bgmPlaying = false
  private initialized = false
  private lastStepAt = 0

  public unlockAudio() {
    try {
      const ctx = (Howler as any)?.ctx as AudioContext | undefined
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {})
      }
    } catch {}
  }

  private getOrCreateHowl(key: ArenaSoundKey, characterId: CharacterId = "cyber-striker"): Howl | null {
    const cacheKey = CHARACTER_SOUND_KEYS.has(key) ? `${characterId}:${key}` : key
    const existing = this.howls.get(cacheKey)
    if (existing) return existing

    const src = buildSoundDataUri(key, characterId)
    if (!src) return null

    const howl = new Howl({
      src: [src],
      loop: key === "bgm",
      volume: key === "bgm" ? this.getMusicVol() : this.getSfxVol(),
      onloaderror: () => {},
      onplayerror: () => {
        this.unlockAudio()
      },
    })
    this.howls.set(cacheKey, howl)
    return howl
  }

  public init() {
    if (this.initialized || typeof window === "undefined") return
    this.initialized = true

    try {
      this.settings = this.loadSettings()
      this.applyVolumes()

      const globalKeys: ArenaSoundKey[] = ["bgm", "elimination", "victory", "countdown", "round_start", "combo"]
      for (const k of globalKeys) {
        this.getOrCreateHowl(k)
      }
      // Pre-warm default character SFX so first combat input is instant
      const prewarmChars: CharacterId[] = ["cyber-striker", "titan-vanguard", "shadow-ronin", "nova-spark"]
      const coreSfx: ArenaSoundKey[] = ["punch", "kick", "hit", "block", "special", "jump", "dodge", "step"]
      for (const cid of prewarmChars) {
        for (const sfx of coreSfx) {
          this.getOrCreateHowl(sfx, cid)
        }
      }
    } catch {}
  }

  public loadSettings(): AudioSettings {
    if (typeof window === "undefined") return { ...DEFAULT_AUDIO_SETTINGS }
    try {
      const raw = localStorage.getItem("arena_3d_audio_settings")
      if (raw) {
        const parsed = JSON.parse(raw)
        return {
          masterVolume: Number.isFinite(Number(parsed?.masterVolume)) ? Math.max(0, Math.min(1, Number(parsed.masterVolume))) : DEFAULT_AUDIO_SETTINGS.masterVolume,
          musicVolume: Number.isFinite(Number(parsed?.musicVolume)) ? Math.max(0, Math.min(1, Number(parsed.musicVolume))) : DEFAULT_AUDIO_SETTINGS.musicVolume,
          sfxVolume: Number.isFinite(Number(parsed?.sfxVolume)) ? Math.max(0, Math.min(1, Number(parsed.sfxVolume))) : DEFAULT_AUDIO_SETTINGS.sfxVolume,
          muted: Boolean(parsed?.muted),
        }
      }
    } catch {}
    return { ...DEFAULT_AUDIO_SETTINGS }
  }

  public getSettings(): AudioSettings {
    return { ...this.settings }
  }

  public updateSettings(next: Partial<AudioSettings>) {
    try {
      this.settings = { ...this.settings, ...next }
      try {
        localStorage.setItem("arena_3d_audio_settings", JSON.stringify(this.settings))
      } catch {}
      this.applyVolumes()
    } catch {}
  }

  private getMusicVol(): number {
    if (this.settings.muted) return 0
    return Math.max(0, Math.min(1, this.settings.masterVolume * this.settings.musicVolume))
  }

  private getSfxVol(): number {
    if (this.settings.muted) return 0
    return Math.max(0, Math.min(1, this.settings.masterVolume * this.settings.sfxVolume))
  }

  private applyVolumes() {
    try {
      Howler.mute(this.settings.muted)
      Howler.volume(this.settings.masterVolume)
      for (const [k, howl] of this.howls.entries()) {
        howl.volume(k === "bgm" ? this.getMusicVol() : this.getSfxVol())
      }
    } catch {}
  }

  public startMusic() {
    try {
      this.init()
      this.unlockAudio()
      const bgm = this.getOrCreateHowl("bgm")
      if (bgm && !this.bgmPlaying) {
        this.bgmPlaying = true
        bgm.volume(this.getMusicVol())
        bgm.play()
      }
    } catch {}
  }

  public stopMusic() {
    try {
      const bgm = this.howls.get("bgm")
      if (bgm && this.bgmPlaying) {
        bgm.stop()
        this.bgmPlaying = false
      }
    } catch {}
  }

  public playStep(sprinting: boolean, characterId: CharacterId = "cyber-striker", pan = 0) {
    try {
      const now = Date.now()
      const interval = sprinting ? 220 : 350
      if (now - this.lastStepAt < interval) return
      this.lastStepAt = now
      this.play("step", {
        characterId,
        pan,
        rate: (sprinting ? 1.12 : 0.96) + (Math.random() - 0.5) * 0.08,
      })
    } catch {}
  }

  public playCharacterSelect(characterId: CharacterId) {
    this.play("select", { characterId })
  }

  public playCombo(comboCount: number) {
    if (comboCount < 2) return
    const rate = Math.min(1.55, 0.95 + comboCount * 0.08)
    this.play("combo", { rate })
  }

  public play(key: Exclude<ArenaSoundKey, "bgm">, opts: PlaySoundOptions = {}) {
    try {
      this.init()
      this.unlockAudio()
      if (this.settings.muted) return
      const charId = opts.characterId || "cyber-striker"
      const h = this.getOrCreateHowl(key, charId)
      if (h) {
        h.volume(this.getSfxVol())
        const id = h.play()
        if (typeof opts.pan === "number" && Number.isFinite(opts.pan)) {
          h.stereo(Math.max(-0.85, Math.min(0.85, opts.pan)), id)
        }
        if (typeof opts.rate === "number" && Number.isFinite(opts.rate)) {
          h.rate(Math.max(0.5, Math.min(2.0, opts.rate)), id)
        } else if (key === "punch" || key === "kick" || key === "hit") {
          h.rate(0.94 + Math.random() * 0.12, id)
        }
      }
    } catch {}
  }
}

export const arenaSoundManager = new ArenaSoundManager()
