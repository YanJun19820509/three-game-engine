import { MaterialCombineMode } from 'crashcat'

export type PhysicsCombineMode = 'average' | 'multiply' | 'min' | 'max' | 'geometricMean'

export interface PhysicsMaterialDefinition {
  /** 摩擦系数 */
  friction: number
  /** 弹性系数 */
  restitution: number
  /** 摩擦组合模式，默认 average */
  frictionCombineMode?: PhysicsCombineMode
  /** 弹性组合模式，默认 average */
  restitutionCombineMode?: PhysicsCombineMode
}

const COMBINE_MODES: Record<PhysicsCombineMode, MaterialCombineMode> = {
  average: MaterialCombineMode.AVERAGE,
  multiply: MaterialCombineMode.MULTIPLY,
  min: MaterialCombineMode.MIN,
  max: MaterialCombineMode.MAX,
  geometricMean: MaterialCombineMode.GEOMETRIC_MEAN,
}

const materials = new Map<string, PhysicsMaterialDefinition>()

/** 注册物理材质；同名覆盖。返回取消注册函数。 */
export function registerPhysicsMaterial(
  id: string,
  definition: PhysicsMaterialDefinition,
): () => void {
  const entry = { ...definition }
  materials.set(id, entry)
  return () => {
    if (materials.get(id) === entry) materials.delete(id)
  }
}

export function getPhysicsMaterial(id: string): PhysicsMaterialDefinition | null {
  return materials.get(id) ?? null
}

export function listPhysicsMaterials(): readonly string[] {
  return [...materials.keys()]
}

export function toCombineMode(mode: PhysicsCombineMode | undefined): MaterialCombineMode {
  return mode ? COMBINE_MODES[mode] : MaterialCombineMode.AVERAGE
}
