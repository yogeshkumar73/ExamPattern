"use client"

import { Howl, Howler } from "howler"
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "./types"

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

const SAMPLE_RATE = 22050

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

function buildSoundDataUri(key: ArenaSoundKey): string {
  switch (key) {
    case "punch":
      return encodeWavBase64(
        synthSamples(0.14, (t, p) => {
          const freq = 260 * Math.pow(0.25, p)
          const noise = (Math.random() * 2 - 1) * 0.35
          return (Math.sin(2 * Math.PI * freq * t) * 0.7 + noise) * Math.exp(-p * 5)
        })
      )
    case "kick":
      return encodeWavBase64(
        synthSamples(0.22, (t, p) => {
          const freq = 180 * Math.pow(0.2, p)
          const noise = (Math.random() * 2 - 1) * 0.45
          return (Math.sin(2 * Math.PI * freq * t) * 0.8 + noise) * Math.exp(-p * 4.5)
        })
      )
    case "hit":
      return encodeWavBase64(
        synthSamples(0.18, (t, p) => {
          const freq = 140 - 90 * p
          const thud = Math.sin(2 * Math.PI * freq * t)
          const crack = (Math.random() * 2 - 1) * 0.5
          return (thud * 0.7 + crack) * Math.exp(-p * 6)
        })
      )
    case "jump":
      return encodeWavBase64(
        synthSamples(0.18, (t, p) => Math.sin(2 * Math.PI * (220 + 380 * p) * t) * 0.45 * (1 - p))
      )
    case "dodge":
      return encodeWavBase64(
        synthSamples(0.16, (t, p) => {
          const whoosh = (Math.random() * 2 - 1) * 0.35
          const tone = Math.sin(2 * Math.PI * (480 - 240 * p) * t) * 0.3
          return (whoosh + tone) * Math.exp(-p * 4)
        })
      )
    case "step":
      return encodeWavBase64(
        synthSamples(0.06, (t, p) => Math.sin(2 * Math.PI * 110 * t) * 0.2 * Math.exp(-p * 8))
      )
    case "block":
      return encodeWavBase64(
        synthSamples(0.22, (t, p) => {
          const metallic =
            Math.sin(2 * Math.PI * 520 * t) * 0.4 +
            Math.sin(2 * Math.PI * 785 * t) * 0.35 +
            Math.sin(2 * Math.PI * 1140 * t) * 0.25
          return metallic * Math.exp(-p * 5.5)
        })
      )
    case "special":
      return encodeWavBase64(
        synthSamples(0.55, (t, p) => {
          const sweep = 160 + 680 * Math.sin(p * Math.PI)
          const sub = Math.sin(2 * Math.PI * 80 * t) * 0.5
          const main = Math.sin(2 * Math.PI * sweep * t) * 0.55
          const shimmer = Math.sin(2 * Math.PI * sweep * 1.5 * t) * 0.25
          return (sub + main + shimmer) * Math.exp(-p * 2.4)
        })
      )
    case "elimination":
      return encodeWavBase64(
        synthSamples(0.6, (t, p) => {
          const freq = 420 * Math.pow(0.18, p)
          const tone = Math.sin(2 * Math.PI * freq * t) + 0.5 * Math.sin(2 * Math.PI * freq * 0.5 * t)
          return tone * 0.5 * Math.exp(-p * 2.8)
        })
      )
    case "victory":
      return encodeWavBase64(
        synthSamples(0.85, (t, p) => {
          const notes = [523.25, 659.25, 783.99, 1046.5]
          const idx = Math.min(3, Math.floor(p * 4))
          const f = notes[idx]
          const env = Math.exp(-((p * 4) % 1) * 2.5) * (1 - p * 0.2)
          return (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2 * t)) * 0.45 * env
        })
      )
    case "countdown":
      return encodeWavBase64(
        synthSamples(0.14, (t, p) => Math.sin(2 * Math.PI * 660 * t) * 0.45 * Math.exp(-p * 5))
      )
    case "bgm":
      return encodeWavBase64(
        synthSamples(4.0, (t) => {
          const bassNotes = [110, 110, 130.81, 146.83, 110, 110, 98.0, 130.81]
          const step = Math.floor(t * 2) % bassNotes.length
          const beatPos = (t * 2) % 1
          const bassFreq = bassNotes[step]
          const bass = Math.sin(2 * Math.PI * bassFreq * t) * 0.28 * Math.exp(-beatPos * 2.5)
          const pulse = Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.12 * Math.exp(-((t * 4) % 1) * 4)
          const pad = Math.sin(2 * Math.PI * 220 * t) * 0.06 + Math.sin(2 * Math.PI * 329.63 * t) * 0.05
          return bass + pulse + pad
        })
      )
  }
}

class ArenaSoundManager {
  private howls: Partial<Record<ArenaSoundKey, Howl>> = {}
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

  public init() {
    if (this.initialized || typeof window === "undefined") return
    this.initialized = true

    try {
      this.settings = this.loadSettings()
      this.applyVolumes()

      const keys: ArenaSoundKey[] = [
        "bgm",
        "punch",
        "kick",
        "hit",
        "jump",
        "dodge",
        "step",
        "block",
        "special",
        "elimination",
        "victory",
        "countdown",
      ]

      for (const k of keys) {
        const src = buildSoundDataUri(k)
        if (!src) continue
        this.howls[k] = new Howl({
          src: [src],
          loop: k === "bgm",
          volume: k === "bgm" ? this.getMusicVol() : this.getSfxVol(),
          onloaderror: () => {},
          onplayerror: () => {
            this.unlockAudio()
          },
        })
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
      const bgm = this.howls.bgm
      if (bgm) {
        bgm.volume(this.getMusicVol())
      }
      for (const [k, howl] of Object.entries(this.howls)) {
        if (k !== "bgm" && howl) {
          howl.volume(this.getSfxVol())
        }
      }
    } catch {}
  }

  public startMusic() {
    try {
      this.init()
      this.unlockAudio()
      const bgm = this.howls.bgm
      if (bgm && !this.bgmPlaying) {
        this.bgmPlaying = true
        bgm.volume(this.getMusicVol())
        bgm.play()
      }
    } catch {}
  }

  public stopMusic() {
    try {
      const bgm = this.howls.bgm
      if (bgm && this.bgmPlaying) {
        bgm.stop()
        this.bgmPlaying = false
      }
    } catch {}
  }

  public playStep(sprinting: boolean) {
    try {
      const now = Date.now()
      const interval = sprinting ? 230 : 360
      if (now - this.lastStepAt < interval) return
      this.lastStepAt = now
      this.play("step")
    } catch {}
  }

  public play(key: Exclude<ArenaSoundKey, "bgm">) {
    try {
      this.init()
      this.unlockAudio()
      if (this.settings.muted) return
      const h = this.howls[key]
      if (h) {
        h.volume(this.getSfxVol())
        h.play()
      }
    } catch {}
  }
}

export const arenaSoundManager = new ArenaSoundManager()
