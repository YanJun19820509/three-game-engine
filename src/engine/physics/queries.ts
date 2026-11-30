import {
  CastRayStatus,
  CastShapeStatus,
  box,
  capsule,
  castRay,
  castShape,
  collideShape,
  createAllCastRayCollector,
  createAllCastShapeCollector,
  createAllCollideShapeCollector,
  createDefaultCastRaySettings,
  createDefaultCastShapeSettings,
  createDefaultCollideShapeSettings,
  sphere,
} from 'crashcat'
import type {
  CastRayHit,
  CastShapeHit,
  CollideShapeHit,
  Filter,
  RigidBody,
  Shape,
  World,
} from 'crashcat'
import type { CrashcatApi } from 'react-three-game/plugins/crashcat'

export type Vec3 = [number, number, number]
export type Quaternion = [number, number, number, number]

/** 查询用的临时形状（不创建物理体）。 */
export type QueryShape =
  | { type: 'box'; halfExtents: Vec3 }
  | { type: 'sphere'; radius: number }
  | { type: 'capsule'; radius: number; halfHeight: number }

export interface QueryOptions {
  /** 仅检测这些 object layer（默认全部） */
  objectLayers?: readonly number[]
  /** 排除指定物理体 */
  excludeBodyIds?: readonly number[]
  /** 是否包含 sensor，默认 true */
  includeSensors?: boolean
  /** 自定义过滤，返回 false 的物理体不参与查询 */
  bodyFilter?: (body: RigidBody) => boolean
  collisionGroups?: number
  collisionMask?: number
}

export interface RaycastOptions extends QueryOptions {
  /** 射线最大长度，默认 100 */
  maxDistance?: number
  collideWithBackfaces?: boolean
}

export interface ShapeCastOptions extends QueryOptions {
  /** 沿位移方向的总长度，默认取位移向量长度 */
  maxDistance?: number
}

export interface OverlapOptions extends QueryOptions {
  quaternion?: Quaternion
}

export interface RaycastHit {
  nodeId: string | null
  bodyId: number
  /** 命中点（世界坐标） */
  point: Vec3
  distance: number
  fraction: number
  subShapeId: number
  materialId: number
}

export interface ShapeCastHit {
  nodeId: string | null
  bodyId: number
  /** 目标形状上的接触点（世界坐标） */
  point: Vec3
  /** 接触法线（世界坐标，指向被投射形状） */
  normal: Vec3
  fraction: number
  distance: number
  penetrationDepth: number
}

export interface OverlapHit {
  nodeId: string | null
  bodyId: number
  point: Vec3
  normal: Vec3
  penetration: number
}

export interface GroundCheckOptions extends QueryOptions {
  /** 向下探测的最大距离，默认 0.6 */
  maxDistance?: number
  /** 探测球半径，默认 0.05 */
  radius?: number
  /** 可行走最大坡度（度），默认 50 */
  maxSlopeAngle?: number
}

export interface GroundHit {
  nodeId: string | null
  bodyId: number
  /** 地面接触点（世界坐标） */
  point: Vec3
  /** 地面法线（世界坐标，指向探测球） */
  normal: Vec3
  /** 起点到地面的距离 */
  distance: number
  /** 坡度（度，0 为水平） */
  slopeAngle: number
  /** 是否在可行走坡度内 */
  walkable: boolean
}

/** 由地面法线计算坡度（度） */
export function slopeAngleFromNormal(normal: Vec3): number {
  const length = Math.hypot(normal[0], normal[1], normal[2])
  if (length < 1e-6) return 0
  return (Math.acos(Math.max(-1, Math.min(1, normal[1] / length))) * 180) / Math.PI
}

/** 法线是否可行走（坡度不超过 maxSlopeAngle） */
export function isWalkableNormal(normal: Vec3, maxSlopeAngle = 50): boolean {
  return slopeAngleFromNormal(normal) <= maxSlopeAngle
}

/** 悬挂在引擎上的物理查询门面，供角色控制器、AI、交互系统复用。 */
export interface PhysicsQueries {
  readonly world: World
  readonly staticObjectLayer: number
  readonly movingObjectLayer: number
  /** 按节点 id 取物理体（由 react-three-game 物理组件创建） */
  getBody(nodeId: string): RigidBody | null
  /** 按 bodyId 取物理体（查询结果反查） */
  getBodyById(bodyId: number): RigidBody | null
  raycast(origin: Vec3, direction: Vec3, options?: RaycastOptions): RaycastHit | null
  raycastAll(origin: Vec3, direction: Vec3, options?: RaycastOptions): RaycastHit[]
  shapeCast(
    shape: QueryShape,
    position: Vec3,
    displacement: Vec3,
    options?: ShapeCastOptions,
  ): ShapeCastHit | null
  shapeCastAll(
    shape: QueryShape,
    position: Vec3,
    displacement: Vec3,
    options?: ShapeCastOptions,
  ): ShapeCastHit[]
  overlapShape(shape: QueryShape, position: Vec3, options?: OverlapOptions): OverlapHit[]
  overlapSphere(center: Vec3, radius: number, options?: OverlapOptions): OverlapHit[]
  /** 向下球形扫描探测地面与坡度 */
  groundCheck(position: Vec3, options?: GroundCheckOptions): GroundHit | null
}

const IDENTITY_QUATERNION: Quaternion = [0, 0, 0, 1]
const UNIT_SCALE: Vec3 = [1, 1, 1]

function normalizeDirection(direction: Vec3): { direction: Vec3; length: number } | null {
  const [x, y, z] = direction
  const length = Math.hypot(x, y, z)
  if (length < 1e-6) return null
  return { direction: [x / length, y / length, z / length], length }
}

function createQueryFilter(base: Filter, options: QueryOptions): Filter {
  const filter: Filter = {
    enabledObjectLayers: [...base.enabledObjectLayers],
    enabledBroadphaseLayers: [...base.enabledBroadphaseLayers],
    collisionMask: options.collisionMask ?? base.collisionMask,
    collisionGroups: options.collisionGroups ?? base.collisionGroups,
    bodyFilter: undefined,
  }

  if (options.objectLayers) {
    const allowed = options.objectLayers
    for (let index = 0; index < filter.enabledObjectLayers.length; index += 1) {
      filter.enabledObjectLayers[index] = allowed.includes(index) ? 1 : 0
    }
  }

  const excludeBodyIds = options.excludeBodyIds
  filter.bodyFilter = (body) => {
    if (options.includeSensors === false && body.sensor) return false
    if (excludeBodyIds?.includes(body.id)) return false
    if (options.bodyFilter && !options.bodyFilter(body)) return false
    return true
  }

  return filter
}

function createShape(shape: QueryShape): Shape {
  switch (shape.type) {
    case 'box':
      return box.create({ halfExtents: shape.halfExtents })
    case 'sphere':
      return sphere.create({ radius: shape.radius })
    case 'capsule':
      return capsule.create({ radius: shape.radius, halfHeightOfCylinder: shape.halfHeight })
  }
}

function readNodeId(body: RigidBody | null): string | null {
  if (!body) return null
  const userData = body.userData as { nodeId?: unknown } | null | undefined
  return typeof userData?.nodeId === 'string' ? userData.nodeId : null
}

function readNormal(axis: Vec3): Vec3 {
  const length = Math.hypot(axis[0], axis[1], axis[2])
  if (length < 1e-6) return [0, 1, 0]
  return [axis[0] / length, axis[1] / length, axis[2] / length]
}

export function createPhysicsQueries(api: CrashcatApi): PhysicsQueries {
  const { world, queryFilter } = api

  const getBodyById = (bodyId: number): RigidBody | null => {
    // bodyId = index（低 32 位）+ sequence（高位）
    const index = bodyId >>> 0
    const body = world.bodies.pool[index]
    if (!body || body._pooled || body.id !== bodyId) return null
    return body
  }

  const toRaycastHit = (hit: CastRayHit, origin: Vec3, direction: Vec3, maxDistance: number): RaycastHit => {
    const distance = hit.fraction * maxDistance
    return {
      nodeId: readNodeId(getBodyById(hit.bodyIdB)),
      bodyId: hit.bodyIdB,
      point: [
        origin[0] + direction[0] * distance,
        origin[1] + direction[1] * distance,
        origin[2] + direction[2] * distance,
      ],
      distance,
      fraction: hit.fraction,
      subShapeId: hit.subShapeId,
      materialId: hit.materialId,
    }
  }

  const toShapeCastHit = (
    hit: CastShapeHit,
    displacementLength: number,
  ): ShapeCastHit => ({
    nodeId: readNodeId(getBodyById(hit.bodyIdB)),
    bodyId: hit.bodyIdB,
    point: [...hit.pointB],
    normal: [...hit.normal],
    fraction: hit.fraction,
    distance: hit.fraction * displacementLength,
    penetrationDepth: hit.penetrationDepth,
  })

  const toOverlapHit = (hit: CollideShapeHit): OverlapHit => ({
    nodeId: readNodeId(getBodyById(hit.bodyIdB)),
    bodyId: hit.bodyIdB,
    point: [...hit.pointB],
    normal: readNormal(hit.penetrationAxis),
    penetration: hit.penetration,
  })

  const queries: PhysicsQueries = {
    world,
    staticObjectLayer: api.staticObjectLayer,
    movingObjectLayer: api.movingObjectLayer,
    getBody: (nodeId) => api.getBody(nodeId),
    getBodyById,

    raycast(origin, direction, options = {}) {
      const [hit] = queries.raycastAll(origin, direction, {
        ...options,
        maxDistance: options.maxDistance,
      })
      return hit ?? null
    },

    raycastAll(origin, direction, options = {}) {
      const normalized = normalizeDirection(direction)
      if (!normalized) return []
      const maxDistance = options.maxDistance ?? 100

      const collector = createAllCastRayCollector()
      collector.earlyOutFraction = 1

      const settings = createDefaultCastRaySettings()
      if (options.collideWithBackfaces !== undefined) {
        settings.collideWithBackfaces = options.collideWithBackfaces
      }

      castRay(
        world,
        collector,
        settings,
        origin,
        normalized.direction,
        maxDistance,
        createQueryFilter(queryFilter, options),
      )

      return collector.hits
        .filter((hit) => hit.status === CastRayStatus.COLLIDING)
        .map((hit) => toRaycastHit(hit, origin, normalized.direction, maxDistance))
        .sort((a, b) => a.distance - b.distance)
    },

    shapeCast(shape, position, displacement, options = {}) {
      const [hit] = queries.shapeCastAll(shape, position, displacement, options)
      return hit ?? null
    },

    shapeCastAll(shape, position, displacement, options = {}) {
      const displacementLength = Math.hypot(displacement[0], displacement[1], displacement[2])
      if (displacementLength < 1e-6) return []
      const maxDistance = options.maxDistance ?? displacementLength
      const scale = maxDistance / displacementLength
      const castDisplacement: Vec3 = [
        displacement[0] * scale,
        displacement[1] * scale,
        displacement[2] * scale,
      ]

      const collector = createAllCastShapeCollector()
      collector.earlyOutFraction = 1

      castShape(
        world,
        collector,
        createDefaultCastShapeSettings(),
        createShape(shape),
        position,
        IDENTITY_QUATERNION,
        UNIT_SCALE,
        castDisplacement,
        createQueryFilter(queryFilter, options),
      )

      return collector.hits
        .filter((hit) => hit.status === CastShapeStatus.COLLIDING)
        .map((hit) => toShapeCastHit(hit, maxDistance))
        .sort((a, b) => a.distance - b.distance)
    },

    overlapShape(shape, position, options = {}) {
      const collector = createAllCollideShapeCollector()

      collideShape(
        world,
        collector,
        createDefaultCollideShapeSettings(),
        createShape(shape),
        position,
        options.quaternion ?? IDENTITY_QUATERNION,
        UNIT_SCALE,
        createQueryFilter(queryFilter, options),
      )

      // 同一物理体可能返回多个子形状命中，按 bodyId 去重并保留最深穿透
      const byBody = new Map<number, OverlapHit>()
      for (const hit of collector.hits) {
        const mapped = toOverlapHit(hit)
        const existing = byBody.get(mapped.bodyId)
        if (!existing || mapped.penetration > existing.penetration) {
          byBody.set(mapped.bodyId, mapped)
        }
      }
      return [...byBody.values()].sort((a, b) => b.penetration - a.penetration)
    },

    overlapSphere(center, radius, options = {}) {
      return queries.overlapShape({ type: 'sphere', radius }, center, options)
    },

    groundCheck(position, options = {}) {
      const maxDistance = options.maxDistance ?? 0.6
      const radius = Math.max(options.radius ?? 0.05, 1e-3)
      const maxSlopeAngle = options.maxSlopeAngle ?? 50

      const hit = queries.shapeCast(
        { type: 'sphere', radius },
        position,
        [0, -maxDistance, 0],
        {
          ...options,
          maxDistance,
          includeSensors: false,
        },
      )
      if (!hit) return null

      const slopeAngle = slopeAngleFromNormal(hit.normal)
      return {
        nodeId: hit.nodeId,
        bodyId: hit.bodyId,
        point: hit.point,
        normal: hit.normal,
        // 球形扫描的 distance 为球心行程，加上半径才是起点到地面的距离
        distance: hit.distance + radius,
        slopeAngle,
        walkable: slopeAngle <= maxSlopeAngle,
      }
    },
  }

  return queries
}
