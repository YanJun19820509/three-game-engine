/**
 * 能力清单来源：给 `npm run rules:build` 用。
 *
 * 这里只做「注册」不做「运行」：与 src/game/game.ts 的组件注册保持一致，
 * 但不创建 engine、不挂载画布。新增组件时两处都要加。
 */
import 'react-three-game/viewer'
import { getComponents, registerComponent } from 'react-three-game/core'
import { CrashcatPhysicsComponent } from 'react-three-game/plugins/crashcat'

import '../engine/animation/AnimationStateMachine'
import '../engine/animation/BoneAttachment'
import '../engine/animation/BoneLookAt'
import '../engine/animation/FootIK'
import '../engine/animation/TwoBoneIK'
import '../engine/character/CharacterController'
import '../engine/character/RagdollController'
import '../engine/fx/ParticleEmitter'
import '../engine/interaction/Interactable'
import '../engine/physics/MovingPlatform'
import '../engine/physics/PhysicsMaterial'
import '../engine/physics/TriggerVolume'
import '../game/components/BoneDemo'
import '../game/components/SpinComponent'

import { collectCapabilities, type Capability, type PropertyOverrides } from './capabilities'

registerComponent(CrashcatPhysicsComponent)

/** 第三方组件没声明类型的属性，在这里补上取值范围，避免校验时放过越界值。 */
const PROPERTY_OVERRIDES: PropertyOverrides = {
  'CrashcatPhysics.friction': { type: 'number', min: 0, max: 1, description: '摩擦系数' },
  'CrashcatPhysics.restitution': { type: 'number', min: 0, max: 1, description: '弹性系数' },
  'CrashcatPhysics.capsuleRadius': { type: 'number', min: 0.01, description: '胶囊半径（米）' },
  'CrashcatPhysics.capsuleHalfHeight': { type: 'number', min: 0, description: '胶囊圆柱段半高（米）' },
  'CrashcatPhysics.cylinderRadius': { type: 'number', min: 0.01, description: '圆柱半径（米）' },
  'CrashcatPhysics.cylinderHalfHeight': { type: 'number', min: 0, description: '圆柱半高（米）' },
}

/** 读取当前注册表，输出按组件名排序的能力清单（纯数据，可直接 JSON 序列化）。 */
export function collectRegisteredCapabilities(): Capability[] {
  return collectCapabilities(getComponents(), PROPERTY_OVERRIDES)
}
