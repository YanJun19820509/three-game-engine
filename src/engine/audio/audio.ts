import { soundManager } from 'react-three-game/viewer'
import type { SoundManager, SoundOptions, SoundPlayback } from 'react-three-game/viewer'

export interface AudioVolumes {
  master?: number
  sfx?: number
  music?: number
}

/** 音频门面：统一解锁策略与音量通道，业务层不需要直接接触 AudioContext。 */
export interface AudioService {
  readonly manager: SoundManager
  /** 必须在用户手势中调用（浏览器自动播放策略） */
  unlock(): Promise<boolean>
  isRunning(): boolean
  playSfx(path: string, options?: SoundOptions): Promise<SoundPlayback>
  playMusic(path: string, options?: SoundOptions): Promise<void>
  stopMusic(): void
  setVolumes(volumes: AudioVolumes): void
}

export function createAudioService(): AudioService {
  return {
    manager: soundManager,
    unlock: () => soundManager.resume(),
    isRunning: () => soundManager.isRunning,
    playSfx: (path, options) => soundManager.play(path, options),
    playMusic: (path, options) => soundManager.playMusic(path, options),
    stopMusic: () => soundManager.stopMusic(),
    setVolumes({ master, sfx, music }) {
      if (master !== undefined) soundManager.setMasterVolume(master)
      if (sfx !== undefined) soundManager.setSfxVolume(sfx)
      if (music !== undefined) soundManager.setMusicVolume(music)
    },
  }
}
