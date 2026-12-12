import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { AnalysisError } from './timeline.mjs'

const run = promisify(execFile)

// Files stay in a private job directory until extraction finishes. No audio output.
export async function extractFrames(bytes, mime, duration) {
  const directory = await mkdtemp(join(tmpdir(), 'narrator-frames-'))
  try {
    await writeFile(join(directory, 'source'), bytes)
    // Use presentation timestamps. Limit scene bursts to 2 FPS, plus a regular fallback.
    const filter = [
      'setpts=PTS-STARTPTS',
      "scale='min(iw,768)':'min(ih,768)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      'format=yuv420p',
      "select='isnan(prev_selected_t)+gte(t-prev_selected_t,2)+gte(t-prev_selected_t,0.5)*gt(scene,0.22)'",
      'showinfo'
    ].join(',')
    const {stderr} = await run('ffmpeg.exe', [
      '-nostdin','-hide_banner','-nostats','-protocol_whitelist','file',
      '-f', mime === 'video/mp4' ? 'mov' : 'matroska','-threads','2','-i','source',
      '-map','0:v:0','-an','-sn','-dn','-t','60','-vf',filter,'-fps_mode','vfr',
      '-frames:v','120','-q:v','4','-threads','2','frame-%03d.jpg'
    ], {cwd:directory, windowsHide:true, timeout:40000, maxBuffer:2*1024*1024})
    const frames = []
    for (const match of stderr.matchAll(/Parsed_showinfo_[^\n]*?\bn:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*([\d.eE+-]+)/g)) {
      const index = Number(match[1]) + 1
      const time = Math.round(Number(match[2]) * 1000)
      if (index > 120 || time >= duration) break
      if (!Number.isSafeInteger(time) || time < 0 || time <= frames.at(-1)?.time) continue
      const data = await readFile(join(directory, 'frame-' + String(index).padStart(3,'0') + '.jpg'))
      frames.push({time, image:data.toString('base64')})
    }
    if (!frames.length) throw Error('no frames')
    return frames
  } catch {
    throw new AnalysisError('frames','本机抽帧失败，请检查 FFmpeg 与视频编码。未发送视频。')
  } finally {
    await rm(directory, {recursive:true, force:true, maxRetries:3})
  }
}

export function transcriptCues(text, duration) {
  if (!text?.trim()) return []
  const timestamp = (h,m,s,ms) => ((Number(h)*60+Number(m))*60+Number(s))*1000+Number(ms)
  return text.trim().replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map(block => {
    const lines = block.split('\n')
    if (/^\d+$/.test(lines[0].trim())) lines.shift()
    const range = lines.shift()?.trim().match(/^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})\s*-->\s*(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/)
    const content = lines.join('\n').trim()
    const start_ms = range && timestamp(...range.slice(1,5))
    const end_ms = range && timestamp(...range.slice(5,9))
    if (!range || !content || start_ms >= end_ms || end_ms > duration) {
      throw new AnalysisError('transcript','请检查 SRT 格式、正文及时间范围，转录必须在视频时长内。')
    }
    return {start_ms, end_ms, text:content}
  })
}
