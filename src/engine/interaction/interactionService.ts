import { Mesh, Raycaster, Vector3, type BufferGeometry, type Camera, type Object3D } from 'three'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'
import type { Engine } from '../Engine'

export type Vec3 = [number, number, number]

/** 一个可交互目标；通常由 Interactable 组件在挂载时注册 */
export interface InteractionTarget {
  /** 稳定标识（一般为场景节点 runtimeId） */
  readonly id: string
  /** 参与射线拾取的对象（可以是 Group，内部网格递归检测） */
  readonly object: Object3D
  /** 准星对准时显示的提示文案 */
  readonly prompt: string
  /** 为 false 时不提示也不触发，默认 true */
  readonly enabled?: boolean
  /** 按下交互键时调用 */
  readonly onInteract?: () => void
}

/** 一次拾取结果 */
export interface InteractionHit {
  readonly target: InteractionTarget
  /** 命中点（世界坐标） */
  readonly point: Vec3
  /** 相机到命中点的距离 */
  readonly distance: number
}

export interface InteractionServiceOptions {
  /** 交互键动作名，默认 interact */
  action?: string
  /** 交互最大距离（米，从相机起算），默认 3；第三人称需按相机与角色的距离上调 */
  maxDistance?: number
  /** 非物理网格使用 BVH 加速拾取，默认 true */
  useBvh?: boolean
}

export type InteractionListener = (hit: InteractionHit | null) => void

export interface InteractionService {
  /** 当前准星指向的可交互目标（无则为 null） */
  readonly target: InteractionTarget | null
  /** 当前拾取结果（含命中点与距离） */
  readonly hit: InteractionHit | null
  /** 由 React 桥或系统提供相机 */
  setCamera(camera: Camera | null): void
  /** 重新拾取一次（引擎系统每帧调用，测试也可直接调用） */
  update(): void
  /** 注册可交互目标，返回注销函数 */
  registerTarget(target: InteractionTarget): () => void
  /** 目标提示变化时回调（仅离散变化，不逐帧） */
  subscribe(listener: InteractionListener): () => void
  /** 清空全部目标并恢复射线实现 */
  clear(): void
  /** 移除系统与订阅，并恢复被改写的 raycast */
  dispose(): void
}

const DEFAULT_ACTION = 'interact'
const DEFAULT_MAX_DISTANCE = 3

/**
 * 准星射线交互服务（G-24）：
 * - 射线从相机沿视线方向发出，只对注册的可交互目标求交
 * - 无碰撞体的渲染网格用 `three-mesh-bvh` 加速，注销时释放加速结构
 * - 暂停时清空提示；UI 输入上下文下交互键被屏蔽
 *
 * 已知限制：非交互物不参与遮挡判定，准星可穿过墙体指向后方的可交互物。
 */
export function createInteractionService(
  engine: Engine,
  options: InteractionServiceOptions = {},
): InteractionService {
  const action = options.action ?? DEFAULT_ACTION
  const maxDistance = Math.max(0.01, options.maxDistance ?? DEFAULT_MAX_DISTANCE)
  const useBvh = options.useBvh !== false

  const targets = new Map<string, InteractionTarget>()
  const listeners = new Set<InteractionListener>()
  /** 记录被本服务改写 raycast 的网格，注销时恢复 */
  const patchedMeshes = new Set<Mesh>()
  /** 共享几何体的引用计数，最后一个使用方注销时才移除加速结构 */
  const bvhUsers = new Map<BufferGeometry, number>()

  const raycaster = new Raycaster()
  const origin = new Vector3()
  const direction = new Vector3()

  let camera: Camera | null = null
  let currentHit: InteractionHit | null = null

  const emitTargetChanged = (hit: InteractionHit | null) => {
    for (const listener of listeners) listener(hit)
  }

  const setHit = (next: InteractionHit | null) => {
    const previous = currentHit
    currentHit = next
    if (previous?.target === next?.target && previous?.target.prompt === next?.target.prompt) {
      return
    }
    emitTargetChanged(next)
  }

  /** 从命中网格向上找到注册的可交互目标 */
  const findTarget = (object: Object3D): InteractionTarget | null => {
    let node: Object3D | null = object
    while (node) {
      for (const target of targets.values()) {
        if (target.object === node) return target
      }
      node = node.parent
    }
    return null
  }

  const enableBvh = (object: Object3D) => {
    object.traverse((child) => {
      const mesh = child as Mesh
      if (!(mesh as Mesh).isMesh) return
      const geometry = mesh.geometry as BufferGeometry
      if (!geometry.boundsTree) {
        geometry.boundsTree = new MeshBVH(geometry)
      }
      if (!patchedMeshes.has(mesh)) {
        mesh.raycast = acceleratedRaycast
        patchedMeshes.add(mesh)
        bvhUsers.set(geometry, (bvhUsers.get(geometry) ?? 0) + 1)
      }
    })
  }

  /** 注销目标时释放加速结构，避免长期持有已卸载场景的网格 */
  const releaseBvh = (object: Object3D) => {
    object.traverse((child) => {
      const mesh = child as Mesh
      if (!(mesh as Mesh).isMesh || !patchedMeshes.has(mesh)) return
      mesh.raycast = Mesh.prototype.raycast
      patchedMeshes.delete(mesh)

      const geometry = mesh.geometry as BufferGeometry
      const users = (bvhUsers.get(geometry) ?? 1) - 1
      if (users > 0) {
        bvhUsers.set(geometry, users)
        return
      }
      bvhUsers.delete(geometry)
      geometry.boundsTree = undefined
    })
  }

  const restoreAllBvh = (objects: Iterable<Object3D>) => {
    for (const object of objects) releaseBvh(object)
  }

  const probe = (): InteractionHit | null => {
    if (!camera) return null
    const objects: Object3D[] = []
    for (const target of targets.values()) {
      if (target.enabled === false) continue
      objects.push(target.object)
    }
    if (objects.length === 0) return null

    origin.setFromMatrixPosition(camera.matrixWorld)
    camera.getWorldDirection(direction)
    raycaster.set(origin, direction)
    raycaster.near = 0
    raycaster.far = maxDistance

    const [first] = raycaster.intersectObjects(objects, true)
    if (!first) return null

    const target = findTarget(first.object)
    if (!target) return null

    return {
      target,
      point: [first.point.x, first.point.y, first.point.z],
      distance: first.distance,
    }
  }

  const service: InteractionService = {
    get target() {
      return currentHit?.target ?? null
    },

    get hit() {
      return currentHit
    },

    setCamera(next) {
      camera = next
      // 相机被外部替换时矩阵可能尚未就绪
      camera?.updateMatrixWorld()
    },

    update() {
      if (engine.isPaused) {
        setHit(null)
        return
      }
      setHit(probe())
    },

    registerTarget(target) {
      targets.set(target.id, target)
      if (useBvh) enableBvh(target.object)
      return () => {
        if (targets.get(target.id) === target) targets.delete(target.id)
        releaseBvh(target.object)
        if (currentHit?.target === target) setHit(null)
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    clear() {
      const objects = [...targets.values()].map((target) => target.object)
      targets.clear()
      restoreAllBvh(objects)
      setHit(null)
    },

    dispose() {
      removeSystem()
      const objects = [...targets.values()].map((target) => target.object)
      targets.clear()
      restoreAllBvh(objects)
      // 兜底：恢复所有被改写但已不在目标表里的网格
      for (const mesh of patchedMeshes) mesh.raycast = Mesh.prototype.raycast
      patchedMeshes.clear()
      bvhUsers.clear()
      listeners.clear()
      currentHit = null
      camera = null
    },
  }

  // 暂停时仍运行：用于清除提示，保证菜单打开后准星提示立即消失
  const removeSystem = engine.addSystem({
    name: 'interaction',
    runWhilePaused: true,
    update(context) {
      const frameCamera = context.frame.camera
      if (frameCamera) camera = frameCamera

      service.update()
      if (engine.isPaused) return

      const hit = currentHit
      // UI 输入上下文下该动作被屏蔽，天然不会触发
      if (hit && hit.target.onInteract && engine.input.wasPressed(action)) {
        hit.target.onInteract()
      }
    },
  })

  return service
}
