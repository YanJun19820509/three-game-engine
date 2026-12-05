import type { DropEntry, WaveTable } from '../../engine'

/** 掉落物外观：拾取事件只带 id 与数量，表现层按 id 取色 */
export interface DropItemSpec {
  id: string
  name: string
  color: string
}

/** 敌人定义：属性、外观与掉落表 */
export interface EnemySpec {
  id: string
  name: string
  /** 对象池类型（`enemy:<id>`），刷怪表按此生成 */
  kind: string
  maxHealth: number
  attack: number
  defense: number
  /** 主体颜色 */
  color: string
  /** 圆柱半径（米） */
  radius: number
  /** 圆柱高度（米），也用于计算出生点与命中体 */
  height: number
  drops: readonly DropEntry[]
}

export const DROP_ITEMS: Record<string, DropItemSpec> = {
  coin: { id: 'coin', name: '金币', color: '#fbbf24' },
  gem: { id: 'gem', name: '宝石', color: '#38bdf8' },
}

/** 普通小怪：三下打死，必掉 1 金币 */
export const GRUNT: EnemySpec = {
  id: 'grunt',
  name: '小怪',
  kind: 'enemy:grunt',
  maxHealth: 30,
  attack: 6,
  defense: 2,
  color: '#ef4444',
  radius: 0.38,
  height: 1.4,
  drops: [{ id: 'coin', chance: 1, count: 1 }],
}

/** 精英怪：血厚、防高，额外有几率掉宝石 */
export const BRUTE: EnemySpec = {
  id: 'brute',
  name: '精英怪',
  kind: 'enemy:brute',
  maxHealth: 50,
  attack: 10,
  defense: 6,
  color: '#a855f7',
  radius: 0.62,
  height: 1.9,
  drops: [
    { id: 'coin', chance: 1, count: 2 },
    { id: 'gem', chance: 0.6, count: 1 },
  ],
}

export const ENEMY_SPECS: readonly EnemySpec[] = [GRUNT, BRUTE]

export const ENEMY_BY_KIND: Record<string, EnemySpec> = Object.fromEntries(
  ENEMY_SPECS.map((spec) => [spec.kind, spec]),
)

/** 两波演示关卡：第二波加入精英怪 */
export const WAVE_TABLE: WaveTable = {
  waves: [
    { entries: [{ kind: GRUNT.kind, count: 2, interval: 1 }], nextWaveDelay: 3 },
    {
      entries: [
        { kind: GRUNT.kind, count: 2, interval: 0.8 },
        { kind: BRUTE.kind, count: 1, interval: 0 },
      ],
      nextWaveDelay: 3,
    },
  ],
}

/**
 * 出生点：围绕原点的空地，两个演示场景都可用。
 * 刻意避开 x=6 的移动平台轨迹与主场景门口，避免敌人与平台/门穿插。
 * 不使用玩家位置，避免刷怪逻辑依赖角色句柄。
 */
export const SPAWN_POINTS: readonly [number, number][] = [
  [9, 5],
  [-9, 5],
  [9, -6],
  [-9, -6],
  [0, -9],
  [0, 9],
]
