import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createChatSession } from '../ai/chat'
import type { AiDocument } from '../ai/document'
import { createLlmClient, loadLlmConfig, saveLlmConfig, type LlmConfig } from '../ai/llm'
import { useEngine } from '../engine/EngineProvider'
import { formatIssuesForAi } from '../ai/validate'

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface ChatPanelProps {
  document: AiDocument
}

/** 运行时 AI 对话面板：需求 → 命令 → 校验 → 增量更新场景。 */
export function ChatPanel({ document }: ChatPanelProps) {
  const engine = useEngine()
  const revision = useSyncExternalStore(
    document.subscribe,
    () => document.revision,
    () => document.revision,
  )

  const [open, setOpen] = useState(true)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const [config, setConfig] = useState<LlmConfig | null>(() => loadLlmConfig())
  const [draft, setDraft] = useState<LlmConfig>(
    () =>
      loadLlmConfig() ?? {
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4o-mini',
      },
  )

  const session = useMemo(() => {
    if (!config) return null
    return createChatSession({
      document,
      llm: createLlmClient(config),
      onChunk: (chunk) => setStreaming((previous) => previous + chunk),
    })
  }, [config, document])

  const busyRef = useRef(false)

  const handleSend = async () => {
    const text = input.trim()
    if (!text || busyRef.current) return
    if (!session) {
      setConfigOpen(true)
      setError('请先填写模型 endpoint 与 model')
      return
    }

    busyRef.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    setStreaming('')
    setInput('')
    setMessages((previous) => [...previous, { role: 'user', text }])

    try {
      const reply = await session.send(text)
      setMessages((previous) => [...previous, { role: 'assistant', text: reply.reply }])
      if (reply.ok) {
        const created = reply.createdIds.length > 0 ? `新增 ${reply.createdIds.length} 个节点` : '已更新'
        setNotice(`${created}，revision ${reply.revision}（第 ${reply.attempts} 次尝试）`)
        if (reply.missing.length > 0) {
          setNotice(`能力缺口：${reply.missing.map((item) => item.need).join('、')}`)
        }
      } else {
        setError(formatIssuesForAi(reply.issues) || '生成失败：模型没有返回可用的命令')
      }
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      busyRef.current = false
      setBusy(false)
      setStreaming('')
    }
  }

  const handleSaveConfig = () => {
    saveLlmConfig(draft)
    setConfig(draft)
    setConfigOpen(false)
    setError(null)
  }

  return (
    <section className={open ? 'chat-panel is-open' : 'chat-panel'} aria-label="AI 场景助手">
      <header className="chat-header">
        <span className="chat-title">AI 场景助手</span>
        <span className="chat-revision">{revision}</span>
        <button type="button" onClick={() => setOpen((value) => !value)}>
          {open ? '收起' : '展开'}
        </button>
      </header>

      {open ? (
        <>
          <div className="chat-messages">
            {messages.length === 0 ? (
              <p className="chat-hint">
                描述你想加或改的内容，例如「在玩家右边放三个箱子」「把地面换成蓝色」。
              </p>
            ) : null}
            {messages.map((message, index) => (
              <p key={`${message.role}-${index}`} className={`chat-message is-${message.role}`}>
                {message.text}
              </p>
            ))}
            {streaming ? <p className="chat-message is-assistant is-streaming">{streaming}</p> : null}
            {busy ? <p className="chat-hint">生成中…</p> : null}
          </div>

          {error ? <p className="chat-error">{error}</p> : null}
          {notice ? <p className="chat-notice">{notice}</p> : null}

          <div className="chat-row">
            <input
              className="chat-input"
              value={input}
              placeholder="输入需求，回车发送"
              onChange={(event) => setInput(event.target.value)}
              onFocus={() => engine.input.setContext('ui')}
              onBlur={() => engine.input.setContext('game')}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void handleSend()
                }
              }}
            />
            <button type="button" onClick={() => void handleSend()} disabled={busy}>
              {busy ? '生成中' : '发送'}
            </button>
          </div>

          <div className="chat-row chat-tools">
            <button
              type="button"
              onClick={() => {
                if (document.undo()) setNotice('已撤销上一次改动')
                else setNotice('没有可撤销的改动')
              }}
            >
              撤销
            </button>
            <button type="button" onClick={() => setConfigOpen((value) => !value)}>
              设置
            </button>
            <button
              type="button"
              onClick={() => {
                document.clearSaved()
                setNotice('已清除本地存档，刷新后回到初始场景')
              }}
            >
              清除存档
            </button>
          </div>

          {configOpen ? (
            <div className="chat-config">
              <label>
                endpoint
                <input
                  value={draft.endpoint}
                  onChange={(event) => setDraft({ ...draft, endpoint: event.target.value })}
                />
              </label>
              <label>
                model
                <input
                  value={draft.model}
                  onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                />
              </label>
              <label>
                apiKey
                <input
                  type="password"
                  value={draft.apiKey ?? ''}
                  onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
                />
              </label>
              <div className="chat-row">
                <button type="button" onClick={handleSaveConfig}>
                  保存
                </button>
                <button type="button" onClick={() => setConfigOpen(false)}>
                  取消
                </button>
              </div>
              <p className="chat-hint">密钥以明文保存在本地浏览器，仅适合本地开发使用。</p>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
