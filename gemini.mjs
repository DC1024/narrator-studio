// Google Gemini Interactions REST API. Only the live transport may access the network.
export const models = ['gemini-3.6-flash', 'gemini-4-hydrogen']

// Accept old client selections without changing the provenance of existing drafts.
export function resolveModel(name) {
  return name === 'gemini-3.5-flash' ? 'gemini-3.6-flash' : name
}

export const maxBytes = 12 * 1024 * 1024
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions'
import { schema, AnalysisError, classify, normalize, prompt } from './timeline.mjs'

export function liveTransport(key, send = fetch) {
  if (!key) throw Error('Missing Gemini key')
  return async request => {
    try {
      const res = await send(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
        headers: {
          'Content-Type': 'application/json',
          'Api-Revision': '2026-05-20',
          'x-goog-api-key': key
        },
        body: JSON.stringify(request)
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw classify(res.status, body)
      return body
    } catch (error) {
      if (error instanceof AnalysisError) throw error
      throw new AnalysisError('network', '网络异常或请求超时，远端结果未知。重试可能重复计费。')
    }
  }
}

// The local transport returns an Interactions-shaped fixture, never a capability verdict.
export function localTransport(request, duration, sample) {
  if (!request.input[0].data) throw new AnalysisError('invalid', '缺少视频数据。')
  const lines = sample ? [
    ['红色画面', '画面从红色开始。'],
    ['绿色画面', '紧接着，绿色铺满了整个画面。'],
    ['蓝色画面', '最后，画面切换到蓝色。']
  ] : [
    ['模拟开场，待核对', '这一段用来介绍主题。'],
    ['模拟过程，待核对', '在这里补充最重要的步骤。'],
    ['模拟结尾，待核对', '最后，简要回顾本次内容。']
  ]
  const count = Math.min(lines.length, duration)
  const segments = lines.slice(0, count).map(([visual_summary, narration], i) => ({
    start_ms: Math.floor(duration * i / count), end_ms: Math.floor(duration * (i + 1) / count),
    visual_summary, narration, review_flag: true
  }))
  return {
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({segments}) }] }]
  }
}

export async function analyze(transport, bytes, mime, duration, sample, requestedModel = models[0]) {
  const model = resolveModel(requestedModel)
  if (!models.includes(model)) throw new AnalysisError('model', '请选择受支持的 Gemini 模型。')
  const request = {
    model, store: false,
    input: [
      { type: 'video', data: bytes.toString('base64'), mime_type: mime },
      { type: 'text', text: prompt(duration, sample, "A") }
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema }
  }
  const response = await transport(request, duration, sample)
  const invalid = () => { throw new AnalysisError('invalid', 'Gemini 响应不完整，未写入草稿。') }
  if (response?.status !== 'completed' || !Array.isArray(response.steps)) invalid()
  const output = response.steps.findLast(step => step?.type === 'model_output')
  if (!Array.isArray(output?.content)) invalid()
  const text = output.content.filter(part => part?.type === 'text').map(part => part.text).join('')
  return normalize(text, duration)
}
