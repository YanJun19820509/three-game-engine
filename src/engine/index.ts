export { Engine, createEngine, DEFAULT_LOOK_SETTINGS } from './Engine'
export type {
  EngineMetrics,
  EngineOptions,
  EngineState,
  EngineTime,
  LookSettings,
} from './Engine'

export { createStore, useStoreSelector } from './core/store'
export type { Store } from './core/store'

export { createSystemRegistry } from './core/systems'
export type { System, SystemContext, SystemRegistry } from './core/systems'

export { createInputManager } from './input/inputManager'
export type {
  BindingSource,
  GamepadAxisBinding,
  GamepadButtonBinding,
  InputBindings,
  InputContexts,
  InputManager,
  InputManagerOptions,
  PointerState,
} from './input/inputManager'
export { TouchJoystick } from './input/TouchJoystick'
export type { TouchJoystickProps } from './input/TouchJoystick'

export { createAudioService } from './audio/audio'
export type { AudioService, AudioVolumes } from './audio/audio'

export { createMusicDirector, engineSceneSource } from './audio/musicDirector'
export type {
  MusicAudio,
  MusicDirector,
  MusicDirectorOptions,
  MusicSceneSource,
} from './audio/musicDirector'

export { createSfxPool } from './audio/sfxPool'
export type {
  SfxAudio,
  SfxDefinition,
  SfxPlayOptions,
  SfxPool,
  SfxPoolOptions,
} from './audio/sfxPool'

export { computeDamage, createAttributes } from './combat/attributes'
export type { Attributes, AttributesConfig, DamageResult } from './combat/attributes'

export { createCombatService } from './combat/combat'
export type { CombatHitEvent, CombatService, CombatStrikeOptions } from './combat/combat'

export { rollDrops } from './combat/drops'
export type { DropEntry, DropStack } from './combat/drops'

export { createHitFeedback } from './combat/hitFeedback'
export type { HitFeedback, HitFeedbackOptions } from './combat/hitFeedback'

export { createDamageFeed } from './combat/damageFeed'
export type { DamageFeed, DamageFeedOptions, ScreenDamage } from './combat/damageFeed'

export { DamageNumberBridge } from './combat/DamageNumberBridge'

export { createTweenManager, Easing, playTimeline } from './tween/tween'
export type {
  EaseFunction,
  TimelineStep,
  TweenHandle,
  TweenManager,
  TweenOptions,
} from './tween/tween'

export { createSceneRegistry } from './scene/scenes'
export type { SceneDefinition, SceneRegistry } from './scene/scenes'

export { createSceneLoadGate } from './scene/sceneLoadGate'
export type { SceneLoadGate, SceneLoadPhase, SceneLoadState } from './scene/sceneLoadGate'

export { PARTICLE_PRESETS, ParticleEffect } from './fx/particles'
export type {
  ParticleBlending,
  ParticleEffectOptions,
  ParticlePreset,
  ParticlePresetName,
  ParticleRenderer,
  ParticleRuntime,
  Vector3Tuple,
} from './fx/particles'
export { GpuParticleEffect } from './fx/gpuParticles'
export { createParticleEffect } from './fx/runtime'
export type { CreateParticleOptions } from './fx/runtime'
export { Decal } from './fx/decals'
export type { DecalOptions } from './fx/decals'
export { PARTICLE_EMITTER_COMPONENT, ParticleEmitterComponent } from './fx/ParticleEmitter'
export type { ParticleEmitterHandle, ParticleEmitterProperties } from './fx/ParticleEmitter'
export { createEffectsService } from './fx/EffectsService'
export type {
  BurstOptions,
  EffectsService,
  EffectsServiceOptions,
  HitEffectOptions,
} from './fx/EffectsService'

export { EngineProvider, useEngine, useEnginePaused } from './EngineProvider'
export type { EngineProviderProps } from './EngineProvider'

export { EngineCanvas } from './EngineCanvas'
export type { EngineCanvasProps } from './EngineCanvas'

export { SceneHost } from './SceneHost'

export { PhysicsMetrics } from './debug/PhysicsMetrics'

export { PhysicsProvider, usePhysics, usePhysicsQueries } from './physics/PhysicsProvider'
export type {
  PhysicsContextValue,
  PhysicsLayers,
  PhysicsProviderProps,
} from './physics/PhysicsProvider'

export { createPhysicsEventBus } from './physics/physicsEvents'
export type {
  PhysicsEvent,
  PhysicsEventBus,
  PhysicsEventHandler,
  PhysicsEventType,
} from './physics/physicsEvents'

export {
  PhysicsMaterialComponent,
  type PhysicsMaterialProperties,
} from './physics/PhysicsMaterial'
export {
  getPhysicsMaterial,
  listPhysicsMaterials,
  registerPhysicsMaterial,
} from './physics/materials'
export type {
  PhysicsCombineMode,
  PhysicsMaterialDefinition,
} from './physics/materials'

export {
  CHARACTER_CONTROLLER_COMPONENT,
  CharacterControllerComponent,
  type CharacterControllerHandle,
  type CharacterControllerProperties,
} from './character/CharacterController'

export {
  RAGDOLL_CONTROLLER_COMPONENT,
  RagdollControllerComponent,
  type RagdollControllerHandle,
  type RagdollControllerProperties,
} from './character/RagdollController'

export { CameraRig, useCameraRig } from './camera/CameraRig'
export type { CameraMode, CameraRigApi, CameraRigProps } from './camera/CameraRig'
export { PointerLockHint } from './camera/PointerLockHint'

export {
  TRIGGER_VOLUME_COMPONENT,
  TriggerVolumeComponent,
  type TriggerEvent,
  type TriggerEventHandler,
  type TriggerVolumeHandle,
  type TriggerVolumeProperties,
} from './physics/TriggerVolume'

export {
  MovingPlatformComponent,
  type MovingPlatformProperties,
} from './physics/MovingPlatform'

export {
  ANIMATION_STATE_MACHINE_COMPONENT,
  AnimationStateMachineComponent,
  type AnimationStateMachineHandle,
  type AnimationStateMachineProperties,
} from './animation/AnimationStateMachine'
export { createAnimationStateMachine } from './animation/stateMachine'
export type {
  AnimationCondition,
  AnimationEventPayload,
  AnimationLayer,
  AnimationParameter,
  AnimationStateDefinition,
  AnimationStateEvent,
  AnimationStateMachineDefinition,
  AnimationStateMachineRuntime,
  AnimationTransition,
  ConditionOperator,
} from './animation/stateMachine'

export {
  BONE_ATTACHMENT_COMPONENT,
  BoneAttachmentComponent,
  type BoneAttachmentHandle,
  type BoneAttachmentProperties,
} from './animation/BoneAttachment'
export { BoneLookAtComponent, type BoneLookAtProperties } from './animation/BoneLookAt'
export { TwoBoneIKComponent, type TwoBoneIKProperties } from './animation/TwoBoneIK'
export { FootIKComponent, type FootIKProperties } from './animation/FootIK'
export { alignBoneUp, solveTwoBoneIK } from './animation/ik'
export type { TwoBoneIKResult } from './animation/ik'
export { BoneTracker, findBone, isDescendant } from './animation/bones'

export { createPhysicsQueries } from './physics/queries'
export {
  isWalkableNormal,
  slopeAngleFromNormal,
} from './physics/queries'
export type {
  GroundCheckOptions,
  GroundHit,
  OverlapHit,
  OverlapOptions,
  PhysicsQueries,
  QueryOptions,
  QueryShape,
  RaycastHit,
  RaycastOptions,
  ShapeCastHit,
  ShapeCastOptions,
  Vec3 as PhysicsVec3,
  Quaternion as PhysicsQuaternion,
} from './physics/queries'

export { createGameFlow } from './flow/gameFlow'
export type { GameFlow, GameFlowOptions, GameFlowState } from './flow/gameFlow'

export { createLoadingPipeline } from './flow/loadingPipeline'
export type {
  LoadingPipeline,
  LoadingStage,
  LoadingState,
  LoadingStatus,
} from './flow/loadingPipeline'

export { createEntityPool, EntityPoolError } from './pool/entityPool'
export type { EntityHandle, EntityKindDefinition, EntityPool } from './pool/entityPool'

export { createWaveSpawner } from './spawn/waveSpawner'
export type {
  SpawnContext,
  SpawnEntry,
  WaveDefinition,
  WaveEvent,
  WaveEventHandler,
  WaveEventType,
  WaveSpawner,
  WaveSpawnerOptions,
  WaveSpawnerState,
  WaveTable,
} from './spawn/waveSpawner'

export { createSettingsService } from './settings/settingsService'
export type {
  GameSettings,
  LanguageCode,
  QualityLevel,
  SettingsService,
  SettingsServiceOptions,
  SettingsStorage,
  VolumeChannel,
  VolumeSettings,
} from './settings/settingsService'

export { createSaveSystem } from './save/saveSystem'
export type {
  SaveFailureReason,
  SaveMigration,
  SaveResult,
  SaveSnapshot,
  SaveStorage,
  SaveSystem,
  SaveSystemOptions,
} from './save/saveSystem'

export { createInteractionService } from './interaction/interactionService'
export type {
  InteractionHit,
  InteractionListener,
  InteractionService,
  InteractionServiceOptions,
  InteractionTarget,
} from './interaction/interactionService'

export { InteractionProvider, useInteraction } from './interaction/InteractionProvider'
export type { InteractionProviderProps } from './interaction/InteractionProvider'

export {
  INTERACTABLE_COMPONENT,
  InteractableComponent,
  type InteractableHandle,
  type InteractableProperties,
} from './interaction/Interactable'

export { InteractionPrompt } from './interaction/InteractionPrompt'
