import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { SettingsService } from '../engine'
import type { LanguageCode } from '../engine/settings/settingsService'
import type { GameFlow, GameFlowState } from '../engine/flow/gameFlow'
import type { SaveResult } from '../engine/save/saveSystem'
import { translate } from './i18n'
import { SettingsPanel } from './SettingsPanel'

export interface GameSceneEntry {
  id: string
  label: string
}

export interface GameUiProps {
  flow: GameFlow
  /** 主菜单除默认场景外可进入的场景 */
  scenes?: readonly GameSceneEntry[]
  /** 暂停菜单存档；未提供时不显示存档按钮 */
  onSave?: () => SaveResult
  /** 暂停菜单读档；未提供时不显示读档按钮 */
  onLoad?: () => SaveResult
  /** 设置服务；未提供时界面与改造前完全一致（无设置入口） */
  settings?: SettingsService
}

/** 无设置服务时的空订阅，保持 Hook 调用顺序稳定 */
const noopSubscribe = () => () => {}

/** 只订阅离散流程状态，逐帧数据不进 React 树 */
export function useGameFlowState(flow: GameFlow): GameFlowState {
  return useSyncExternalStore(
    flow.subscribe,
    () => flow.state,
    () => flow.state,
  )
}

/** 覆盖层容器：菜单期间接管指针与焦点 */
function Overlay({ children }: { children: ReactNode }) {
  return <div className="ui-layer is-modal">{children}</div>
}

/** DOM UI 覆盖层：主菜单、加载页与暂停菜单 */
export function GameUi({ flow, scenes = [], onSave, onLoad, settings }: GameUiProps) {
  const state = useGameFlowState(flow)
  /** 暂停菜单操作结果：只随点击更新，不逐帧渲染 */
  const [hint, setHint] = useState<{ text: string; error: boolean } | null>(null)
  /** 暂停菜单是否切换到设置面板 */
  const [showSettings, setShowSettings] = useState(false)

  // 离开暂停（继续/返回主菜单/Esc 恢复）后收起设置面板，避免下次暂停时残留
  useEffect(() => {
    if (state !== 'pause') setShowSettings(false)
  }, [state])

  // 订阅语言切换，保证菜单文案即时更新（无 settings 时不订阅）
  const language = useSyncExternalStore(
    settings?.subscribe ?? noopSubscribe,
    () => (settings?.settings.language ?? 'zh') as LanguageCode,
    (): LanguageCode => 'zh',
  )
  const t = (key: string) => translate(language, key)

  // 加载进度单独订阅：进度变化只更新加载页，不触发流程状态订阅者
  const loading = useSyncExternalStore(
    flow.subscribeLoading,
    () => flow.loading,
    () => flow.loading,
  )

  const report = (result: SaveResult, successText: string) => {
    setHint(
      result.ok
        ? { text: successText, error: false }
        : { text: result.message, error: true },
    )
  }

  if (state === 'boot') {
    return (
      <Overlay>
        <section className="menu-panel" aria-label={t('menu.aria')}>
          <h1>{t('menu.title')}</h1>
          <p className="menu-subtitle">{t('menu.subtitle')}</p>
          <div className="menu-actions">
            <button type="button" className="menu-button" autoFocus onClick={() => void flow.start()}>
              {t('menu.start')}
            </button>
            {scenes.map((scene) => (
              <button
                key={scene.id}
                type="button"
                className="menu-button is-secondary"
                onClick={() => void flow.start(scene.id)}
              >
                {scene.label}
              </button>
            ))}
          </div>
        </section>
      </Overlay>
    )
  }

  if (state === 'loading') {
    const percent = Math.round(loading.progress * 100)
    const stageKey = loading.stageId ? `loading.stage.${loading.stageId}` : null
    const stageLabel = stageKey ? t(stageKey) : null
    // 未登记的阶段回退显示原始 id，避免露出 i18n key
    const stageText = stageLabel && stageLabel !== stageKey ? stageLabel : loading.stageId

    return (
      <Overlay>
        <section className="menu-panel" aria-live="polite" aria-busy={loading.status !== 'error'}>
          <h1>{t('loading.title')}</h1>
          <div
            className="loading-bar"
            role="progressbar"
            aria-label={t('loading.progress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="loading-bar-fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="menu-status">
            {stageText ? `${stageText} · ` : ''}
            {percent}%
          </p>
          {loading.status === 'error' ? (
            <>
              <p className="menu-status is-error" role="alert">
                {loading.error}
              </p>
              <button type="button" className="menu-button" onClick={() => void flow.retry()}>
                {t('loading.retry')}
              </button>
              <button
                type="button"
                className="menu-button is-secondary"
                onClick={() => flow.returnToMenu()}
              >
                {t('loading.backToMenu')}
              </button>
            </>
          ) : null}
        </section>
      </Overlay>
    )
  }

  if (state === 'pause') {
    if (settings && showSettings) {
      return (
        <Overlay>
          <SettingsPanel settings={settings} onClose={() => setShowSettings(false)} />
        </Overlay>
      )
    }

    return (
      <Overlay>
        <section className="menu-panel" aria-label={t('pause.aria')}>
          <h1>{t('pause.title')}</h1>
          <div className="menu-actions">
            <button
              type="button"
              className="menu-button"
              autoFocus
              onClick={() => {
                setHint(null)
                flow.resume()
              }}
            >
              {t('pause.resume')}
            </button>
            {onSave ? (
              <button
                type="button"
                className="menu-button is-secondary"
                onClick={() => report(onSave(), t('save.success'))}
              >
                {t('pause.save')}
              </button>
            ) : null}
            {onLoad ? (
              <button
                type="button"
                className="menu-button is-secondary"
                onClick={() => report(onLoad(), t('load.success'))}
              >
                {t('pause.load')}
              </button>
            ) : null}
            {settings ? (
              <button
                type="button"
                className="menu-button is-secondary"
                onClick={() => setShowSettings(true)}
              >
                {t('pause.settings')}
              </button>
            ) : null}
            <button type="button" className="menu-button is-secondary" onClick={() => flow.returnToMenu()}>
              {t('pause.backToMenu')}
            </button>
          </div>
          {hint ? (
            <p className={hint.error ? 'menu-status is-error' : 'menu-status'} role="status">
              {hint.text}
            </p>
          ) : null}
        </section>
      </Overlay>
    )
  }

  return null
}

