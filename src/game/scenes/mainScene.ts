import type { GameObject, Prefab } from 'react-three-game/core'

type PhysicsType = 'fixed' | 'dynamic' | 'kinematicPosition' | 'kinematicVelocity'

export function block(
  id: string,
  position: [number, number, number],
  size: [number, number, number],
  materialId: string,
  options: {
    castShadow?: boolean
    physics?: PhysicsType
    rotation?: [number, number, number]
    physicsMaterial?: string
  } = {},
): GameObject {
  const { castShadow = true, physics, rotation, physicsMaterial } = options
  return {
    id,
    components: {
      transform: {
        type: 'Transform',
        properties: { position, ...(rotation ? { rotation } : {}) },
      },
      mesh: { type: 'Mesh', properties: { castShadow, receiveShadow: true } },
      geometry: { type: 'Geometry', properties: { geometryType: 'box', args: size } },
      material: { type: 'Material', properties: { materialId } },
      ...(physics
        ? {
            physics: {
              type: 'CrashcatPhysics',
              properties: { type: physics, colliders: 'cuboid', friction: 0.6, restitution: 0.15 },
            },
          }
        : {}),
      ...(physicsMaterial
        ? {
            physicsMaterial: {
              type: 'PhysicsMaterial',
              properties: { materialId: physicsMaterial },
            },
          }
        : {}),
    },
  }
}

/**
 * 示例场景：纯数据描述的预制体，与 react-three-game 编辑器互通。
 * 组件演示：Spin（自定义组件）、CrashcatPhysics（官方物理插件）。
 */
export const mainScene: Prefab = {
  id: 'main',
  name: 'Main Scene',
  materials: {
    ground: { color: '#111827', roughness: 0.95 },
    hero: { color: '#f97316', roughness: 0.35, metalness: 0.1 },
    accent: { color: '#38bdf8', roughness: 0.4 },
    stone: { color: '#94a3b8', roughness: 0.8 },
    player: { color: '#22c55e', roughness: 0.45 },
  },
  root: {
    id: 'world',
    name: 'World',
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
      {
        id: 'hero',
        name: 'Hero (Spin)',
        components: {
          transform: { type: 'Transform', properties: { position: [0, 1, 0] } },
          mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
          geometry: { type: 'Geometry', properties: { geometryType: 'box', args: [2, 2, 2] } },
          material: { type: 'Material', properties: { materialId: 'hero' } },
          spin: { type: 'Spin', properties: { speed: 0.8, axis: 'y' } },
        },
      },
      {
        id: 'hero-embers',
        name: 'Hero Embers (Particle)',
        components: {
          transform: { type: 'Transform', properties: { position: [0, 2.2, 0] } },
          emitter: {
            type: 'ParticleEmitter',
            properties: { preset: 'fire', rate: 26, radius: 0.45, maxParticles: 192 },
          },
        },
      },
      {
        id: 'ambient-dust',
        name: 'Ambient Dust (Particle)',
        components: {
          transform: { type: 'Transform', properties: { position: [0, 3, 0] } },
          emitter: {
            type: 'ParticleEmitter',
            properties: {
              preset: 'dust',
              rate: 10,
              radius: 11,
              opacity: 0.5,
              maxParticles: 256,
            },
          },
        },
      },
      block('crate-a', [-4, 4, 2], [1.5, 1.5, 1.5], 'accent', {
        physics: 'dynamic',
        physicsMaterial: 'bouncy',
      }),
      {
        id: 'bone-demo',
        name: 'Bone Demo (Attachment / LookAt / IK)',
        components: {
          transform: { type: 'Transform', properties: { position: [4.3, 0.05, 5.2] } },
          demo: {
            type: 'BoneDemo',
            properties: { color: '#f472b6', sway: 0.15, speed: 0.8, modelScale: 0.9 },
          },
          lookAt: {
            type: 'BoneLookAt',
            properties: {
              targetNodeId: 'player',
              bones: ['head'],
              weights: [1],
              maxAngle: 70,
              forwardAxis: 'z',
            },
          },
          armIK: {
            type: 'TwoBoneIK',
            properties: {
              targetNodeId: 'ik-target',
              upperBone: 'shoulderR',
              lowerBone: 'elbowR',
              endBone: 'handR',
              pole: [-1, 0, 0],
            },
          },
          footIK: {
            type: 'FootIK',
            properties: {
              leftHipBone: 'hipL',
              leftKneeBone: 'kneeL',
              leftFootBone: 'footL',
              rightHipBone: 'hipR',
              rightKneeBone: 'kneeR',
              rightFootBone: 'footR',
              pole: [0, 0, 1],
              footOffset: 0.03,
              maxAdjust: 0.5,
            },
          },
        },
        children: [
          {
            id: 'hand-orb',
            name: 'Hand Orb (BoneAttachment)',
            components: {
              transform: { type: 'Transform', properties: { position: [0, 0, 0] } },
              mesh: { type: 'Mesh', properties: { castShadow: true } },
              geometry: {
                type: 'Geometry',
                properties: { geometryType: 'sphere', args: [0.14, 24, 16] },
              },
              material: { type: 'Material', properties: { materialId: 'accent' } },
              attach: {
                type: 'BoneAttachment',
                properties: {
                  boneName: 'handR',
                  targetNodeId: 'bone-demo',
                  offset: [0, -0.04, 0],
                  scale: 1,
                },
              },
            },
          },
        ],
      },
      {
        id: 'ik-target',
        name: 'IK Target',
        components: {
          transform: { type: 'Transform', properties: { position: [3.85, 1.3, 5.9] } },
          mesh: { type: 'Mesh', properties: {} },
          geometry: {
            type: 'Geometry',
            properties: { geometryType: 'sphere', args: [0.08, 16, 12] },
          },
          material: { type: 'Material', properties: { materialId: 'hero' } },
        },
      },
      block('ik-step', [4.156, 0.125, 5.2], [0.4, 0.25, 0.6], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      block('crate-b', [4, 6, -2], [2, 2, 2], 'stone', { physics: 'dynamic' }),
      block('crate-c', [3.5, 3, 3], [1, 1, 1], 'hero', { physics: 'dynamic' }),
      block('pillar', [-3, 1.5, -3.5], [1, 3, 1], 'stone', { physics: 'fixed' }),
      // G-01 角色测试地形：斜坡、台阶
      block('ramp', [-5, 0.75, -4], [3, 0.4, 8], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
        rotation: [-0.35, 0, 0],
      }),
      block('step-1', [-3.5, 0.175, 2], [2, 0.35, 1.2], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      block('step-2', [-3.5, 0.35, 3.2], [2, 0.7, 1.2], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      block('step-3', [-3.5, 0.525, 4.4], [2, 1.05, 1.2], 'stone', {
        physics: 'fixed',
        physicsMaterial: 'ground',
      }),
      {
        id: 'checkpoint-trigger',
        name: 'Checkpoint Trigger',
        components: {
          transform: { type: 'Transform', properties: { position: [2, 1.5, 2] } },
          trigger: {
            type: 'TriggerVolume',
            properties: {
              shape: 'box',
              size: [3, 3, 3],
              once: false,
              cooldown: 0.5,
              enterEventName: 'checkpoint:enter',
            },
          },
        },
      },
      {
        id: 'checkpoint-sparks',
        name: 'Checkpoint Sparks (Particle)',
        components: {
          transform: { type: 'Transform', properties: { position: [2, 1.2, 2] } },
          emitter: {
            type: 'ParticleEmitter',
            properties: {
              preset: 'spark',
              rate: 0,
              burstCount: 24,
              triggerEvent: 'checkpoint:enter',
              maxParticles: 128,
            },
          },
        },
      },
      {
        id: 'moving-platform',
        name: 'Moving Platform',
        components: {
          transform: { type: 'Transform', properties: { position: [6, 0.15, 3] } },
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
          trail: {
            type: 'ParticleEmitter',
            properties: {
              preset: 'trail',
              rate: 20,
              offset: [0, 0.2, 0],
              opacity: 0.8,
              maxParticles: 96,
            },
          },
        },
      },
      {
        id: 'ragdoll-dummy',
        name: 'Ragdoll Dummy',
        components: {
          transform: { type: 'Transform', properties: { position: [4, 1, 0] } },
          mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
          geometry: {
            type: 'Geometry',
            properties: { geometryType: 'box', args: [0.7, 1.8, 0.5] },
          },
          material: { type: 'Material', properties: { materialId: 'accent' } },
          ragdoll: {
            type: 'RagdollController',
            properties: {
              scale: 1,
              color: '#a855f7',
              positionOffset: [0, -1, 0],
              deathEventName: 'checkpoint:enter',
              hitImpulse: 3,
              autoRestore: true,
              restoreDelay: 5,
            },
          },
        },
      },
      // G-24 准星交互示例：拾取物与门均在玩家出生点 3 米内，且不阻挡通道
      {
        id: 'pickup-orb',
        name: 'Pickup Orb (Interactable)',
        components: {
          transform: { type: 'Transform', properties: { position: [3.4, 1, 4.8] } },
          mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
          geometry: {
            type: 'Geometry',
            properties: { geometryType: 'sphere', args: [0.3, 24, 16] },
          },
          material: { type: 'Material', properties: { materialId: 'hero' } },
          interaction: {
            type: 'Interactable',
            properties: { prompt: '拾取', hideOnInteract: true, eventName: 'pickup' },
          },
        },
      },
      {
        id: 'demo-door',
        name: 'Demo Door Hinge (Interactable)',
        components: {
          // 铰链放在门边缘，旋转父节点即可绕轴开门
          transform: { type: 'Transform', properties: { position: [0, 1.1, 5] } },
          interaction: {
            type: 'Interactable',
            properties: { prompt: '开门', openRotation: [0, 90, 0], openDuration: 0.6 },
          },
        },
        children: [
          {
            id: 'demo-door-panel',
            name: 'Demo Door Panel',
            components: {
              transform: { type: 'Transform', properties: { position: [0.7, 0, 0] } },
              mesh: { type: 'Mesh', properties: { castShadow: true, receiveShadow: true } },
              geometry: {
                type: 'Geometry',
                properties: { geometryType: 'box', args: [1.4, 2.2, 0.18] },
              },
              material: { type: 'Material', properties: { materialId: 'stone' } },
            },
          },
        ],
      },
      {
        id: 'player',
        name: 'Player',
        components: {
          transform: { type: 'Transform', properties: { position: [2, 1.2, 6] } },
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
