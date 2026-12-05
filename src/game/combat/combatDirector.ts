import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  Raycaster,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Object3D,
} from 'three'
import type { SfxPool } from '../../engine/audio/sfxPool'
import type {
  Attributes,
  CombatHitEvent,
  CombatService,
  DropStack,
  EntityHandle,
} from '../../engine'
import type { EffectsService } from '../../engine/fx/EffectsService'
import type { InteractionService } from '../../engine/interaction/interactionService'
import type { Engine } from '../../engine/Engine'
import type { Vector3Tuple } from '../../engine/fx/particles'
import { createHitFeedback, type HitFeedback } from '../../engine/combat/hitFeedback'
import { rollDrops } from '../../engine/combat/drops'
import { createAttributes } from '../../engine/combat/attributes'
import { createWaveSpawner, type WaveSpawner, type WaveTable } from '../../engine/spawn/waveSpawner'
import { DROP_ITEMS, ENEMY_SPECS, SPAWN_POINTS, WAVE_TABLE, type EnemySpec } from '../data/enemies'

/** 受击闪白持续时间（秒） */
const HIT_FLASH_SECONDS = 0.12
/** 准星攻击的最大距离（米，从相机起算） */
const ATTACK_RANGE = 16
/** 掉落物落地高度（米），场景里没有可命中地形时兜底 */
const PICKUP_REST_Y = 0.26
/** 掉落物中心到支撑面的距离（八面体半径） */
const PICKUP_RADIUS = 0.18
const GRAVITY = 9.8
/** 掉落物对象池类型 */
const PICKUP_KIND = 'pickup'

export interface PickupEvent {
  /** 掉落物 id（对应 DROP_ITEMS） */
  id: string
  count: number
}

export interface CombatDirectorOptions {
  combat: CombatService
  /** 命中特效；省略则不播粒子 */
  fx?: Pick<EffectsService, 'hit'>
  /** 音效池；未注册的音效名自动跳过 */
  sfx?: Pick<SfxPool, 'play' | 'has'>
  /** 交互服务；拾取需要注册准星目标 */
  interaction?: Pick<InteractionService, 'registerTarget'>
  /** 刷怪表，默认演示关卡 */
  table?: WaveTable
  /** 随机源（掉落几率与散落方向），测试可注入固定序列 */
  rng?: () => number
  /** 拾取提示文案，默认「拾取」 */
  pickupPrompt?: string
}

export interface CombatDirector {
  readonly spawner: WaveSpawner
  /** 场上存活敌人数 */
  readonly enemyCount: number
  /** 当前存活敌人的 targetId（已按实例注册到 CombatService） */
  readonly enemyIds: readonly string[]
  /** 场上未被拾取的掉落物数量 */
  readonly pickupCount: number
  /** 开始刷怪（进入 play 时调用） */
  start(): void
  /** 结束关卡并回收全部敌人（回菜单 / 结束时调用） */
  stop(): void
  /** 推进受击表现与掉落物物理；引擎系统每帧调用，测试可直接调用 */
  update(delta: number, scene?: Object3D | null): void
  /** 准星射线攻击：命中最近敌人并结算，返回命中事件 */
  attack(camera: Camera, maxDistance?: number): CombatHitEvent | null
  /** 订阅拾取成功，返回取消订阅函数 */
  subscribePickup(listener: (pickup: PickupEvent) => void): () => void
  /** 注销系统、订阅与共享资源 */
  dispose(): void
}

interface EnemyEntity {
  spec: EnemySpec
  attributes: Attributes
  group: Group
  material: MeshStandardMaterial
  /** 每次生成唯一，避免对象池槽位复用后旧 targetId 仍可命中 */
  targetId: string | null
  unregisterCombat: (() => void) | null
  /** 受击闪白剩余时间（秒） */
  hitTimer: number
}

interface PickupEntity {
  group: Group
  material: MeshStandardMaterial
  itemId: string
  count: number
  velocityY: number
  resting: boolean
  /** 该掉落物的落地高度，生成时按脚下地形射线求得 */
  restY: number
  handle: EntityHandle<PickupEntity> | null
  unregister: (() => void) | null
}

/**
 * 战斗导演（#14）：把属性/伤害管线接到真实实体上。
 * - 敌人走对象池生成，属性按实例注册到 CombatService
 * - 命中反馈统一由 createHitFeedback 消费（特效 + 音效 + 闪白）
 * - 击杀按掉落表生成掉落物，可准星拾取
 * - 玩家准星射线攻击敌人，伤害飘字沿用 DamageNumberBridge
 */
export function createCombatDirector(
  engine: Engine,
  options: CombatDirectorOptions,
): CombatDirector {
  const { combat } = options
  const rng = options.rng ?? Math.random
  const pickupPrompt = options.pickupPrompt ?? '拾取'

  const liveEnemies = new Map<string, EntityHandle<EnemyEntity>>()
  const livePickups = new Set<PickupEntity>()
  const pickupListeners = new Set<(pickup: PickupEvent) => void>()
  const geometries = new Map<string, BufferGeometry>()

  let targetSerial = 0
  let pickupSerial = 0
  let spawnCursor = 0
  /** 最近一帧传入的渲染场景，掉落物生成时立刻挂载，避免交互射线读到未入场景的矩阵 */
  let currentScene: Object3D | null = null

  const geometryFor = (key: string, create: () => BufferGeometry): BufferGeometry => {
    const cached = geometries.get(key)
    if (cached) return cached
    const geometry = create()
    geometries.set(key, geometry)
    return geometry
  }

  const createEnemyEntity = (spec: EnemySpec): EnemyEntity => {
    const material = new MeshStandardMaterial({ color: spec.color, roughness: 0.55, metalness: 0.05 })
    const mesh = new Mesh(
      geometryFor(spec.kind, () => new CylinderGeometry(spec.radius, spec.radius, spec.height, 20)),
      material,
    )
    mesh.castShadow = true
    mesh.receiveShadow = true

    const group = new Group()
    group.userData.combatEntity = true
    group.add(mesh)

    return {
      spec,
      attributes: createAttributes({
        maxHealth: spec.maxHealth,
        attack: spec.attack,
        defense: spec.defense,
      }),
      group,
      material,
      targetId: null,
      unregisterCombat: null,
      hitTimer: 0,
    }
  }

  const releaseEnemy = (enemy: EnemyEntity) => {
    if (enemy.targetId) liveEnemies.delete(enemy.targetId)
    enemy.unregisterCombat?.()
    enemy.unregisterCombat = null
    enemy.targetId = null
    enemy.hitTimer = 0
    enemy.group.userData.targetId = undefined
    enemy.group.scale.setScalar(1)
    enemy.material.emissive.setScalar(0)
    enemy.group.visible = false
    enemy.group.removeFromParent()
  }

  const createPickupEntity = (): PickupEntity => {
    const material = new MeshStandardMaterial({
      color: DROP_ITEMS.coin.color,
      roughness: 0.3,
      metalness: 0.2,
      emissive: DROP_ITEMS.coin.color,
      emissiveIntensity: 0.35,
    })
    const mesh = new Mesh(geometryFor(PICKUP_KIND, () => new OctahedronGeometry(0.18, 0)), material)
    mesh.castShadow = true

    const group = new Group()
    group.userData.combatEntity = true
    group.userData.pickup = true
    group.add(mesh)

    return {
      group,
      material,
      itemId: '',
      count: 0,
      velocityY: 0,
      resting: false,
      restY: PICKUP_REST_Y,
      handle: null,
      unregister: null,
    }
  }

  const releasePickup = (pickup: PickupEntity) => {
    pickup.unregister?.()
    pickup.unregister = null
    pickup.handle = null
    livePickups.delete(pickup)
    pickup.itemId = ''
    pickup.count = 0
    pickup.velocityY = 0
    pickup.resting = false
    pickup.restY = PICKUP_REST_Y
    pickup.group.visible = false
    pickup.group.removeFromParent()
  }

  // 敌人类型必须在 spawner.start 之前注册；reset 保证槽位复用时回到满血
  for (const spec of ENEMY_SPECS) {
    engine.pool.registerKind<EnemyEntity>(spec.kind, {
      create: () => createEnemyEntity(spec),
      reset: (enemy) => {
        enemy.attributes.reset()
        enemy.targetId = null
        enemy.hitTimer = 0
        enemy.group.userData.targetId = undefined
        enemy.material.emissive.setScalar(0)
        enemy.group.scale.setScalar(1)
        enemy.group.visible = true
      },
      release: releaseEnemy,
      dispose: (enemy) => {
        releaseEnemy(enemy)
        enemy.material.dispose()
      },
    })
  }

  engine.pool.registerKind<PickupEntity>(PICKUP_KIND, {
    create: createPickupEntity,
    reset: releasePickup,
    release: releasePickup,
    dispose: (pickup) => {
      releasePickup(pickup)
      pickup.material.dispose()
    },
  })

  const spawner = createWaveSpawner(engine, {
    table: options.table ?? WAVE_TABLE,
    onSpawn(handle) {
      const enemy = handle.entity as EnemyEntity
      const targetId = `${enemy.spec.kind}#${handle.id}#${++targetSerial}`
      const [x, z] = SPAWN_POINTS[spawnCursor % SPAWN_POINTS.length]
      spawnCursor += 1

      enemy.targetId = targetId
      enemy.group.userData.targetId = targetId
      enemy.group.position.set(x, enemy.spec.height / 2 + 0.05, z)
      enemy.group.rotation.set(0, 0, 0)
      enemy.group.scale.setScalar(1)
      enemy.group.visible = true
      enemy.material.emissive.setScalar(0)
      enemy.hitTimer = 0
      enemy.unregisterCombat = combat.register(targetId, enemy.attributes)
      liveEnemies.set(targetId, handle as EntityHandle<EnemyEntity>)
    },
  })

  const collect = (pickup: PickupEntity) => {
    const handle = pickup.handle
    if (!handle || !handle.active) return
    const event: PickupEvent = { id: pickup.itemId, count: pickup.count }
    // 先回收再广播：回调里读到的始终是最终状态
    handle.release()
    if (options.sfx?.has('pickup')) options.sfx.play('pickup')
    for (const listener of [...pickupListeners]) listener(event)
  }

  /** 判定对象是否属于战斗实体（敌人/掉落物本身不参与落地射线） */
  const belongsToCombatEntity = (object: Object3D): boolean => {
    let node: Object3D | null = object
    while (node) {
      if (node.userData.combatEntity) return true
      node = node.parent
    }
    return false
  }

  const landingRay = new Raycaster()
  const landingOrigin = new Vector3()
  const down = new Vector3(0, -1, 0)

  /** 从掉落点向下找第一块地形表面，避免掉落物穿过平台落到地面 */
  const findLandingY = (position: Vector3): number => {
    if (!currentScene) return PICKUP_REST_Y
    currentScene.updateMatrixWorld()

    const landables: Mesh[] = []
    currentScene.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh || belongsToCombatEntity(mesh)) return
      landables.push(mesh)
    })
    if (landables.length === 0) return PICKUP_REST_Y

    landingOrigin.set(position.x, position.y + 2, position.z)
    landingRay.set(landingOrigin, down)
    landingRay.far = 20
    const [first] = landingRay.intersectObjects(landables, false)
    return first ? first.point.y + PICKUP_RADIUS : PICKUP_REST_Y
  }

  /** 生成一个掉落物；位置带随机散落，随后由 update 落地 */
  const spawnPickup = (stack: DropStack, origin: Vector3Tuple) => {
    const handle = engine.pool.spawn<PickupEntity>(PICKUP_KIND)
    const pickup = handle.entity
    const item = DROP_ITEMS[stack.id]
    const angle = rng() * Math.PI * 2
    const radius = 0.3 + rng() * 0.5
    const color = item?.color ?? DROP_ITEMS.coin.color

    pickup.itemId = stack.id
    pickup.count = stack.count
    pickup.material.color.set(color)
    pickup.material.emissive.set(color)
    pickup.group.position.set(
      origin[0] + Math.cos(angle) * radius,
      origin[1] + 0.15,
      origin[2] + Math.sin(angle) * radius,
    )
    pickup.group.rotation.set(0, angle, 0)
    pickup.group.visible = true
    pickup.velocityY = 1.6
    pickup.resting = false
    pickup.restY = findLandingY(pickup.group.position)
    pickup.handle = handle
    livePickups.add(pickup)
    currentScene?.add(pickup.group)

    const targetId = `${PICKUP_KIND}#${handle.id}#${++pickupSerial}`
    pickup.unregister =
      options.interaction?.registerTarget({
        id: targetId,
        object: pickup.group,
        prompt: pickupPrompt,
        onInteract: () => collect(pickup),
      }) ?? null
  }

  /** 击杀结算：按掉落表生成掉落物后回收敌人 */
  const unsubscribeDeath = combat.subscribe((event) => {
    if (!event.killed) return
    const handle = liveEnemies.get(event.targetId)
    if (!handle || !handle.active) return

    const enemy = handle.entity
    const { x, y, z } = enemy.group.position
    for (const stack of rollDrops(enemy.spec.drops, rng)) {
      spawnPickup(stack, [x, y, z])
    }
    handle.release()
  })

  const feedback: HitFeedback = createHitFeedback({
    combat,
    ...(options.fx ? { fx: options.fx } : {}),
    ...(options.sfx ? { sfx: options.sfx } : {}),
    onHit(event) {
      if (event.killed) return
      const handle = liveEnemies.get(event.targetId)
      if (handle?.active) handle.entity.hitTimer = HIT_FLASH_SECONDS
    },
  })

  const update = (delta: number, scene?: Object3D | null) => {
    if (scene) currentScene = scene

    for (const handle of liveEnemies.values()) {
      if (!handle.active) continue
      const enemy = handle.entity
      if (scene && !enemy.group.parent) scene.add(enemy.group)
      if (enemy.hitTimer <= 0) continue

      enemy.hitTimer = Math.max(0, enemy.hitTimer - delta)
      const strength = enemy.hitTimer / HIT_FLASH_SECONDS
      enemy.material.emissive.setScalar(strength)
      enemy.group.scale.setScalar(1 + 0.12 * strength)
      if (enemy.hitTimer === 0) {
        enemy.material.emissive.setScalar(0)
        enemy.group.scale.setScalar(1)
      }
    }

    for (const pickup of livePickups) {
      if (scene && !pickup.group.parent) scene.add(pickup.group)
      if (!pickup.resting) {
        pickup.velocityY -= GRAVITY * delta
        pickup.group.position.y += pickup.velocityY * delta
        if (pickup.group.position.y <= pickup.restY) {
          pickup.group.position.y = pickup.restY
          pickup.velocityY = 0
          pickup.resting = true
        }
      }
      pickup.group.rotation.y += delta * 2.4
    }
  }

  const attackRaycaster = new Raycaster()
  const screenCenter = new Vector2(0, 0)

  const attack = (camera: Camera, maxDistance = ATTACK_RANGE): CombatHitEvent | null => {
    const player = combat.get('player')
    if (!player || !player.alive || liveEnemies.size === 0) return null

    const groups: Object3D[] = []
    for (const handle of liveEnemies.values()) {
      if (handle.active) groups.push(handle.entity.group)
    }
    if (groups.length === 0) return null

    camera.updateMatrixWorld()
    // 对象池实体刚生成时世界矩阵可能尚未刷新，射线前统一更新
    for (const group of groups) group.updateMatrixWorld(true)
    attackRaycaster.setFromCamera(screenCenter, camera)
    attackRaycaster.far = maxDistance
    const [first] = attackRaycaster.intersectObjects(groups, true)
    if (!first) return null

    let node: Object3D | null = first.object
    while (node && typeof node.userData.targetId !== 'string') node = node.parent
    const targetId = node?.userData.targetId
    if (typeof targetId !== 'string') return null

    return combat.strike(targetId, player.attack, {
      position: [first.point.x, first.point.y, first.point.z],
    })
  }

  let leftDown = false
  const removeSystem = engine.addSystem({
    name: 'combat',
    update(context) {
      update(context.scaledDelta, context.frame.scene)

      const pressed = engine.input.wasPressed('attack')
      const mouseDown = engine.input.isMouseDown(0)
      // 未锁定指针时点击属于「锁定视角」，不当作攻击
      const clicked = engine.input.pointer.locked && mouseDown && !leftDown
      leftDown = mouseDown
      if (!pressed && !clicked) return

      const camera = context.frame.camera
      if (camera) attack(camera)
    },
  })

  return {
    spawner,
    get enemyCount() {
      return liveEnemies.size
    },
    get enemyIds() {
      return [...liveEnemies.keys()]
    },
    get pickupCount() {
      return livePickups.size
    },
    start: () => spawner.start(),
    stop: () => spawner.end(),
    update,
    attack,
    subscribePickup(listener) {
      pickupListeners.add(listener)
      return () => {
        pickupListeners.delete(listener)
      }
    },
    dispose() {
      removeSystem()
      unsubscribeDeath()
      feedback.dispose()
      spawner.dispose()
      for (const pickup of [...livePickups]) {
        if (pickup.handle?.active) pickup.handle.release()
        else releasePickup(pickup)
      }
      for (const geometry of geometries.values()) geometry.dispose()
      geometries.clear()
      pickupListeners.clear()
      liveEnemies.clear()
    },
  }
}
