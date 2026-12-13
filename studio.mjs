import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { maxBytes, resolveModel } from './gemini.mjs'
import { AnalysisError, checkSample } from './timeline.mjs'
import { providers, connect, demoResponse } from './providers.mjs'
import { promptForKey } from './credential.mjs'

const sample = await readFile(new URL('./sample.mp4', import.meta.url))
const template = await readFile(new URL('./index.html', import.meta.url), 'utf8')

export function createStudio(port, { ask = promptForKey, send = fetch } = {}) {
  const host = '127.0.0.1:' + port
  const origin = 'http://' + host
  const session = randomUUID()
  const html = template.replace('SESSION_PLACEHOLDER', session)
    .replace('MODELS_PLACEHOLDER', JSON.stringify(providers))
    .replace('KEY_SOURCE_PLACEHOLDER', process.platform === 'linux' ? 'file' : 'dialog')
    .replace('LIMIT_PLACEHOLDER', String(maxBytes))
  const accounts = new Map(Object.keys(providers).map(id => [
    id, { revision:randomUUID(), transport:null, verified:new Set() }
  ]))
  let running = false

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const json = (status, value) => {
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(value))
    }
    if (req.headers.host !== host) return json(403, {})
    if (req.method === 'GET' && req.url === '/healthz') return json(200, {ok:true})
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'})
      return res.end(html)
    }
    if (req.method === 'GET' && req.url === '/sample.mp4') {
      res.writeHead(200, {'Content-Type':'video/mp4'})
      return res.end(sample)
    }
    if (req.method !== 'POST') return json(404, {})
    if (req.headers.origin !== origin || req.headers['x-studio-session'] !== session) {
      return json(403, {error:'本地会话已变更，请刷新页面。'})
    }
    const provider = req.headers['x-provider']
    const account = accounts.get(provider)
    if (!account) return json(400, {error:'请选择支持的供应商。'})
    const info = providers[provider]
    const state = () => ({
      provider, configured:!!account.transport, revision:account.revision,
      verified:Array.from(account.verified)
    })
    if (req.url === '/status') return json(200, state())
    const demo = req.url === '/demo'
    const probe = req.url === '/probe'
    if (!demo && req.headers['x-key-revision'] !== account.revision) {
      return json(409, {error:'密钥已变更，请刷新页面后重新确认。'})
    }
    if (running) return json(409, {error:'另一个请求正在运行，请稍后再试。'})
    running = true
    try {
      if (req.url === '/configure' || req.url === '/clear') {
        let next = null
        if (req.url === '/configure') {
          const value = await ask(info.name, info.protocol, provider)
          if (!value) return json(200, {...state(), cancelled:true})
          if (!/^[!-~]{1,512}$/.test(value)) return json(400, {error:'密钥含有无效字符。'})
          next = connect(provider, value, send)
        }
        account.transport = next
        account.revision = randomUUID()
        account.verified.clear()
        return json(200, state())
      }
      if (!demo && !probe && req.url !== '/analyze') return json(404, {})
      const model = resolveModel(req.headers['x-model'])
      const route = req.headers['x-route']
      if (route !== info.routes[model]) return json(400, {error:'当前模型未接入所选路线，请手动选择其他路线或供应商。'})
      if (!Object.hasOwn(info.routes, model)) return json(400, {error:'模型不在可选范围内。'})
      if (!demo) {
        if (!account.transport) return json(403, {error:'请先在本机配置 Key。'})
        const purpose = provider + ':' + model + ':' + route + ':' + (probe ? 'sample' : 'selected')
        if (req.headers['x-send-video'] !== purpose) return json(403, {error:'请先确认本次发送内容。'})
      }
      const builtin = demo || probe
      const mime = builtin ? 'video/mp4' : req.headers['content-type']
      const duration = builtin ? 6000 : Number(req.headers['x-duration-ms'])
      if (!Number.isSafeInteger(duration) || duration < 1 || duration > 60000 ||
          !['video/mp4','video/webm'].includes(mime)) {
        return json(400, {error:'本版仅接受不超过 60 秒的 MP4 或 WebM。'})
      }
      const length = Number(req.headers['content-length'] || 0)
      const textBytes = Number(req.headers['x-transcript-length'] || 0)
      if (!Number.isSafeInteger(textBytes) || textBytes < 0 || textBytes > 32768 ||
          (textBytes && (route !== 'B' || builtin))) return json(400, {error:'转录只可用于 B 路线的所选视频，限 32 KiB。'})
      if (req.headers['transfer-encoding'] || (builtin ? length !== 0 : length <= textBytes || length > maxBytes + textBytes)) {
        return json(413, {error:'样片测试禁止附带视频。所选视频须在 12 MiB 以内。'})
      }
      let bytes = sample
      let transcript = ''
      if (!builtin) {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const payload = Buffer.concat(chunks)
        transcript = payload.toString('utf8', 0, textBytes)
        bytes = payload.subarray(textBytes)
        const valid = mime === 'video/mp4'
          ? bytes.toString('ascii', 4, 8) === 'ftyp'
          : bytes.toString('hex', 0, 4) === '1a45dfa3'
        if (!valid) return json(400, {error:'不支持此输入，视频文件头和格式不匹配。'})
      }
      const result = demo ? await demoResponse(sample)
        : await account.transport({bytes, mime, duration, sample:probe, model, transcript})
      if (builtin) {
        try { checkSample(result.segments) } catch (error) {
          if (result.warning) error.message += result.warning
          throw error
        }
      }
      if (probe) account.verified.add(model)
      json(200, {...result, live:!demo, model, route, ...state()})
    } catch (error) {
      if (error instanceof AnalysisError) return json(502, {kind:error.kind, error:error.message})
      const keyError = process.platform === 'linux'
        ? '无法载入密钥。请检查 NARRATOR_KEYS_DIR、文件所有者和 0600 权限。'
        : '本机密钥窗口已超时或无法打开。'
      json(500, {error:req.url === '/configure' ? keyError : '本机处理失败，已保留原稿。'})
    } finally {
      running = false
    }
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => res.destroy())
  })
}