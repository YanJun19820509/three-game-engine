import { useEffect, useState, useSyncExternalStore } from 'react'
import type {
  BindingSource,
  LanguageCode,
  QualityLevel,
  SettingsService,
  VolumeChannel,
} from '../engine'
import { translate } from './i18n'

export interface SettingsPanelProps {
  settings: SettingsService
  /** 关闭面板，返回暂停菜单 */
  onClose: () => void
}

const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high']
const LANGUAGES: readonly LanguageCode[] = ['zh', 'en']
const VOLUME_CHANNELS: readonly VolumeChannel[] = ['master', 'sfx', 'music']

/** 绑定源转可读文本：键码原样显示，手柄按钮/摇杆轴用文字描述 */
function formatSource(source: BindingSource, t: (key: string) => string): string {
  if (typeof source === 'string') return source
  if ('button' in source) return `${t('settings.bindings.button')} ${source.button}`
  return `${t('settings.bindings.axis')} ${source.axis}${source.direction > 0 ? '+' : '-'}`
}

/**
 * 设置面板（G-23）：画质、音量、按键、语言均即时调用 settings 服务，
 * 不需要“保存”按钮；语言切换通过订阅设置变化实时刷新。
 */
export function SettingsPanel({ settings, onClose }: SettingsPanelProps) {
  const current = useSyncExternalStore(
    settings.subscribe,
    () => settings.settings,
    () => settings.settings,
  )
  /** 正在等待按键的动作名；null 表示未处于重绑定状态 */
  const [rebinding, setRebinding] = useState<string | null>(null)
  const t = (key: string) => translate(current.language, key)

  // 重绑定：捕获一次 keydown 后立即卸载监听；Esc 取消
  useEffect(() => {
    if (!rebinding) return
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.code === 'Escape') {
        setRebinding(null)
        return
      }
      // 只替换键盘来源，保留手柄按钮/摇杆轴绑定
      const existing = current.bindings[rebinding] ?? []
      const kept = existing.filter((source) => typeof source !== 'string')
      settings.rebind(rebinding, [...kept, event.code])
      setRebinding(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [rebinding, settings])

  return (
    <section className="menu-panel settings-panel" aria-label={t('settings.title')}>
      <h1>{t('settings.title')}</h1>

      <div className="settings-group">
        <h2 className="settings-group-title">{t('settings.quality')}</h2>
        <div className="settings-row">
          <label htmlFor="settings-quality">{t('settings.quality')}</label>
          <select
            id="settings-quality"
            className="settings-select"
            value={current.quality}
            onChange={(event) => settings.setQuality(event.target.value as QualityLevel)}
          >
            {QUALITY_LEVELS.map((level) => (
              <option key={level} value={level}>
                {t(`settings.quality.${level}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="settings-group">
        <h2 className="settings-group-title">{t('settings.volume')}</h2>
        {VOLUME_CHANNELS.map((channel) => (
          <div className="settings-row" key={channel}>
            <label htmlFor={`settings-volume-${channel}`}>{t(`settings.volume.${channel}`)}</label>
            <input
              id={`settings-volume-${channel}`}
              type="range"
              className="settings-range"
              min={0}
              max={1}
              step={0.05}
              value={current.volumes[channel]}
              onChange={(event) => settings.setVolume(channel, Number(event.target.value))}
            />
            <span className="settings-value">{Math.round(current.volumes[channel] * 100)}%</span>
          </div>
        ))}
      </div>

      <div className="settings-group">
        <h2 className="settings-group-title">{t('settings.bindings')}</h2>
        {Object.entries(current.bindings).map(([action, sources]) => (
          <div className="settings-binding" key={action}>
            <span className="settings-binding-action">{action}</span>
            <div className="settings-binding-keys">
              {sources.length === 0 ? (
                <span className="settings-key">—</span>
              ) : (
                sources.map((source, index) => (
                  <span className="settings-key" key={`${action}-${index}`}>
                    {formatSource(source, t)}
                  </span>
                ))
              )}
              <button
                type="button"
                className={rebinding === action ? 'settings-button is-active' : 'settings-button'}
                onClick={() => setRebinding(action)}
              >
                {rebinding === action
                  ? t('settings.bindings.press')
                  : t('settings.bindings.rebind')}
              </button>
            </div>
          </div>
        ))}
        {rebinding ? <p className="settings-hint">{t('settings.bindings.cancel')}</p> : null}
      </div>

      <div className="settings-group">
        <h2 className="settings-group-title">{t('settings.language')}</h2>
        <div className="settings-row">
          <label htmlFor="settings-language">{t('settings.language')}</label>
          <select
            id="settings-language"
            className="settings-select"
            value={current.language}
            onChange={(event) => settings.setLanguage(event.target.value as LanguageCode)}
          >
            {LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {t(`settings.language.${language}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="settings-footer">
        <button type="button" className="menu-button" onClick={onClose}>
          {t('settings.close')}
        </button>
      </div>
    </section>
  )
}
