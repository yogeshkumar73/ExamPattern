"use client"

import * as THREE from "three"
import { ARENA_3D_RULES } from "./rules"
import { CHARACTERS_3D, type AttackType, type CharacterId, type FighterState } from "./types"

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
  blockShield: THREE.Mesh
  auraRing: THREE.Mesh
  hpBarBg: THREE.Mesh
  hpBarFill: THREE.Mesh
  targetPos: THREE.Vector3
  targetRotY: number
}

interface FxParticle {
  mesh: THREE.Mesh
  vel: THREE.Vector3
  life: number
  maxLife: number
  scaleGrow?: number
}

export class Arena3DSceneController {
  private container: HTMLElement
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private renderer: THREE.WebGLRenderer
  private fighters = new Map<string, FighterRig>()
  private fxList: FxParticle[] = []
  private boundaryRing!: THREE.Mesh
  private resizeObserver: ResizeObserver | null = null
  private orientationListener: (() => void) | null = null
  private animTime = 0
  private cameraYaw = 0
  private cameraPitch = 0.42
  private cameraDist = 11.5
  private shakeAmount = 0
  private disposed = false
  private contextLost = false

  constructor(container: HTMLElement) {
    this.container = container
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color("#070916")
    this.scene.fog = new THREE.FogExp2("#070916", 0.018)

    const width = Math.max(320, container.clientWidth || 800)
    const height = Math.max(240, container.clientHeight || 500)
    const isPortrait = width < height

    this.camera = new THREE.PerspectiveCamera(isPortrait ? 65 : 56, width / height, 0.1, 160)
    this.cameraDist = isPortrait ? 13.5 : 11.0

    const isLowDprDevice = typeof window !== "undefined" && window.innerWidth < 768
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isLowDprDevice,
      powerPreference: "high-performance",
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isLowDprDevice ? 1.5 : 2))
    this.renderer.setSize(width, height)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap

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
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement
  }

  public adjustCameraOrbit(deltaYaw: number, deltaPitch: number) {
    this.cameraYaw += deltaYaw
    this.cameraPitch = Math.max(0.18, Math.min(1.05, this.cameraPitch + deltaPitch))
  }

  public getCameraYaw(): number {
    return this.cameraYaw
  }

  public triggerShake(amount = 0.35) {
    this.shakeAmount = Math.max(this.shakeAmount, amount)
  }

  private handleResize() {
    if (this.disposed || this.contextLost) return
    try {
      const width = Math.max(240, this.container.clientWidth)
      const height = Math.max(200, this.container.clientHeight)
      const isPortrait = width < height
      this.camera.fov = isPortrait ? 66 : 56
      this.cameraDist = isPortrait ? 13.5 : 11.0
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(width, height)
    } catch {}
  }

  private buildArenaEnvironment() {
    // Lights
    const hemi = new THREE.HemisphereLight("#818cf8", "#0f172a", 0.9)
    this.scene.add(hemi)

    const dirLight = new THREE.DirectionalLight("#e0e7ff", 1.8)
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

    const rimLight = new THREE.PointLight("#22d3ee", 2.2, 42)
    rimLight.position.set(-12, 8, -12)
    this.scene.add(rimLight)

    const warmLight = new THREE.PointLight("#ec4899", 1.8, 42)
    warmLight.position.set(12, 8, 12)
    this.scene.add(warmLight)

    // Main circular arena platform
    const floorGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS, ARENA_3D_RULES.ARENA_RADIUS + 1.2, 1.4, 48)
    const floorMat = new THREE.MeshStandardMaterial({
      color: "#111827",
      metalness: 0.45,
      roughness: 0.55,
    })
    const floor = new THREE.Mesh(floorGeo, floorMat)
    floor.position.y = -0.7
    floor.receiveShadow = true
    this.scene.add(floor)

    // Inner combat mat
    const matGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS - 1.2, ARENA_3D_RULES.ARENA_RADIUS - 1.2, 0.06, 48)
    const matMat = new THREE.MeshStandardMaterial({
      color: "#1e1b4b",
      metalness: 0.3,
      roughness: 0.7,
    })
    const innerMat = new THREE.Mesh(matGeo, matMat)
    innerMat.position.y = 0.01
    innerMat.receiveShadow = true
    this.scene.add(innerMat)

    // Polar grid helper
    const grid = new THREE.PolarGridHelper(ARENA_3D_RULES.ARENA_RADIUS - 0.5, 12, 6, 48, "#6366f1", "#312e81")
    grid.position.y = 0.05
    this.scene.add(grid)

    // Glowing arena energy boundary ring
    const ringGeo = new THREE.TorusGeometry(ARENA_3D_RULES.ARENA_RADIUS, 0.16, 12, 64)
    const ringMat = new THREE.MeshBasicMaterial({ color: "#22d3ee" })
    this.boundaryRing = new THREE.Mesh(ringGeo, ringMat)
    this.boundaryRing.rotation.x = Math.PI / 2
    this.boundaryRing.position.y = 0.15
    this.scene.add(this.boundaryRing)

    // Translucent barrier wall
    const wallGeo = new THREE.CylinderGeometry(ARENA_3D_RULES.ARENA_RADIUS, ARENA_3D_RULES.ARENA_RADIUS, 1.6, 48, 1, true)
    const wallMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const wall = new THREE.Mesh(wallGeo, wallMat)
    wall.position.y = 0.8
    this.scene.add(wall)

    // 4 Tactical Pillars matching ARENA_3D_RULES.PILLARS
    for (const p of ARENA_3D_RULES.PILLARS) {
      const pillarGroup = new THREE.Group()
      pillarGroup.position.set(p.x, 0, p.z)

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(p.r, p.r * 1.08, 4.2, 16),
        new THREE.MeshStandardMaterial({ color: "#1e293b", metalness: 0.65, roughness: 0.3 })
      )
      base.position.y = 2.1
      base.castShadow = true
      base.receiveShadow = true
      pillarGroup.add(base)

      const neonRing = new THREE.Mesh(
        new THREE.TorusGeometry(p.r + 0.04, 0.06, 8, 24),
        new THREE.MeshBasicMaterial({ color: "#818cf8" })
      )
      neonRing.rotation.x = Math.PI / 2
      neonRing.position.y = 2.5
      pillarGroup.add(neonRing)

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(p.r * 0.7, p.r, 0.4, 16),
        new THREE.MeshStandardMaterial({ color: "#312e81", emissive: "#4f46e5", emissiveIntensity: 0.8 })
      )
      cap.position.y = 4.35
      pillarGroup.add(cap)

      this.scene.add(pillarGroup)
    }

    // Floating background stars/sparks
    const starCount = 240
    const starPos = new Float32Array(starCount * 3)
    for (let i = 0; i < starCount; i++) {
      const ang = Math.random() * Math.PI * 2
      const rad = 26 + Math.random() * 35
      starPos[i * 3] = Math.cos(ang) * rad
      starPos[i * 3 + 1] = -4 + Math.random() * 28
      starPos[i * 3 + 2] = Math.sin(ang) * rad
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3))
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: "#93c5fd", size: 0.22 }))
    this.scene.add(stars)
  }

  private getCharacterColors(characterId: CharacterId) {
    return CHARACTERS_3D.find((c) => c.id === characterId) || CHARACTERS_3D[0]
  }

  private createFighterRig(f: FighterState, isLocal: boolean): FighterRig {
    const spec = this.getCharacterColors(f.characterId)
    const root = new THREE.Group()
    const bodyGroup = new THREE.Group()
    root.add(bodyGroup)

    const primaryMat = new THREE.MeshStandardMaterial({
      color: spec.primaryColor,
      metalness: 0.45,
      roughness: 0.35,
    })
    const accentMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      metalness: 0.55,
      roughness: 0.25,
    })
    const visorMat = new THREE.MeshStandardMaterial({
      color: spec.emissiveColor,
      emissive: spec.emissiveColor,
      emissiveIntensity: 1.5,
    })
    const darkMat = new THREE.MeshStandardMaterial({
      color: "#0f172a",
      metalness: 0.4,
      roughness: 0.5,
    })

    // Torso
    const torsoWidth = f.characterId === "titan-vanguard" ? 0.92 : 0.72
    const torso = new THREE.Mesh(new THREE.BoxGeometry(torsoWidth, 0.95, 0.46), primaryMat)
    torso.position.y = 1.32
    torso.castShadow = true
    bodyGroup.add(torso)

    // Chest core emblem
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.5), visorMat)
    core.position.set(0, 1.38, 0)
    bodyGroup.add(core)

    // Head + Visor
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), accentMat)
    head.position.y = 2.08
    head.castShadow = true
    bodyGroup.add(head)

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.08), visorMat)
    visor.position.set(0, 2.08, 0.22)
    bodyGroup.add(visor)

    // Arms
    const armOffsetX = torsoWidth / 2 + 0.15
    const makeArm = (side: -1 | 1) => {
      const pivot = new THREE.Group()
      pivot.position.set(side * armOffsetX, 1.68, 0)
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.65, 0.22), darkMat)
      upper.position.y = -0.28
      upper.castShadow = true
      pivot.add(upper)
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.27, 0.27), accentMat)
      glove.position.y = -0.66
      glove.castShadow = true
      pivot.add(glove)
      bodyGroup.add(pivot)
      return pivot
    }
    const leftArmPivot = makeArm(-1)
    const rightArmPivot = makeArm(1)

    // Legs
    const makeLeg = (side: -1 | 1) => {
      const pivot = new THREE.Group()
      pivot.position.set(side * 0.2, 0.85, 0)
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.72, 0.26), darkMat)
      leg.position.y = -0.34
      leg.castShadow = true
      pivot.add(leg)
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.34), primaryMat)
      boot.position.set(0, -0.74, 0.04)
      boot.castShadow = true
      pivot.add(boot)
      bodyGroup.add(pivot)
      return pivot
    }
    const leftLegPivot = makeLeg(-1)
    const rightLegPivot = makeLeg(1)

    // Block Shield Dome
    const blockShield = new THREE.Mesh(
      new THREE.SphereGeometry(1.18, 20, 16),
      new THREE.MeshBasicMaterial({
        color: "#38bdf8",
        transparent: true,
        opacity: 0.26,
        wireframe: true,
      })
    )
    blockShield.position.y = 1.25
    blockShield.visible = false
    root.add(blockShield)

    // Ground selection/team aura ring
    const auraRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.86, 28),
      new THREE.MeshBasicMaterial({
        color: isLocal ? "#22d3ee" : spec.primaryColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isLocal ? 0.9 : 0.45,
      })
    )
    auraRing.rotation.x = -Math.PI / 2
    auraRing.position.y = 0.06
    root.add(auraRing)

    // Floating 3D Health Bar above fighter
    const hpBarBg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 0.14),
      new THREE.MeshBasicMaterial({ color: "#0f172a", side: THREE.DoubleSide })
    )
    hpBarBg.position.y = 2.65
    root.add(hpBarBg)

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.14, 0.09),
      new THREE.MeshBasicMaterial({ color: isLocal ? "#10b981" : "#f43f5e", side: THREE.DoubleSide })
    )
    hpBarFill.position.set(0, 2.65, 0.01)
    root.add(hpBarFill)

    root.position.set(f.x, f.y, f.z)
    root.rotation.y = f.rotY
    this.scene.add(root)

    return {
      root,
      bodyGroup,
      head,
      visor,
      torso,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      blockShield,
      auraRing,
      hpBarBg,
      hpBarFill,
      targetPos: new THREE.Vector3(f.x, f.y, f.z),
      targetRotY: f.rotY,
    }
  }

  public spawnAttackFx(x: number, y: number, z: number, rotY: number, type: AttackType) {
    if (type === "special") {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.85, 32),
        new THREE.MeshBasicMaterial({
          color: "#f43f5e",
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
        })
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.set(x, y + 0.2, z)
      this.scene.add(ring)
      this.fxList.push({
        mesh: ring,
        vel: new THREE.Vector3(0, 0.2, 0),
        life: 0.45,
        maxLife: 0.45,
        scaleGrow: 12.5,
      })
    } else {
      const fx = new THREE.Mesh(
        new THREE.SphereGeometry(type === "kick" ? 0.36 : 0.24, 10, 10),
        new THREE.MeshBasicMaterial({
          color: type === "kick" ? "#f59e0b" : "#38bdf8",
          transparent: true,
          opacity: 0.85,
        })
      )
      fx.position.set(x + Math.sin(rotY) * 1.15, y + 1.25, z + Math.cos(rotY) * 1.15)
      this.scene.add(fx)
      this.fxList.push({
        mesh: fx,
        vel: new THREE.Vector3(Math.sin(rotY) * 4, 0.4, Math.cos(rotY) * 4),
        life: 0.2,
        maxLife: 0.2,
        scaleGrow: 2.2,
      })
    }
  }

  public spawnHitSparks(x: number, y: number, z: number, blocked: boolean) {
    const color = blocked ? "#38bdf8" : "#fb7185"
    const count = blocked ? 8 : 14
    for (let i = 0; i < count; i++) {
      const spark = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.12, 0.12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 })
      )
      spark.position.set(x, y, z)
      this.scene.add(spark)
      const ang = Math.random() * Math.PI * 2
      const spd = 2.5 + Math.random() * 5
      this.fxList.push({
        mesh: spark,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 2 + Math.random() * 4, Math.sin(ang) * spd),
        life: 0.38,
        maxLife: 0.38,
      })
    }
    if (!blocked) {
      this.triggerShake(0.22)
    }
  }

  public syncAndRender(
    fightersList: FighterState[],
    localPlayerId: string | null,
    dt: number
  ) {
    if (this.disposed || this.contextLost) return
    try {
      this.animTime += dt

    // Pulse boundary ring
    if (this.boundaryRing) {
      const mat = this.boundaryRing.material as THREE.MeshBasicMaterial
      mat.opacity = 0.75 + 0.25 * Math.sin(this.animTime * 3)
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

    for (const f of fightersList) {
      const isLocal = f.playerId === localPlayerId
      let rig = this.fighters.get(f.playerId)
      if (!rig) {
        rig = this.createFighterRig(f, isLocal)
        this.fighters.set(f.playerId, rig)
      }

      if (isLocal) {
        // Local player uses predicted immediate coordinates for zero input lag
        rig.root.position.set(f.x, f.y, f.z)
        rig.root.rotation.y = f.rotY
        localRig = rig
        if (!f.eliminated) cameraTargetFighter = f
      } else {
        // Remote players smoothly interpolate
        rig.targetPos.set(f.x, f.y, f.z)
        rig.root.position.lerp(rig.targetPos, Math.min(1, dt * 16))
        const diff = Math.atan2(Math.sin(f.rotY - rig.root.rotation.y), Math.cos(f.rotY - rig.root.rotation.y))
        rig.root.rotation.y += diff * Math.min(1, dt * 16)
        if (!cameraTargetFighter && !f.eliminated) {
          cameraTargetFighter = f
        }
      }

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
        rig.blockShield.rotation.y += dt * 2.5
      }

      // Procedural skeletal animations
      this.animateRig(rig, f)
    }

    // Update FX particles
    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const fx = this.fxList[i]
      fx.life -= dt
      if (fx.life <= 0) {
        this.scene.remove(fx.mesh)
        this.fxList.splice(i, 1)
        continue
      }
      fx.mesh.position.addScaledVector(fx.vel, dt)
      if (fx.scaleGrow) {
        const s = 1 + (1 - fx.life / fx.maxLife) * fx.scaleGrow
        fx.mesh.scale.set(s, s, s)
      } else {
        fx.vel.y -= 12 * dt
      }
      const mat = fx.mesh.material as THREE.MeshBasicMaterial
      if (mat.transparent) {
        mat.opacity = Math.max(0, fx.life / fx.maxLife)
      }
    }

    // Follow camera (tracks local fighter, or surviving fighter in spectator mode)
    const focusRig =
      (localRig && !fightersList.find((f) => f.playerId === localPlayerId)?.eliminated ? localRig : null) ||
      (cameraTargetFighter ? this.fighters.get(cameraTargetFighter.playerId) || null : null)

    const targetPos = focusRig ? focusRig.root.position : new THREE.Vector3(0, 1, 0)
    const camX = targetPos.x - Math.sin(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDist
    const camY = targetPos.y + 2.1 + Math.sin(this.cameraPitch) * this.cameraDist
    const camZ = targetPos.z - Math.cos(this.cameraYaw) * Math.cos(this.cameraPitch) * this.cameraDist

    let shakeX = 0
    let shakeY = 0
    if (this.shakeAmount > 0.01) {
      shakeX = (Math.random() - 0.5) * this.shakeAmount
      shakeY = (Math.random() - 0.5) * this.shakeAmount
      this.shakeAmount *= Math.pow(0.05, dt)
    }

    this.camera.position.lerp(new THREE.Vector3(camX + shakeX, camY + shakeY, camZ), Math.min(1, dt * 10))
    this.camera.lookAt(targetPos.x, targetPos.y + 1.4, targetPos.z)

    this.renderer.render(this.scene, this.camera)
    } catch {}
  }

  private animateRig(rig: FighterRig, f: FighterState) {
    // Reset base transforms smoothly
    rig.bodyGroup.rotation.set(0, 0, 0)
    rig.bodyGroup.position.set(0, 0, 0)
    rig.leftArmPivot.rotation.set(0, 0, 0)
    rig.rightArmPivot.rotation.set(0, 0, 0)
    rig.leftLegPivot.rotation.set(0, 0, 0)
    rig.rightLegPivot.rotation.set(0, 0, 0)

    if (f.eliminated || f.action === "defeat") {
      rig.bodyGroup.rotation.x = -Math.PI / 2
      rig.bodyGroup.position.y = 0.25
      rig.hpBarBg.visible = false
      rig.hpBarFill.visible = false
      rig.auraRing.visible = false
      return
    }

    rig.hpBarBg.visible = true
    rig.hpBarFill.visible = true
    rig.auraRing.visible = true

    const t = this.animTime
    switch (f.action) {
      case "walk":
      case "run": {
        const freq = f.action === "run" ? 13 : 8
        const amp = f.action === "run" ? 0.85 : 0.5
        rig.leftLegPivot.rotation.x = Math.sin(t * freq) * amp
        rig.rightLegPivot.rotation.x = -Math.sin(t * freq) * amp
        rig.leftArmPivot.rotation.x = -Math.sin(t * freq) * amp * 0.8
        rig.rightArmPivot.rotation.x = Math.sin(t * freq) * amp * 0.8
        rig.bodyGroup.rotation.x = f.action === "run" ? 0.16 : 0.06
        rig.bodyGroup.position.y = Math.abs(Math.sin(t * freq)) * 0.08
        break
      }
      case "jump": {
        rig.leftArmPivot.rotation.x = -2.2
        rig.rightArmPivot.rotation.x = -2.2
        rig.leftLegPivot.rotation.x = 0.45
        rig.rightLegPivot.rotation.x = -0.35
        break
      }
      case "dodge": {
        rig.bodyGroup.rotation.x = 0.45
        rig.bodyGroup.rotation.y = Math.sin(t * 24) * 0.5
        break
      }
      case "punch": {
        rig.rightArmPivot.rotation.x = -1.65
        rig.leftArmPivot.rotation.x = -0.5
        rig.bodyGroup.rotation.y = 0.35
        break
      }
      case "kick": {
        rig.rightLegPivot.rotation.x = -1.55
        rig.bodyGroup.rotation.x = -0.22
        rig.leftArmPivot.rotation.z = -0.7
        rig.rightArmPivot.rotation.z = 0.7
        break
      }
      case "special": {
        rig.leftArmPivot.rotation.z = -1.55
        rig.rightArmPivot.rotation.z = 1.55
        rig.leftArmPivot.rotation.x = -1.2
        rig.rightArmPivot.rotation.x = -1.2
        rig.bodyGroup.position.y = 0.35 + Math.sin(t * 20) * 0.06
        break
      }
      case "block": {
        rig.leftArmPivot.rotation.x = -1.25
        rig.leftArmPivot.rotation.z = 0.6
        rig.rightArmPivot.rotation.x = -1.25
        rig.rightArmPivot.rotation.z = -0.6
        break
      }
      case "hit": {
        rig.bodyGroup.rotation.x = -0.32
        rig.leftArmPivot.rotation.z = -0.5
        rig.rightArmPivot.rotation.z = 0.5
        break
      }
      default: {
        // idle breathing
        rig.bodyGroup.position.y = Math.sin(t * 3) * 0.03
        rig.leftArmPivot.rotation.x = -0.25 + Math.sin(t * 3) * 0.05
        rig.rightArmPivot.rotation.x = -0.35 - Math.sin(t * 3) * 0.05
        break
      }
    }
  }

  public dispose() {
    this.disposed = true
    try {
      this.resizeObserver?.disconnect()
      if (this.orientationListener && typeof window !== "undefined") {
        window.removeEventListener("orientationchange", this.orientationListener)
        window.removeEventListener("resize", this.orientationListener)
      }
      this.renderer.dispose()
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement)
      }
    } catch {}
  }
}
