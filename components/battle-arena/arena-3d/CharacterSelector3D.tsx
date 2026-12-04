"use client"

import { useEffect, useRef } from "react"
import * as THREE from "three"
import { Badge } from "@/components/ui/badge"
import { CHARACTERS_3D, type CharacterId } from "@/lib/arena-3d/types"
import { Check, Shield, Sparkles, Zap } from "lucide-react"

interface CharacterSelector3DProps {
  selectedId: CharacterId
  onSelect: (id: CharacterId) => void
  compact?: boolean
}

export function CharacterSelector3D({ selectedId, onSelect, compact = false }: CharacterSelector3DProps) {
  const previewRef = useRef<HTMLDivElement | null>(null)
  const selectedSpec = CHARACTERS_3D.find((c) => c.id === selectedId) || CHARACTERS_3D[0]

  useEffect(() => {
    const container = previewRef.current
    if (!container) return

    const scene = new THREE.Scene()
    const width = Math.max(200, container.clientWidth || 280)
    const height = Math.max(180, container.clientHeight || 240)
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 50)
    camera.position.set(0, 1.75, 4.4)
    camera.lookAt(0, 1.15, 0)

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    container.innerHTML = ""
    container.appendChild(renderer.domElement)

    scene.add(new THREE.HemisphereLight("#c7d2fe", "#0f172a", 1.1))
    const key = new THREE.DirectionalLight("#ffffff", 1.8)
    key.position.set(3, 5, 4)
    scene.add(key)

    const group = new THREE.Group()
    const primary = new THREE.MeshStandardMaterial({ color: selectedSpec.primaryColor, metalness: 0.5, roughness: 0.3 })
    const accent = new THREE.MeshStandardMaterial({ color: selectedSpec.accentColor, metalness: 0.55, roughness: 0.25 })
    const visor = new THREE.MeshStandardMaterial({
      color: selectedSpec.emissiveColor,
      emissive: selectedSpec.emissiveColor,
      emissiveIntensity: 1.6,
    })
    const dark = new THREE.MeshStandardMaterial({ color: "#0f172a", metalness: 0.4, roughness: 0.5 })

    const torsoW = selectedSpec.id === "titan-vanguard" ? 0.92 : 0.72
    const torso = new THREE.Mesh(new THREE.BoxGeometry(torsoW, 0.95, 0.46), primary)
    torso.position.y = 1.32
    group.add(torso)

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), accent)
    head.position.y = 2.08
    group.add(head)

    const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.08), visor)
    visorMesh.position.set(0, 2.08, 0.22)
    group.add(visorMesh)

    const armX = torsoW / 2 + 0.16
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.85, 0.22), dark)
      arm.position.set(side * armX, 1.32, 0)
      group.add(arm)
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.27, 0.27), accent)
      glove.position.set(side * armX, 0.92, 0)
      group.add(glove)
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.85, 0.26), dark)
      leg.position.set(side * 0.2, 0.45, 0)
      group.add(leg)
    }

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.25, 0.14, 32),
      new THREE.MeshStandardMaterial({ color: "#1e1b4b", emissive: selectedSpec.primaryColor, emissiveIntensity: 0.35 })
    )
    pedestal.position.y = -0.05
    scene.add(pedestal)
    scene.add(group)

    let raf = 0
    const animate = (time: number) => {
      raf = requestAnimationFrame(animate)
      group.rotation.y = time * 0.0012
      group.position.y = Math.sin(time * 0.003) * 0.05
      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(animate)

    const ro = new ResizeObserver(() => {
      const w = Math.max(180, container.clientWidth)
      const h = Math.max(160, container.clientHeight)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    ro.observe(container)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.dispose()
      container.innerHTML = ""
    }
  }, [selectedSpec])

  return (
    <div className={`grid grid-cols-1 ${compact ? "lg:grid-cols-5" : "lg:grid-cols-12"} gap-4 items-stretch`}>
      {/* Live 3D Character Preview */}
      <div
        className={`${
          compact ? "lg:col-span-2" : "lg:col-span-5"
        } rounded-2xl border border-white/15 bg-gradient-to-b from-indigo-950/50 via-slate-950/90 to-black p-4 flex flex-col justify-between`}
      >
        <div className="flex items-center justify-between">
          <div>
            <Badge
              className="text-[10px] font-black uppercase border-none mb-1"
              style={{ backgroundColor: `${selectedSpec.primaryColor}30`, color: selectedSpec.emissiveColor }}
            >
              {selectedSpec.styleTag} Fighter
            </Badge>
            <h3 className="text-lg font-black text-white">{selectedSpec.name}</h3>
            <p className="text-xs text-white/60">{selectedSpec.title}</p>
          </div>
          <Sparkles className="w-5 h-5" style={{ color: selectedSpec.emissiveColor }} />
        </div>

        <div ref={previewRef} className="w-full h-52 sm:h-60 my-2" />

        <div className="space-y-2 pt-2 border-t border-white/10 text-xs">
          <p className="text-white/70">{selectedSpec.description}</p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="p-2 rounded-xl bg-white/5 border border-white/10 text-center">
              <div className="text-[10px] text-white/40 uppercase font-bold flex items-center justify-center gap-1">
                <Shield className="w-3 h-3 text-emerald-400" /> HP
              </div>
              <div className="font-black text-emerald-400">100</div>
            </div>
            <div className="p-2 rounded-xl bg-white/5 border border-white/10 text-center">
              <div className="text-[10px] text-white/40 uppercase font-bold flex items-center justify-center gap-1">
                <Zap className="w-3 h-3 text-amber-400" /> Special
              </div>
              <div className="font-black text-amber-400">20 DMG</div>
            </div>
            <div className="p-2 rounded-xl bg-white/5 border border-white/10 text-center">
              <div className="text-[10px] text-white/40 uppercase font-bold">Move</div>
              <div className="font-black text-cyan-400 truncate px-1">{selectedSpec.specialName}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Character Grid */}
      <div className={`${compact ? "lg:col-span-3" : "lg:col-span-7"} grid grid-cols-1 sm:grid-cols-2 gap-3`}>
        {CHARACTERS_3D.map((char) => {
          const active = char.id === selectedId
          return (
            <button
              key={char.id}
              type="button"
              onClick={() => onSelect(char.id)}
              className={`p-4 rounded-2xl border-2 text-left transition-all relative overflow-hidden ${
                active
                  ? "border-cyan-400 bg-white/10 shadow-lg shadow-cyan-500/15"
                  : "border-white/10 bg-black/40 hover:border-white/25 hover:bg-white/5"
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-white shadow-inner border border-white/20"
                    style={{ background: `linear-gradient(135deg, ${char.primaryColor}, ${char.accentColor})` }}
                  >
                    {char.name[0]}
                  </div>
                  <div>
                    <div className="font-black text-sm text-white">{char.name}</div>
                    <div className="text-[11px] text-white/60">{char.title}</div>
                  </div>
                </div>
                {active && (
                  <span className="w-6 h-6 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <p className="text-xs text-white/65 line-clamp-2 mb-3">{char.description}</p>

              <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/10">
                <span className="text-white/50">
                  Special: <strong className="text-white/90">{char.specialName}</strong>
                </span>
                <Badge variant="outline" className="text-[10px] border-white/20 text-white/80">
                  {char.styleTag}
                </Badge>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
