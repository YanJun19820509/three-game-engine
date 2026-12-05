import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createEngine } from '../../engine/Engine'
import { createAttributes } from '../../engine/combat/attributes'
import { createCombatService } from '../../engine/combat/combat'
import type { InteractionTarget } from '../../engine/interaction/interactionService'
import type { WaveTable } from '../../engine/spawn/waveSpawner'
import { createCombatDirector, type PickupEvent } from './combatDirector'

const ONE_GRUNT: WaveTable = {
  waves: [{ entries: [{ kind: 'enemy:grunt', count: 1, interval: 0 }] }],
}

function createFakeInteraction() {
  const targets = new Map<string, InteractionTarget>()
  return {
    targets,
    service: {
      registerTarget(target: InteractionTarget) {
        targets.set(target.id, target)
        return () => {
          targets.delete(target.id)
        }
      },
    },
  }
}

function setup(table: WaveTable = ONE_GRUNT) {
  const engine = createEngine()
  const combat = createCombatService()
  combat.register('player', createAttributes({ maxHealth: 100, attack: 12, defense: 4 }))
  const fx = { hit: vi.fn() }
  const interaction = createFakeInteraction()
  const director = createCombatDirector(engine, {
    combat,
    fx,
    interaction: interaction.service,
    // 固定随机源：掉落几率与散落方向可预测
    rng: () => 0.5,
    table,
  })
  return { engine, combat, director, fx, interaction, scene: new Scene() }
}

describe('战斗导演：敌人接入、受击反馈、掉落与拾取', () => {
  it('生成敌人并按实例注册属性，击杀后回收并掉落', () => {
    const { combat, director, interaction, scene } = setup()
    director.start()
    expect(director.enemyCount).toBe(1)

    const [enemyId] = director.enemyIds
    expect(combat.get(enemyId)).not.toBeNull()

    director.update(0.016, scene)
    expect(scene.children).toHaveLength(1)

    const hit = combat.damage(enemyId, 999, { position: [1, 1, 1] })

    expect(hit?.killed).toBe(true)
    expect(director.enemyCount).toBe(0)
    // 旧 targetId 必须注销，否则对象池复用后会打中已死亡的实例
    expect(combat.get(enemyId)).toBeNull()
    expect(director.pickupCount).toBe(1)
    expect(interaction.targets.size).toBe(1)

    // 敌人已从场景移除，掉落物立刻挂载（保证拾取射线读到正确矩阵）
    expect(scene.children).toHaveLength(1)
    director.update(0.016, scene)
    expect(scene.children).toHaveLength(1)
  })

  it('拾取掉落物后回收、广播事件并注销交互目标', () => {
    const { combat, director, interaction } = setup()
    director.start()
    combat.damage(director.enemyIds[0], 999, { position: [0, 1, 0] })

    const picked: PickupEvent[] = []
    director.subscribePickup((event) => picked.push(event))
    const [target] = [...interaction.targets.values()]
    expect(target.prompt).toBe('拾取')

    target.onInteract?.()
    target.onInteract?.()

    expect(picked).toEqual([{ id: 'coin', count: 1 }])
    expect(director.pickupCount).toBe(0)
    expect(interaction.targets.size).toBe(0)
  })

  it('对象池槽位复用后属性回到满血，旧 targetId 不可再命中', () => {
    const { engine, combat, director } = setup()
    director.start()
    const firstId = director.enemyIds[0]
    combat.damage(firstId, 999, { position: [0, 1, 0] })

    director.spawner.update(0)
    const totalBefore = engine.pool.totalCount
    director.start()

    expect(director.enemyCount).toBe(1)
    const secondId = director.enemyIds[0]
    expect(secondId).not.toBe(firstId)
    expect(engine.pool.totalCount).toBe(totalBefore)

    const attributes = combat.get(secondId)
    expect(attributes?.health).toBe(attributes?.maxHealth)
    expect(combat.get(firstId)).toBeNull()
  })

  it('准星射线命中敌人并按攻击力结算', () => {
    const { director, scene } = setup()
    director.start()
    director.update(0.016, scene)

    const camera = new PerspectiveCamera()
    // 第一个出生点在 (9, 5)，敌人中心高度 0.75
    camera.position.set(9, 0.75, 13)
    camera.lookAt(9, 0.75, 5)

    const hit = director.attack(camera)

    expect(hit?.targetId).toBe(director.enemyIds[0])
    // 12 攻击 - 2 防御
    expect(hit?.amount).toBe(10)
    expect(hit?.position).toHaveLength(3)
  })

  it('同一目标连续命中只触发一次受击特效', () => {
    const { combat, director, fx } = setup()
    director.start()
    const [enemyId] = director.enemyIds

    combat.damage(enemyId, 5, { position: [0, 1, 0] })
    combat.damage(enemyId, 5, { position: [0, 1, 0] })

    expect(fx.hit).toHaveBeenCalledTimes(1)
  })

  it('结束关卡回收全部敌人，切场景清理掉落物与交互目标', () => {
    const { engine, combat, director, interaction } = setup()
    director.start()
    const [enemyId] = director.enemyIds
    combat.damage(enemyId, 999, { position: [0, 1, 0] })
    expect(director.pickupCount).toBe(1)

    director.stop()
    expect(director.enemyCount).toBe(0)

    // 重新开一关后切场景：敌人、掉落物与交互目标都不残留
    director.start()
    const [nextEnemyId] = director.enemyIds
    expect(nextEnemyId).toBeDefined()

    engine.store.setState({ sceneId: 'next' })
    expect(director.enemyCount).toBe(0)
    expect(combat.get(nextEnemyId)).toBeNull()
    expect(director.pickupCount).toBe(0)
    expect(interaction.targets.size).toBe(0)
  })

  it('掉落物按脚下地形落地，不会穿透平台', () => {
    const { combat, director, scene } = setup()
    // 平台顶面在 y = -2，掉落物应停在其上而不是保底地面
    const platform = new Mesh(new BoxGeometry(6, 1, 6), new MeshStandardMaterial())
    platform.position.set(0, -2.5, 0)
    scene.add(platform)

    director.start()
    // 敌人出生点在 (9, 5)，把平台移到其脚下
    director.update(0.016, scene)
    const [enemyGroup] = scene.children.filter(
      (child) => child.userData.combatEntity && !child.userData.pickup,
    )
    const spawn = enemyGroup.position
    platform.position.set(spawn.x, -2.5, spawn.z)
    platform.updateMatrixWorld()

    combat.damage(director.enemyIds[0], 999, { position: [spawn.x, spawn.y, spawn.z] })
    director.update(1, scene)

    const pickup = scene.children.find((child) => child.userData.pickup)
    expect(pickup).toBeDefined()
    expect(pickup?.position.y).toBeCloseTo(-2 + 0.18, 5)
  })

  it('dispose 移除系统、订阅与共享资源', () => {
    const { engine, combat, director, fx } = setup()
    director.start()
    const [enemyId] = director.enemyIds

    director.dispose()

    expect(engine.systems.get('combat')).toBeUndefined()
    expect(engine.systems.get('wave-spawner')).toBeUndefined()
    expect(engine.pool.activeCount).toBe(0)
    // 订阅已取消：后续命中不再触发特效
    combat.damage(enemyId, 5, { position: [0, 1, 0] })
    expect(fx.hit).not.toHaveBeenCalled()
  })
})
