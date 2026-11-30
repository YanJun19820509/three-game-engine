import { Bone, SkinnedMesh, type Object3D } from 'three'

function findInSkeletons(root: Object3D, name: string): Object3D | null {
  let match: Object3D | null = null
  root.traverse((object) => {
    if (match) return
    const skeleton = (object as SkinnedMesh).skeleton
    if (!skeleton) return
    for (const bone of skeleton.bones) {
      if (bone.name.toLowerCase() === name) {
        match = bone
        return
      }
    }
  })
  return match
}

function findBones(root: Object3D, name: string): Object3D | null {
  let match: Object3D | null = null
  root.traverse((object) => {
    if (match) return
    if ((object as Bone).isBone && object.name.toLowerCase() === name) match = object
  })
  return match
}

function findByName(root: Object3D, name: string): Object3D | null {
  let match: Object3D | null = null
  root.traverse((object) => {
    if (match) return
    if (object.name.toLowerCase() === name) match = object
  })
  return match
}

/** 优先匹配 SkinnedMesh 骨架内的骨骼，其次任意 Bone，最后同名节点 */
export function findBone(root: Object3D, boneName: string): Object3D | null {
  const name = boneName.trim().toLowerCase()
  if (!name) return null
  return findInSkeletons(root, name) ?? findBones(root, name) ?? findByName(root, name)
}

export function isDescendant(object: Object3D, root: Object3D): boolean {
  let current: Object3D | null = object
  while (current) {
    if (current === root) return true
    current = current.parent
  }
  return false
}

/**
 * 骨骼跟踪器：按名称解析骨骼，模型异步加载时按固定间隔重试，
 * 目标节点或骨骼失效时自动重新解析。
 */
export class BoneTracker {
  private readonly names: string[]
  private readonly bones: Array<Object3D | null>
  private root: Object3D | null = null
  private nextSearchAt = 0

  constructor(names: readonly string[]) {
    this.names = names.map((name) => name.trim().toLowerCase())
    this.bones = this.names.map(() => null)
  }

  get(index: number): Object3D | null {
    return this.bones[index] ?? null
  }

  get ready(): boolean {
    return this.names.length > 0 && this.names.every(Boolean) && this.bones.every(Boolean)
  }

  /** 全部骨骼就绪时返回数组，否则按节流重试并返回 null */
  resolve(root: Object3D | null, now: number, interval = 0.2): Object3D[] | null {
    if (!root || this.names.length === 0 || this.names.some((name) => !name)) return null

    const stale =
      this.root !== root || this.bones.some((bone) => bone !== null && !isDescendant(bone, root))
    if (stale) {
      this.root = root
      this.bones.fill(null)
      this.nextSearchAt = 0
    }

    if (this.ready) return this.bones as Object3D[]

    if (now < this.nextSearchAt) return null
    this.nextSearchAt = now + interval

    for (let index = 0; index < this.names.length; index += 1) {
      if (!this.bones[index]) this.bones[index] = findBone(root, this.names[index])
    }

    return this.ready ? (this.bones as Object3D[]) : null
  }
}
