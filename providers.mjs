import { AnalysisError, classify, normalize, prompt, schema } from './timeline.mjs'
import { extractFrames, transcriptCues } from './frames.mjs'
import { models, analyze, liveTransport, localTransport } from './gemini.mjs'

// Each profile owns a fixed protocol, API target, credential and capability history.
export const providers = {
  generate: {
    name:'Google Gemini', protocol:'Gemini · generateContent',
    endpoint:'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent',
    routes:{'gemini-3.6-flash':'A'}
  },
  chat: {
    name:'OpenAI', protocol:'OpenAI · Chat Completions',
    endpoint:'https://api.openai.com/v1/chat/completions', routes:{'gpt-6-luna':'B'}
  },
  deepseek: {
    name:'DeepSeek', protocol:'OpenAI · Chat Completions',
    endpoint:'https://api.deepseek.com/chat/completions', routes:{'deepseek-flash':'B'}
  },
  openai: {
    name:'OpenAI', protocol:'OpenAI · Responses',
    endpoint:'https://api.openai.com/v1/responses', upload:'https://api.openai.com/v1/files',
    routes:{'gpt-6.3-astra':'A','gpt-6-luna':'B'}
  },
  anthropic: {
    name:'Anthropic', protocol:'Anthropic · Messages',
    endpoint:'https://api.anthropic.com/v1/messages', routes:{'claude-sonnet-4-6':'B'}
  },
  gemini: {
    name:'Google Gemini', protocol:'Gemini · Interactions',
    endpoint:'https://generativelanguage.googleapis.com/v1beta/interactions',
    routes:Object.fromEntries(models.map(model => [model,'A']))
  }
}

function client(profile, key, send) {
  const target = providers[profile]
  const authentication = {
    generate:{'x-goog-api-key':key},
    anthropic:{'x-api-key':key, 'anthropic-version':'2026-10-21'}
  }[profile] || { Authorization:'Bearer ' + key }
  return async (url, method, body, timeout) => {
    const fileURL = target.upload && (url === target.upload || url.startsWith(target.upload + '/file'))
    if (url !== target.endpoint && !fileURL) throw new AnalysisError('target','目标地址与密钥不匹配。')
    const headers = {...authentication}
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    try {
      const res = await send(url, {method, headers, body, redirect:'error', signal:AbortSignal.timeout(timeout)})
      const data = await res.json().catch(() => null)
      if (!res.ok) throw classify(res.status, data)
      return data
    } catch (error) {
      if (error instanceof AnalysisError) throw error
      throw new AnalysisError('network','网络或服务超时，远端结果未知，重试可能重复计费。')
    }
  }
}

function responseText(response) {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) {
    throw new AnalysisError('invalid','OpenAI 未完成分析，未写入草稿。')
  }
  return response.output.filter(item => item?.type === 'message')
    .flatMap(item => item.content || []).filter(part => part?.type === 'output_text')
    .map(part => part.text).join('')
}

const files = providers.openai.upload
async function astra(call, {bytes, mime, duration, sample, model}) {
  const form = new FormData()
  form.append('purpose','user_data')
  form.append('expires_after[anchor]','created_at')
  form.append('expires_after[seconds]','3600')
  form.append('file',new Blob([bytes], {type:mime}), mime === 'video/mp4' ? 'clip.mp4' : 'clip.webm')
  const upload = await call(files, 'POST', form, 40000)
  if (!/^file[-_][a-zA-Z0-9_-]+$/.test(upload?.id || '')) {
    throw new AnalysisError('upload','未收到有效文件编号，无法确认远端清理。上传请求已设一小时到期。')
  }
  let result, failure
  try {
    const response = await call(providers.openai.endpoint, 'POST', {
      model, store:false,
      tools:[{type:'video_read', execution:'server'}],
      input:[{role:'user', content:[
        {type:'input_video_reference', execution:'server', file_id:upload.id},
        {type:'input_text', text:'请使用 video_read 查看视频。' + prompt(duration, sample, 'A')}
      ]}],
      text:{format:{type:'json_schema',name:'timeline',strict:true,schema}}
    }, 90000)
    result = {segments:normalize(responseText(response), duration)}
  } catch (error) {
    failure = error
  } finally {
    try {
      const deleted = await call(files + '/' + upload.id, 'DELETE', undefined, 12000)
      if (deleted?.deleted !== true) throw Error('unconfirmed')
    } catch {
      const warning = '未确认 OpenAI 文件已删除，上传时已设置一小时到期。'
      if (failure) failure.message += warning
      else result.warning = warning
    }
  }
  if (failure) throw failure
  return result
}

async function generateContent(call, {bytes,mime,duration,sample}) {
  const response = await call(providers.generate.endpoint,'POST',{
    contents:[{role:'user',parts:[
      {inlineData:{mimeType:mime, data:bytes.toString('base64')}},
      {text:prompt(duration,sample,'A')}
    ]}],
    generationConfig:{responseMimeType:'application/json',responseJsonSchema:schema}
  },90000)
  const candidate = response?.candidates?.[0]
  if (candidate?.finishReason !== 'STOP' || !Array.isArray(candidate.content?.parts)) {
    throw new AnalysisError('invalid','Gemini 未返回完整稿件，请检查内容与输出限制。')
  }
  const text = candidate.content.parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('')
  return {segments:normalize(text,duration)}
}

function imageBlock(profile, data) {
  if (profile === 'anthropic') return {type:'image',source:{type:'base64',media_type:'image/jpeg',data}}
  const url = 'data:image/jpeg;base64,' + data
  if (profile === 'openai') return {type:'input_image',image_url:url}
  return {type:'image_url',image_url:{url}}
}

function visionRequest(profile, model, content) {
  const messages = [{role:'user', content}]
  if (profile === 'anthropic') {
    return {model,messages,max_tokens:8192,output_config:{format:{type:'json_schema',schema}}}
  }
  const format = {name:'timeline',strict:true,schema}
  if (profile === 'openai') {
    return {model,store:false,input:messages,text:{format:{type:'json_schema',...format}}}
  }
  if (profile === 'deepseek') return {model,messages,response_format:{type:'json_object'},max_tokens:8192}
  return {model,messages,store:false,response_format:{type:'json_schema',json_schema:format}}
}

function visionText(profile, response) {
  if (profile === 'openai') return responseText(response)
  if (profile === 'anthropic') {
    if (response?.stop_reason === 'end_turn' && Array.isArray(response.content)) {
      return response.content.filter(p => p.type === 'text').map(p => p.text).join('')
    }
  } else {
    const choice = response?.choices?.[0]
    if (choice?.finish_reason === 'stop') return choice.message?.content
  }
  throw new AnalysisError('invalid',providers[profile].name + ' 未返回完整稿件。')
}

async function vision(profile, call, {bytes, mime, duration, sample, model, transcript}) {
  const cues = transcriptCues(transcript, duration)
  const extracted = await extractFrames(bytes, mime, duration)
  // Keep both endpoints and cover the whole clip within smaller Claude contexts.
  const frames = profile === 'anthropic' && extracted.length > 100
    ? Array.from({length:100}, (_,i) => extracted[Math.round(i*(extracted.length-1)/99)])
    : extracted
  const type = profile === 'openai' ? 'input_text' : 'text'
  const content = [{type,text:prompt(duration, sample, 'B', cues.length > 0)}]
  for (const frame of frames) {
    content.push({type,text:'画面时间：' + frame.time + ' ms'})
    content.push(imageBlock(profile,frame.image))
  }
  if (cues.length) content.push({type,text:'用户提供的转录（毫秒）：' + JSON.stringify(cues)})
  const request = visionRequest(profile,model,content)
  const limit = profile === 'anthropic' ? 31 : 48
  if (Buffer.byteLength(JSON.stringify(request)) >= limit * 1024 * 1024) {
    throw new AnalysisError('size','图片总量超出本接入的请求限制，请缩短视频。')
  }
  const response = await call(providers[profile].endpoint,'POST',request,90000)
  const segments = normalize(visionText(profile,response), duration, 'B')
  return {segments, frames:frames.length, cues:cues.length}
}

export function connect(profile, key, send) {
  if (profile === 'gemini') {
    const transport = liveTransport(key, send)
    return async job => ({segments:await analyze(transport, job.bytes, job.mime, job.duration, job.sample, job.model)})
  }
  const call = client(profile, key, send)
  return job => {
    if (providers[profile].routes[job.model] === 'B') return vision(profile,call,job)
    if (profile === 'openai' && job.model === 'gpt-6.3-astra') return astra(call,job)
    if (profile === 'generate' && job.model === 'gemini-3.6-flash') return generateContent(call,job)
    throw new AnalysisError('provider','当前模型未接入此协议。')
  }
}

export async function demoResponse(bytes) {
  return {segments:await analyze(localTransport, bytes, 'video/mp4', 6000, true)}
}
