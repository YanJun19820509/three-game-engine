import type { GameObject, Prefab } from 'react-three-game/core'
import { block } from './mainScene'

/** 台阶：从出生点方向（+z）逐级抬升 0.25 米，低于角色 stepHeight，用于验证连续上台阶不卡住 */
function step(id: string, index: number): GameObject {
  const height = 0.25 * index
  return block(id, [-3, height / 2, 4 - (index - 1) * 1.2], [2, height, 1.2], 'stone', {
    physics: 'fixed',
    physicsMaterial: 'ground',
  })
}

/**
 * 角色验收场景（#3）：斜坡、台阶、箱子与移动平台，
 * 用于端到端验证第三人称角色控制器、相机遮挡与移动平台承载。
 */
export const characterScene: Prefab = {
  id: 'character',
  name: 'Character Acceptance Scene',
  materials: {
    ground: { color: '#111827', roughness: 0.95 },
    stone: { color: '#94a3b8', roughness: 0.8 },
    accent: { color: '#38bdf8', roughness: 0.4 },
    player: { color: '#22c55e', roughness: 0.45 },
  },
  root: {
    id: 'world',
    name: 'Character Acceptance World',
    children: [
      {
        id: 'environment',
        name: 'Environment',
        components: {
          sun: {
            type: 'DirectionalLight',
            properties: {
              color: '#fff7ed',
              intensity: 2.4,
              castShadow: true,
              shadowMapSize: 2048,
              shadowDistance: 50,
            },
          },
          transform: {
            type: 'Transform',
            properties: { position: [8, 12, 6], rotation: [-0.7, 0.5, 0] },
          },
        },
      },
      {
        id: 'ambient',
        name: 'Ambient',
        components: {
          light: {
            type: 'AmbientLight',
            properties: { color: '#dbeafe', intensity: 0.7 },
          },
        },
      },
      {
        id: 'ground',
        name: 'Ground',
        components: {
          transform: { type: 'Transform', properties: { position: [0, -0.5, 0] } },
          mesh: { type: 'Mesh', properties: { receiveShadow: true } },
          geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [40, 1, 40] } },
          material: { type: 'Material', properties: { materialId: 'ground' } },
          physics: {
            type: 'CrashcatPhysics',
            properties: { type: 'fixed', colliders: 'cuboid', friction: 0.8 },
          },
          physicsMaterial: {
            type: 'PhysicsMaterial',
            properties: { materialId: 'ground' },
          },
        },
      },
      // 斜坡：约 20°，从出生点一侧起坡，用于验证上下坡不弹跳、不滑落
      block('ramp', [-5, 0.6, 0], [4, 0.4, 8], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
        rotation: [0.35, 0, 0],
      }),
      // 坡顶平台：与斜坡高端衔接，便于反复上下坡
      block('ramp-top', [-5, 1.96, -5.1], [4, 0.4, 3], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      // 连续台阶：从出生点方向逐级抬升 0.25 米
      step('step-1', 1),
      step('step-2', 2),
      step('step-3', 3),
      // 可推动箱子：验证角色与动态体接触
      block('crate-a', [1.5, 0.5, 1.5], [1, 1, 1], 'accent', {
        physics: 'dynamic',
        physicsMaterial: 'ground',
      }),
      // 固定箱体：验证跳上箱顶并稳定落地
      block('crate-b', [2.5, 0.4, 4], [1.2, 0.8, 1.2], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      // 移动平台：站上去随平台同步移动，离开后正常掉落
      {
        id: 'moving-platform',
        name: 'Moving Platform',
        components: {
          transform: { type: 'Transform', properties: { position: [6, 0.15, 2] } },
          mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
          geometry: {
            type: 'Geometry',
            properties: { geometryType: 'box', args: [3, 0.3, 3] },
          },
          material: { type: 'Material', properties: { materialId: 'accent' } },
          physics: {
            type: 'CrashcatPhysics',
            properties: { type: 'kinematicPosition', colliders: 'cuboid', friction: 0.9 },
          },
          platform: {
            type: 'MovingPlatform',
            properties: { offset: [0, 0, -6], speed: 1.2, pauseDuration: 0.6, phase: 0 },
          },
        },
      },
      // 相机遮挡墙：出生点后方留出跟随距离，验证第三人称相机靠近墙体时收缩
      block('camera-wall', [0, 2, 16], [24, 4, 0.5], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      {
        id: 'player',
        name: 'Player',
        components: {
          transform: { type: 'Transform', properties: { position: [0, 1.2, 9] } },
          mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
          geometry: {
            type: 'Geometry',
            properties: { geometryType: 'cylinder', args: [0.35, 0.35, 1.9, 24] },
          },
          material: { type: 'Material', properties: { materialId: 'player' } },
          character: {
            type: 'CharacterController',
            properties: { moveSpeed: 5, jumpSpeed: 6.5, cameraRelative: true },
          },
        },
      },
    ],
  },
}
