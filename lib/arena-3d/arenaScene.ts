"use client"

import * as THREE from "three"
import { ARENA_3D_RULES } from "./rules"
import { CHARACTERS_3D, type AttackType, type CharacterId, type CharacterSpec, type FighterState } from "./types"

interface FighterRig {
  root: THREE.Group
  bodyGroup: THREE.Group
  head: THREE.Mesh
  visor: THREE.Mesh
  torso: THREE.Mesh
  leftArmPivot: THREE.Group
  rightArmPivot: THREE.Group
  leftLegPivot: THREE.Group
  rightLegPivot: THREE.Group
  primaryMat: THREE.MeshStandardMaterial
  accentMat: THREE.MeshStandardMaterial
  visorMat: THREE.MeshStandardMaterial
  blockShield: THREE.Group
  auraRing: THREE.Mesh
  shadowDisc: THREE.Mesh
  hpBarBg: THREE.Mesh
  hpBarFill: THREE.Mesh
  targetPos: THREE.Vector3
  targetRotY: number
  hitFlashUntil: number
  lastTrailAt: number
  baseEmissive: THREE.Color
}

interface FxParticle {
  mesh: THREE.Mesh
  vel: THREE.Vector3
  life: number
  maxLife: number
  scaleGrow?: number
  gravity?: number
  sharedGeo?: boolean
  spinY?: number
}

function createArenaFloorTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null
  const size = 512
  const canvas = document.createElement("canvas")
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext("2d")
  if (!ctx) return null

  const cx = size / 2
  const cy = size / 2

  const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, size * 0.52)
  bg.addColorStop(0, "#1e1b4b")
  bg.addColorStop(0.45, "#0f172a")
  bg.addColorStop(0.85, "#090d1f")
  bg.addColorStop(1, "#050711")
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, size, size)

  // Subtle hex/circuit grid
  ctx.strokeStyle = "rgba(99, 102, 241, 0.14)"
  ctx.lineWidth = 1
  const step = 32
  for (let x = 0; x <= size; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, size)
    ctx.stroke()
  }
  for (let y = 0; y <= size; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(size, y)
    ctx.stroke()
  }

  // Concentric neon combat rings
  const rings = [0.14, 0.28, 0.42, 0.48]
  rings.forEach((r, idx) => {
    ctx.beginPath()
    ctx.arc(cx, cy, size * r, 0, Math.PI * 2)
    ctx.strokeStyle = idx === 3 ? "rgba(34, 211, 238, 0.55)" : "rgba(129, 140, 248, 0.3)"
    ctx.lineWidth = idx === 3 ? 3 : 1.5
    ctx.stroke()
  })

  // Radial conduits
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 36, cy + Math.sin(a) * 36)
    ctx.lineTo(cx + Math.cos(a) * (size * 0.48), cy + Math.sin(a) * (size * 0.48))
    ctx.strokeStyle = i % 2 === 0 ? "rgba(34, 211, 238, 0.28)" : "rgba(168, 85, 247, 0.2)"
    ctx.lineWidth = 2
    ctx.stroke()
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function buildCharacterGeometryParts(
  spec: CharacterSpec,
  primaryMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  visorMat: THREE.MeshStandardMaterial,
  darkMat: THREE.MeshStandardMaterial
) {
  const bodyGroup = new THREE.Group()
  const isTitan = spec.id === "titan-vanguard"
  const isRonin = spec.id === "shadow-ronin"
  const isNova = spec.id === "nova-spark"

  const torsoW = isTitan ? 0.94 : isRonin ? 0.68 : 0.74
  const torsoD = isTitan ? 0.54 : 0.44
  const torso = new THREE.Mesh(new THREE.BoxGeometry(torsoW, 0.92, torsoD), primaryMat)
  torso.position.y = 1.32
  torso.castShadow = true
  bodyGroup.add(torso)

  // Chest armor plate + core reactor
  const chestPlate = new THREE.Mesh(
    new THREE.BoxGeometry(torsoW * 0.86, 0.46, torsoD + 0.08),
    accentMat
  )
  chestPlate.position.set(0, 1.46, 0.02)
  chestPlate.castShadow = true
  bodyGroup.add(chestPlate)

  const core = new THREE.Mesh(
    isNova ? new THREE.OctahedronGeometry(0.16, 0) : new THREE.BoxGeometry(0.24, 0.24, torsoD + 0.12),
    visorMat
  )
  core.position.set(0, 1.44, 0.03)
  bodyGroup.add(core)

  // Belt / waist detail
  const waist = new THREE.Mesh(new THREE.BoxGeometry(torsoW * 0.88, 0.16, torsoD * 0.96), darkMat)
  waist.position.y = 0.88
  bodyGroup.add(waist)

  // Shoulder pauldrons
  const pauldronSize = isTitan ? 0.34 : 0.24
  for (const side of [-1, 1] as const) {
    const pauldron = new THREE.Mesh(
      isTitan
        ? new THREE.CylinderGeometry(0.18, 0.26, 0.32, 6)
        : new THREE.BoxGeometry(pauldronSize, 0.22, 0.34),
      accentMat
    )
    pauldron.position.set(side * (torsoW / 2 + 0.12), 1.74, 0)
    pauldron.rotation.z = side * -0.18
    pauldron.castShadow = true
    bodyGroup.add(pauldron)
  }

  // Character-specific dorsal gear
  if (spec.id === "cyber-striker") {
    for (const side of [-1, 1]) {
      const thruster = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.46, 8), darkMat)
      thruster.position.set(side * 0.18, 1.42, -0.28)
      thruster.rotation.x = 0.22
      bodyGroup.add(thruster)
      const nozzle = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), visorMat)
      nozzle.position.set(side * 0.18, 1.18, -0.34)
      bodyGroup.add(nozzle)
    }
  } else if (isTitan) {
    const reactorPack = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.52, 0.24), darkMat)
    reactorPack.position.set(0, 1.44, -0.32)
    bodyGroup.add(reactorPack)
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.28, 12), visorMat)
    vent.rotation.x = Math.PI / 2
    vent.position.set(0, 1.44, -0.34)
    bodyGroup.add(vent)
  } else if (isRonin) {
    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.08), visorMat)
    scarf.position.set(0.12, 1.32, -0.28)
    scarf.rotation.x = 0.32
    scarf.rotation.z = -0.18
    bodyGroup.add(scarf)
  } else if (isNova) {
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, 0.06), visorMat)
      wing.position.set(side * 0.44, 1.56, -0.26)
      wing.rotation.z = side * 0.48
      wing.rotation.y = side * -0.3
      bodyGroup.add(wing)
    }
  }

  // Head + Helmet Visor
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), accentMat)
  head.position.y = 2.08
  head.castShadow = true
  bodyGroup.add(head)

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.13, 0.09), visorMat)
  visor.position.set(0, 2.09, 0.21)
  bodyGroup.add(visor)

  if (isRonin) {
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.28, 4), visorMat)
      horn.position.set(side * 0.17, 2.38, 0.12)
      horn.rotation.z = side * -0.35
      bodyGroup.add(horn)
    }
  } else if (isNova) {
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 8, 24), visorMat)
    halo.position.set(0, 2.18, -0.18)
    bodyGroup.add(halo)
  }

  // Arms
  const armOffsetX = torsoW / 2 + 0.16
  const makeArm = (side: -1 | 1) => {
    const pivot = new THREE.Group()
    pivot.position.set(side * armOffsetX, 1.66, 0)
    const upper = new THREE.Mesh(new THREE.BoxGeometry(isTitan ? 0.26 : 0.2, 0.56, isTitan ? 0.26 : 0.2), darkMat)
    upper.position.y = -0.25
    upper.castShadow = true
    pivot.add(upper)

    const gloveSize = isTitan ? 0.34 : 0.26
    const glove = new THREE.Mesh(new THREE.BoxGeometry(gloveSize, gloveSize, gloveSize), primaryMat)
    glove.position.y = -0.62
    glove.castShadow = true
    pivot.add(glove)

    const knuckleGlow = new THREE.Mesh(new THREE.BoxGeometry(gloveSize * 0.85, 0.08, gloveSize + 0.04), visorMat)
    knuckleGlow.position.set(0, -0.66, 0.03)
    pivot.add(knuckleGlow)

    if (isRonin) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.12), visorMat)
      blade.position.set(side * 0.14, -0.62, 0.16)
      pivot.add(blade)
    }

    bodyGroup.add(pivot)
    return pivot
  }
  const leftArmPivot = makeArm(-1)
  const rightArmPivot = makeArm(1)

  // Legs
  const makeLeg = (side: -1 | 1) => {
    const pivot = new THREE.Group()
    pivot.position.set(side * (isTitan ? 0.24 : 0.19), 0.84, 0)
    const leg = new THREE.Mesh(new THREE.BoxGeometry(isTitan ? 0.28 : 0.23, 0.66, isTitan ? 0.28 : 0.24), darkMat)
    leg.position.y = -0.32
    leg.castShadow = true
    pivot.add(leg)
    const boot = new THREE.Mesh(new THREE.BoxGeometry(isTitan ? 0.32 : 0.26, 0.22, 0.36), accentMat)
    boot.position.set(0, -0.72, 0.05)
    boot.castShadow = true
    pivot.add(boot)
    bodyGroup.add(pivot)
    return pivot
  }
  const leftLegPivot = makeLeg(-1)
  const rightLegPivot = makeLeg(1)

  return { bodyGroup, head, visor, torso, leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot }
}

export class Arena3DSceneController {
  private container: HTMLElement
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private fighters = new Map<string, FighterRig>()
  private fxList: FxParticle[] = []
  private boundaryRing!: THREE.Mesh
  private outerHaloRing!: THREE.Mesh
  private targetReticle!: THREE.Group
  private impactLight!: THREE.PointLight
  private impactLightLife = 0
  private starsPoints!: THREE.Points
  private resizeObserver: ResizeObserver | null = null
  private orientationListener: (() => void) | null = null
  private animTime = 0
  private cameraYaw = 0
  private cameraPitch = 0.42
  private cameraDist = 11.2
  private shakeAmount = 0
  private disposed = false
  private contextLost = false

  // Shared geometries for zero-GC / leak-free FX
  private sharedSparkGeo = new THREE.BoxGeometry(0.13, 0.13, 0.13)
  private sharedTrailGeo = new THREE.SphereGeometry(0.18, 8, 8)
  private floorTexture: THREE.CanvasTexture | null = null

  // Pre-allocated scratch vectors (zero allocations in 60fps loop)
  private _camDesired = new THREE.Vector3()
  private _lookTarget = new THREE.Vector3()
  private _fallbackTarget = new THREE.Vector3(0, 1, 0)
  private _projVec = new THREE.Vector3()

  constructor(container: HTMLElement) {
    this.container = container
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color("#050816")
    this.scene.fog = new THREE.FogExp2("#050816", 0.015)

    const width = Math.max(320, container.clientWidth || 800)
    const height = Math.max(240, container.clientHeight || 500)
    const isPortrait = width < height

    this.camera = new THREE.PerspectiveCamera(isPortrait ? 65 : 55, width / height, 0.1, 160)
    this.cameraDist = isPortrait ? 13.5 : 11.0

    const isLowDprDevice = typeof window !== "undefined" && window.innerWidth < 768
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isLowDprDevice,
      powerPreference: "high-performance",
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isLowDprDevice ? 1.5 : 2))
    this.renderer.setSize(width, height)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.18
    this.renderer.outputColorSpace = THREE.SRGBColorSpace

    this.renderer.domElement.style.display = "block"
    this.renderer.domElement.style.width = "100%"
    this.renderer.domElement.style.height = "100%"
    this.renderer.domElement.style.touchAction = "none"
    this.renderer.domElement.addEventListener("webglcontextlost", (e) => {
      e.preventDefault()
      this.contextLost = true
    })
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.contextLost = false
    })
    container.appendChild(this.renderer.domElement)

    this.buildArenaEnvironment()

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    if (typeof window !== "undefined") {
      this.orientationListener = () => {
        this.handleResize()
        setTimeout(() => this.handleResize(), 160)
      }
      window.addEventListener("orientationchange", this.orientationListener)
      window.addEventListener("resize", this.orientationListener)
    }
  }

  public forceResize() {
    this.handleResize()
  }

  public resetCamera() {
    this.cameraYaw = 0
    this.cameraPitch = 0.42
    const isPortrait = (this.container.clientWidth || 800) < (this.container.clientHeight || 500)
    this.cameraDist = isPortrait ? 13.5 : 11.0
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement
  }

  public adjustCameraOrbit(deltaYaw: number, deltaPitch: number) {
    this.cameraYaw += deltaYaw
    this.cameraPitch = Math.max(0.16, Math.min(1.08, this.cameraPitch + deltaPitch))
  }

  public adjustCameraZoom(delta: number) {
    this.cameraDist = Math.max(7.2, Math.min(17.5, this.cameraDist + delta))
  }

  public getCameraYaw(): number {
    return this.cameraYaw
  }

  public triggerShake(amount = 0.35) {
    this.shakeAmount = Math.max(this.shakeAmount, amount)
  }

  public triggerHitFlash(playerId: string) {
    const rig = this.fighters.get(playerId)
    if (rig) {
      rig.hitFlashUntil = this.animTime + 0.14
    }
  }

  public projectWorldToScreen(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    const w = this.container.clientWidth || 1
    const h = this.container.clientHeight || 1
    this._projVec.set(x, y, z)
    this._projVec.project(this.camera)
    const visible = this._projVec.z >= -1 && this._projVec.z <= 1
    return {
      x: (this._projVec.x * 0.5 + 0.5) * w,
      y: (-this._projVec.y * 0.5 + 0.5) * h,
      visible,
    }
  }

  private handleResize() {
    if (this.disposed || this.contextLost) return
    try {
      const width = Math.max(240, this.container.clientWidth)
      const height = Math.max(200, this.container.clientHeight)
      const isPortrait = width < height
      this.camera.fov = isPortrait ? 65 : 55
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(width, height)
    } catch {}
  }

  private buildArenaEnvironment() {
    const hemi = new THREE.HemisphereLight("#a5b4fc", "#0b1120", 1.15)
    this.scene.add(hemi)

    const dirLight = new THREE.DirectionalLight("#e0e7ff", 2.0)
    dirLight.position.set(14, 24, 12)
    dirLight.castShadow = true
    dirLight.shadow.mapSize.set(1024, 1024)
    dirLight.shadow.camera.near = 2
    dirLight.shadow.camera.far = 65
    const d = 22
    dirLight.shadow.camera.left = -d
    dirLight.shadow.camera.right = d
    dirLight.shadow.camera.top = d
    dirLight.shadow.camera.bottom = -d
    this.scene.add(dirLight)

    const rimLight = new THREE.PointLight("#22d3ee", 2.8, 48)
    rimLight.position.set(-14, 9, -14)
    this.scene.add(rimLight)

    const warmLight = new THREE.PointLight("#ec4899", 2.2, 48)
    warmLight.position.set(14, 9, 14)
    this.scene.add(warmLight)

    this.impactLight = new THREE.PointLight("#38bdf8", 0, 12)
    this.scene.add(this.impactLight)

    // Main circular arena platform
    const floorGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS, ARENA_3D_RULES.ARENA_RADIUS + 1.4, 1.5, 64)
    const floorMat = new THREE.MeshStandardMaterial({
      color: "#0f172a",
      metalness: 0.55,
      roughness: 0.42,
    })
    const floor = new THREE.Mesh(floorGeo, floorMat)
    floor.position.y = -0.75
    floor.receiveShadow = true
    this.scene.add(floor)

    // Procedural neon-circuit combat mat
    this.floorTexture = createArenaFloorTexture()
    const matGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS - 0.6, ARENA_3D_RULES.ARENA_RADIUS - 0.6, 0.06, 64)
    const matMat = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      map: this.floorTexture || undefined,
      metalness: 0.35,
      roughness: 0.55,
    })
    const innerMat = new THREE.Mesh(matGeo, matMat)
    innerMat.position.y = 0.01
    innerMat.receiveShadow = true
    this.scene.add(innerMat)

    // Glowing arena energy boundary ring
    const ringGeo = new THREE.TorusGeometry(ARENA_3D_RULES.ARENA_RADIUS, 0.16, 12, 80)
    const ringMat = new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.9 })
    this.boundaryRing = new THREE.Mesh(ringGeo, ringMat)
    this.boundaryRing.rotation.x = Math.PI / 2
    this.boundaryRing.position.y = 0.14
    this.scene.add(this.boundaryRing)

    // Outer floating orbital halo ring
    this.outerHaloRing = new THREE.Mesh(
      new THREE.TorusGeometry(ARENA_3D_RULES.ARENA_RADIUS + 2.4, 0.08, 8, 96),
      new THREE.MeshBasicMaterial({ color: "#818cf8", transparent: true, opacity: 0.45 })
    )
    this.outerHaloRing.rotation.x = Math.PI / 2
    this.outerHaloRing.position.y = -0.35
    this.scene.add(this.outerHaloRing)

    // Subtle translucent barrier wall
    const wallGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS, ARENA_3D_RULES.ARENA_RADIUS, 1.4, 64, 1, true)
    const wallMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      transparent: true,
      opacity: 0.075,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const wall = new THREE.Mesh(wallGeo, wallMat)
    wall.position.y = 0.72
    this.scene.add(wall)

    // 4 Tactical Cyber Pillars
    for (const p of ARENA_3D_RULES.PILLARS) {
      const pillarGroup = new THREE.Group()
      pillarGroup.position.set(p.x, 0, p.z)

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(p.r * 0.96, p.r * 1.1, 4.3, 12),
        new THREE.MeshStandardMaterial({ color: "#131c31", metalness: 0.72, roughness: 0.25 })
      )
      base.position.y = 2.15
      base.castShadow = true
      base.receiveShadow = true
      pillarGroup.add(base)

      for (const ry of [1.2, 2.7]) {
        const neonRing = new THREE.Mesh(
          new THREE.TorusGeometry(p.r + 0.03, 0.045, 8, 28),
          new THREE.MeshBasicMaterial({ color: ry > 2 ? "#22d3ee" : "#818cf8" })
        )
        neonRing.rotation.x = Math.PI / 2
        neonRing.position.y = ry
        pillarGroup.add(neonRing)
      }

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(p.r * 0.65, p.r * 0.98, 0.42, 12),
        new THREE.MeshStandardMaterial({ color: "#312e81", emissive: "#6366f1", emissiveIntensity: 1.0 })
      )
      cap.position.y = 4.42
      pillarGroup.add(cap)

      this.scene.add(pillarGroup)
    }

    // Target lock ground reticle
    this.targetReticle = new THREE.Group()
    const retOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.12, 32),
      new THREE.MeshBasicMaterial({ color: "#f43f5e", side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    )
    retOuter.rotation.x = -Math.PI / 2
    retOuter.position.y = 0.08
    this.targetReticle.add(retOuter)
    this.targetReticle.visible = false
    this.scene.add(this.targetReticle)

    // Floating background stars/plasma motes
    const starCount = 260
    const starPos = new Float32Array(starCount * 3)
    for (let i = 0; i < starCount; i++) {
      const ang = Math.random() * Math.PI * 2
      const rad = 24 + Math.random() * 38
      starPos[i * 3] = Math.cos(ang) * rad
      starPos[i * 3 + 1] = -3 + Math.random() * 28
      starPos[i * 3 + 2] = Math.sin(ang) * rad
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3))
    this.starsPoints = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: "#a5f3fc", size: 0.24, transparent: true, opacity: 0.85 })
    )
    this.scene.add(this.starsPoints)
  }

  private getCharacterColors(characterId: CharacterId) {
    return CHARACTERS_3D.find((c) => c.id === characterId) || CHARACTERS_3D[0]
  }

  private createFighterRig(f: FighterState, isLocal: boolean): FighterRig {
    const spec = this.getCharacterColors(f.characterId)
    const root = new THREE.Group()

    const primaryMat = new THREE.MeshStandardMaterial({
      color: spec.primaryColor,
      metalness: 0.5,
      roughness: 0.3,
    })
    const accentMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      metalness: 0.6,
      roughness: 0.25,
    })
    const baseEmissive = new THREE.Color(spec.emissiveColor)
    const visorMat = new THREE.MeshStandardMaterial({
      color: spec.emissiveColor,
      emissive: spec.emissiveColor,
      emissiveIntensity: 1.7,
    })
    const darkMat = new THREE.MeshStandardMaterial({
      color: "#0f172a",
      metalness: 0.45,
      roughness: 0.48,
    })

    const parts = buildCharacterGeometryParts(spec, primaryMat, accentMat, visorMat, darkMat)
    root.add(parts.bodyGroup)

    // Sleek faceted energy barrier shield (only visible when blocking)
    const blockShield = new THREE.Group()
    const shieldDome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.12, 1),
      new THREE.MeshBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    )
    const shieldWire = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.04, 8, 32),
      new THREE.MeshBasicMaterial({ color: "#7dd3fc", transparent: true, opacity: 0.75 })
    )
    shieldWire.rotation.x = Math.PI / 2
    blockShield.add(shieldDome)
    blockShield.add(shieldWire)
    blockShield.position.y = 1.28
    blockShield.visible = false
    root.add(blockShield)

    // Ground selection/team aura ring
    const auraRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.88, 32),
      new THREE.MeshBasicMaterial({
        color: isLocal ? "#22d3ee" : spec.primaryColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isLocal ? 0.92 : 0.45,
      })
    )
    auraRing.rotation.x = -Math.PI / 2
    auraRing.position.y = 0.06
    root.add(auraRing)

    // Soft contact shadow disc (scales down when jumping)
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.66, 20),
      new THREE.MeshBasicMaterial({ color: "#020617", transparent: true, opacity: 0.55, depthWrite: false })
    )
    shadowDisc.rotation.x = -Math.PI / 2
    shadowDisc.position.y = 0.04
    root.add(shadowDisc)

    // Crisp Floating 3D Health Bar above fighter
    const hpBarBg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 0.17),
      new THREE.MeshBasicMaterial({ color: "#090d1a", transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    )
    hpBarBg.position.y = 2.75
    root.add(hpBarBg)

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.22, 0.1),
      new THREE.MeshBasicMaterial({ color: isLocal ? "#10b981" : "#f43f5e", side: THREE.DoubleSide })
    )
    hpBarFill.position.set(0, 2.75, 0.01)
    root.add(hpBarFill)

    root.position.set(f.x, f.y, f.z)
    root.rotation.y = f.rotY
    this.scene.add(root)

    return {
      root,
      ...parts,
      primaryMat,
      accentMat,
      visorMat,
      blockShield,
      auraRing,
      shadowDisc,
      hpBarBg,
      hpBarFill,
      targetPos: new THREE.Vector3(f.x, f.y, f.z),
      targetRotY: f.rotY,
      hitFlashUntil: 0,
      lastTrailAt: 0,
      baseEmissive,
    }
  }

  public spawnAttackFx(
    x: number,
    y: number,
    z: number,
    rotY: number,
    type: AttackType,
    characterId: CharacterId = "cyber-striker"
  ) {
    const spec = this.getCharacterColors(characterId)
    const fxColor = spec.emissiveColor

    if (type === "special") {
      // Expanding ground shockwave + rising nova ring
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.95, 36),
        new THREE.MeshBasicMaterial({
          color: fxColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
        })
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.set(x, y + 0.18, z)
      this.scene.add(ring)
      this.fxList.push({
        mesh: ring,
        vel: new THREE.Vector3(0, 0.25, 0),
        life: 0.48,
        maxLife: 0.48,
        scaleGrow: 11.5,
      })

      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.95, 2.6, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: spec.accentColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        })
      )
      pillar.position.set(x, y + 1.3, z)
      this.scene.add(pillar)
      this.fxList.push({
        mesh: pillar,
        vel: new THREE.Vector3(0, 1.4, 0),
        life: 0.38,
        maxLife: 0.38,
        scaleGrow: 3.2,
      })

      this.impactLight.color.set(fxColor)
      this.impactLight.position.set(x, y + 1.8, z)
      this.impactLight.intensity = 5.5
      this.impactLightLife = 0.28
      this.triggerShake(0.32)
    } else {
      // Directional slash crescent arc
      const arc = new THREE.Mesh(
        new THREE.TorusGeometry(type === "kick" ? 0.92 : 0.68, type === "kick" ? 0.08 : 0.055, 6, 18, Math.PI * 0.85),
        new THREE.MeshBasicMaterial({
          color: fxColor,
          transparent: true,
          opacity: 0.9,
        })
      )
      arc.rotation.x = Math.PI / 2 + (type === "kick" ? 0.18 : -0.15)
      arc.rotation.z = rotY - Math.PI * 0.42
      arc.position.set(x + Math.sin(rotY) * 0.9, y + (type === "kick" ? 1.05 : 1.38), z + Math.cos(rotY) * 0.9)
      this.scene.add(arc)
      this.fxList.push({
        mesh: arc,
        vel: new THREE.Vector3(Math.sin(rotY) * 4.2, 0.2, Math.cos(rotY) * 4.2),
        life: 0.2,
        maxLife: 0.2,
        scaleGrow: 1.4,
      })
    }
  }

  public spawnHitSparks(x: number, y: number, z: number, blocked: boolean) {
    const color = blocked ? "#38bdf8" : "#fb7185"
    const count = blocked ? 8 : 14
    for (let i = 0; i < count; i++) {
      const spark = new THREE.Mesh(
        this.sharedSparkGeo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 })
      )
      spark.position.set(x, y, z)
      this.scene.add(spark)
      const ang = Math.random() * Math.PI * 2
      const spd = 2.8 + Math.random() * 5.2
      this.fxList.push({
        mesh: spark,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 4.2, Math.sin(ang) * spd),
        life: 0.36,
        maxLife: 0.36,
        gravity: 13,
        sharedGeo: true,
      })
    }
    this.impactLight.color.set(color)
    this.impactLight.position.set(x, y + 0.5, z)
    this.impactLight.intensity = blocked ? 2.5 : 4.2
    this.impactLightLife = 0.16
    if (!blocked) {
      this.triggerShake(0.24)
    }
  }

  private spawnTrailMote(x: number, y: number, z: number, color: string) {
    const mote = new THREE.Mesh(
      this.sharedTrailGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 })
    )
    mote.position.set(x, y + 0.35, z)
    this.scene.add(mote)
    this.fxList.push({
      mesh: mote,
      vel: new THREE.Vector3(0, 0.45, 0),
      life: 0.24,
      maxLife: 0.24,
      sharedGeo: true,
    })
  }

  public syncAndRender(
    fightersList: FighterState[],
    localPlayerId: string | null,
    dt: number,
    lockedTargetId?: string | null
  ) {
    if (this.disposed || this.contextLost) return
    try {
      this.animTime += dt

      // Animate boundary & outer halo rings
      if (this.boundaryRing) {
        const mat = this.boundaryRing.material as THREE.MeshBasicMaterial
        mat.opacity = 0.72 + 0.28 * Math.sin(this.animTime * 3.2)
      }
      if (this.outerHaloRing) {
        this.outerHaloRing.rotation.z += dt * 0.25
      }
      if (this.starsPoints) {
        this.starsPoints.rotation.y += dt * 0.015
      }

      if (this.impactLightLife > 0) {
        this.impactLightLife = Math.max(0, this.impactLightLife - dt)
        this.impactLight.intensity *= Math.pow(0.02, dt)
      } else {
        this.impactLight.intensity = 0
      }

      const activeIds = new Set(fightersList.map((f) => f.playerId))
      for (const [id, rig] of this.fighters.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(rig.root)
          this.fighters.delete(id)
        }
      }

      let cameraTargetFighter: FighterState | null = null
      let localRig: FighterRig | null = null
      let lockedTargetFighter: FighterState | null = null

      for (const f of fightersList) {
        const isLocal = f.playerId === localPlayerId
        let rig = this.fighters.get(f.playerId)
        if (!rig) {
          rig = this.createFighterRig(f, isLocal)
          this.fighters.set(f.playerId, rig)
        }

        if (f.playerId === lockedTargetId && !f.eliminated) {
          lockedTargetFighter = f
        }

        if (isLocal) {
          // Smooth fast follow so both local prediction and Python 30Hz ticks feel silky
          rig.targetPos.set(f.x, f.y, f.z)
          const posAlpha = Math.min(1, 1 - Math.exp(-32 * dt))
          rig.root.position.lerp(rig.targetPos, posAlpha)
          const diff = Math.atan2(Math.sin(f.rotY - rig.root.rotation.y), Math.cos(f.rotY - rig.root.rotation.y))
          rig.root.rotation.y += diff * Math.min(1, 1 - Math.exp(-26 * dt))
          localRig = rig
          if (!f.eliminated) cameraTargetFighter = f
        } else {
          rig.targetPos.set(f.x, f.y, f.z)
          const lerpRate = Math.min(1, 1 - Math.exp(-18 * dt))
          rig.root.position.lerp(rig.targetPos, lerpRate)
          const diff = Math.atan2(Math.sin(f.rotY - rig.root.rotation.y), Math.cos(f.rotY - rig.root.rotation.y))
          rig.root.rotation.y += diff * lerpRate
          if (!cameraTargetFighter && !f.eliminated) {
            cameraTargetFighter = f
          }
        }

        // Hit-flash emissive feedback
        if (this.animTime < rig.hitFlashUntil) {
          rig.primaryMat.emissive.set("#fb7185")
          rig.primaryMat.emissiveIntensity = 0.85
          rig.visorMat.emissive.set("#ffffff")
        } else {
          rig.primaryMat.emissive.set("#000000")
          rig.primaryMat.emissiveIntensity = 0
          rig.visorMat.emissive.copy(rig.baseEmissive)
        }

        // Dash/Sprint trail motes
        if (!f.eliminated && (f.action === "dodge" || f.action === "run") && this.animTime - rig.lastTrailAt > (f.action === "dodge" ? 0.045 : 0.14)) {
          rig.lastTrailAt = this.animTime
          const spec = this.getCharacterColors(f.characterId)
          this.spawnTrailMote(rig.root.position.x, rig.root.position.y, rig.root.position.z, spec.emissiveColor)
        }

        // Contact shadow follows ground y=0 even when fighter jumps
        rig.shadowDisc.position.y = Math.max(0.04, 0.04 - rig.root.position.y)
        const shadowScale = Math.max(0.45, 1 - rig.root.position.y * 0.16)
        rig.shadowDisc.scale.set(shadowScale, shadowScale, 1)

        // Billboard HP bar toward camera
        const hpRatio = Math.max(0, Math.min(1, f.hp / (f.maxHp || 100)))
        rig.hpBarBg.lookAt(this.camera.position)
        rig.hpBarFill.lookAt(this.camera.position)
        rig.hpBarFill.scale.x = Math.max(0.001, hpRatio)
        const hpMat = rig.hpBarFill.material as THREE.MeshBasicMaterial
        hpMat.color.set(hpRatio > 0.5 ? "#10b981" : hpRatio > 0.25 ? "#f59e0b" : "#ef4444")

        // Block shield visibility
        rig.blockShield.visible = Boolean(f.isBlocking) && !f.eliminated
        if (rig.blockShield.visible) {
          rig.blockShield.rotation.y += dt * 2.8
          const pulse = 1 + Math.sin(this.animTime * 8) * 0.04
          rig.blockShield.scale.set(pulse, pulse, pulse)
        }

        this.animateRigSmooth(rig, f, dt)
      }

      // Target lock ground reticle
      if (lockedTargetFighter) {
        const tRig = this.fighters.get(lockedTargetFighter.playerId)
        if (tRig) {
          this.targetReticle.visible = true
          this.targetReticle.position.set(tRig.root.position.x, 0.02, tRig.root.position.z)
          this.targetReticle.rotation.y += dt * 2.4
        } else {
          this.targetReticle.visible = false
        }
      } else {
        this.targetReticle.visible = false
      }

      // Update FX particles and cleanly dispose resources
      for (let i = this.fxList.length - 1; i >= 0; i--) {
        const fx = this.fxList[i]
        fx.life -= dt
        if (fx.life <= 0) {
          this.scene.remove(fx.mesh)
          if (!fx.sharedGeo) fx.mesh.geometry.dispose()
          ;(fx.mesh.material as THREE.Material).dispose()
          this.fxList.splice(i, 1)
          continue
        }
        fx.mesh.position.addScaledVector(fx.vel, dt)
        if (fx.scaleGrow) {
          const s = 1 + (1 - fx.life / fx.maxLife) * fx.scaleGrow
          fx.mesh.scale.set(s, s, s)
        } else if (fx.gravity) {
          fx.vel.y -= fx.gravity * dt
        }
        const mat = fx.mesh.material as THREE.MeshBasicMaterial
        if (mat.transparent) {
          mat.opacity = Math.max(0, fx.life / fx.maxLife)
        }
      }

      // Follow camera (zero-allocation lerp)
      const focusRig =
        (localRig && !fightersList.find((f) => f.playerId === localPlayerId)?.eliminated ? localRig : null) ||
        (cameraTargetFighter ? this.fighters.get(cameraTargetFighter.playerId) || null : null)

      const targetPos = focusRig ? focusRig.root.position : this._fallbackTarget
      const camX = targetPos.x - Math.sin(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDist
      const camY = targetPos.y + 2.1 + Math.sin(this.cameraPitch) * this.cameraDist
      const camZ = targetPos.z - Math.cos(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDist

      let shakeX = 0
      let shakeY = 0
      if (this.shakeAmount > 0.01) {
        shakeX = (Math.random() - 0.5) * this.shakeAmount
        shakeY = (Math.random() - 0.5) * this.shakeAmount
        this.shakeAmount *= Math.pow(0.04, dt)
      }

      this._camDesired.set(camX + shakeX, camY + shakeY, camZ)
      const camLerp = Math.min(1, 1 - Math.exp(-12 * dt))
      this.camera.position.lerp(this._camDesired, camLerp)
      this._lookTarget.set(targetPos.x, targetPos.y + 1.4, targetPos.z)
      this.camera.lookAt(this._lookTarget)

      this.renderer.render(this.scene, this.camera)
    } catch {}
  }

  private animateRigSmooth(rig: FighterRig, f: FighterState, dt: number) {
    if (f.eliminated || f.action === "defeat") {
      const k = Math.min(1, 1 - Math.exp(-10 * dt))
      rig.bodyGroup.rotation.x = THREE.MathUtils.lerp(rig.bodyGroup.rotation.x, -Math.PI / 2, k)
      rig.bodyGroup.position.y = THREE.MathUtils.lerp(rig.bodyGroup.position.y, 0.25, k)
      rig.hpBarBg.visible = false
      rig.hpBarFill.visible = false
      rig.auraRing.visible = false
      rig.shadowDisc.visible = false
      return
    }

    rig.hpBarBg.visible = true
    rig.hpBarFill.visible = true
    rig.auraRing.visible = true
    rig.shadowDisc.visible = true

    let bRotX = 0
    let bRotY = 0
    let bPosY = 0
    let lArmX = 0
    let lArmZ = 0
    let rArmX = 0
    let rArmZ = 0
    let lLegX = 0
    let rLegX = 0
    let blendSpeed = 16

    const t = this.animTime
    switch (f.action) {
      case "walk":
      case "run": {
        const freq = f.action === "run" ? 13.5 : 8.5
        const amp = f.action === "run" ? 0.88 : 0.52
        lLegX = Math.sin(t * freq) * amp
        rLegX = -Math.sin(t * freq) * amp
        lArmX = -Math.sin(t * freq) * amp * 0.85
        rArmX = Math.sin(t * freq) * amp * 0.85
        bRotX = f.action === "run" ? 0.18 : 0.06
        bPosY = Math.abs(Math.sin(t * freq)) * 0.09
        blendSpeed = 18
        break
      }
      case "jump": {
        lArmX = -2.1
        rArmX = -2.1
        lLegX = 0.45
        rLegX = -0.35
        blendSpeed = 14
        break
      }
      case "dodge": {
        bRotX = 0.45
        bRotY = Math.sin(t * 26) * 0.55
        blendSpeed = 24
        break
      }
      case "punch": {
        rArmX = -1.75
        lArmX = -0.45
        bRotY = 0.42
        blendSpeed = 28
        break
      }
      case "kick": {
        rLegX = -1.65
        bRotX = -0.24
        lArmZ = -0.75
        rArmZ = 0.75
        blendSpeed = 26
        break
      }
      case "special": {
        lArmZ = -1.55
        rArmZ = 1.55
        lArmX = -1.25
        rArmX = -1.25
        bPosY = 0.36 + Math.sin(t * 22) * 0.06
        blendSpeed = 24
        break
      }
      case "block": {
        lArmX = -1.28
        lArmZ = 0.62
        rArmX = -1.28
        rArmZ = -0.62
        blendSpeed = 22
        break
      }
      case "hit": {
        bRotX = -0.38
        lArmZ = -0.55
        rArmZ = 0.55
        blendSpeed = 28
        break
      }
      default: {
        bPosY = Math.sin(t * 3.2) * 0.035
        lArmX = -0.25 + Math.sin(t * 3.2) * 0.05
        rArmX = -0.35 - Math.sin(t * 3.2) * 0.05
        blendSpeed = 12
        break
      }
    }

    const alpha = Math.min(1, 1 - Math.exp(-blendSpeed * dt))
    rig.bodyGroup.rotation.x = THREE.MathUtils.lerp(rig.bodyGroup.rotation.x, bRotX, alpha)
    rig.bodyGroup.rotation.y = THREE.MathUtils.lerp(rig.bodyGroup.rotation.y, bRotY, alpha)
    rig.bodyGroup.position.y = THREE.MathUtils.lerp(rig.bodyGroup.position.y, bPosY, alpha)
    rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, lArmX, alpha)
    rig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, lArmZ, alpha)
    rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, rArmX, alpha)
    rig.rightArmPivot.rotation.z = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, rArmZ, alpha)
    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, lLegX, alpha)
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, rLegX, alpha)
  }

  public dispose() {
    this.disposed = true
    try {
      this.resizeObserver?.disconnect()
      if (this.orientationListener && typeof window !== "undefined") {
        window.removeEventListener("orientationchange", this.orientationListener)
        window.removeEventListener("resize", this.orientationListener)
      }
      for (const fx of this.fxList) {
        this.scene.remove(fx.mesh)
        if (!fx.sharedGeo) fx.mesh.geometry.dispose()
        ;(fx.mesh.material as THREE.Material).dispose()
      }
      this.fxList = []
      this.sharedSparkGeo.dispose()
      this.sharedTrailGeo.dispose()
      this.floorTexture?.dispose()
      this.renderer.dispose()
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement)
      }
    } catch {}
  }
}
