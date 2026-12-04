import type { LanguageCode } from '../engine'

/**
 * 极简中英文字典（G-23）：只覆盖菜单、加载、暂停、设置与存档提示。
 * key 使用点分命名空间，默认中文文案与改造前完全一致。
 */
const ZH: Record<string, string> = {
  'menu.aria': '主菜单',
  'menu.title': 'Three Game Engine',
  'menu.subtitle': '基于 react-three-game 的引擎骨架',
  'menu.start': '开始游戏',
  'loading.title': '正在加载…',
  'pause.aria': '暂停菜单',
  'pause.title': '已暂停',
  'pause.resume': '继续游戏',
  'pause.save': '存档',
  'pause.load': '读档',
  'pause.settings': '设置',
  'pause.backToMenu': '返回主菜单',
  'save.success': '已存档',
  'load.success': '读档完成',
  'settings.title': '设置',
  'settings.close': '返回暂停菜单',
  'settings.quality': '画质',
  'settings.quality.low': '低',
  'settings.quality.medium': '中',
  'settings.quality.high': '高',
  'settings.volume': '音量',
  'settings.volume.master': '主音量',
  'settings.volume.sfx': '音效',
  'settings.volume.music': '音乐',
  'settings.bindings': '按键',
  'settings.bindings.rebind': '重绑定',
  'settings.bindings.press': '按下新按键…',
  'settings.bindings.cancel': '按 Esc 取消重绑定',
  'settings.bindings.button': '手柄按钮',
  'settings.bindings.axis': '摇杆轴',
  'settings.language': '语言',
  'settings.language.zh': '中文',
  'settings.language.en': 'English',
}

const EN: Record<string, string> = {
  'menu.aria': 'Main Menu',
  'menu.title': 'Three Game Engine',
  'menu.subtitle': 'Engine skeleton built on react-three-game',
  'menu.start': 'Start Game',
  'loading.title': 'Loading…',
  'pause.aria': 'Pause Menu',
  'pause.title': 'Paused',
  'pause.resume': 'Resume',
  'pause.save': 'Save',
  'pause.load': 'Load',
  'pause.settings': 'Settings',
  'pause.backToMenu': 'Back to Menu',
  'save.success': 'Saved',
  'load.success': 'Load complete',
  'settings.title': 'Settings',
  'settings.close': 'Back to Pause Menu',
  'settings.quality': 'Quality',
  'settings.quality.low': 'Low',
  'settings.quality.medium': 'Medium',
  'settings.quality.high': 'High',
  'settings.volume': 'Volume',
  'settings.volume.master': 'Master',
  'settings.volume.sfx': 'Sound Effects',
  'settings.volume.music': 'Music',
  'settings.bindings': 'Key Bindings',
  'settings.bindings.rebind': 'Rebind',
  'settings.bindings.press': 'Press a key…',
  'settings.bindings.cancel': 'Press Esc to cancel',
  'settings.bindings.button': 'Gamepad button',
  'settings.bindings.axis': 'Stick axis',
  'settings.language': 'Language',
  'settings.language.zh': '中文',
  'settings.language.en': 'English',
}

/** 翻译：缺失的 key 回退到中文，再回退到 key 本身 */
export function translate(language: LanguageCode, key: string): string {
  const table = language === 'en' ? EN : ZH
  return table[key] ?? ZH[key] ?? key
}
