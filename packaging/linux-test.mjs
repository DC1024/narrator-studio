// Run inside the installed image as a non-root user. No real key directory is used.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, chmod, symlink, rm, readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { createStudio } from '/usr/share/narrator-studio/studio.mjs'
import { extractFrames } from '/usr/share/narrator-studio/frames.mjs'

assert.notEqual(process.getuid(),0)
const sample = await readFile('/usr/share/narrator-studio/sample.mp4')
const frames = await extractFrames(sample,'video/mp4',6000)
assert.deepEqual(frames.map(f=>f.time),[0,2000,4000])
const dir = await mkdtemp('/tmp/narrator-mock-')
process.env.NARRATOR_KEYS_DIR = dir
const key = 'synthetic-dummy-only'
const port = 17496
const origin = 'http://127.0.0.1:' + port
let calls = 0
const send = async (url,opts) => {
  calls++
  assert.equal(url,'https://api.deepseek.com/chat/completions')
  assert.equal(opts.headers.Authorization,'Bearer ' + key)
  const request = JSON.parse(opts.body)
  assert.equal(request.model,'deepseek-flash')
  assert.equal(request.messages[0].content.filter(p=>p.type==='image_url').length,3)
  const segments = ['红','绿','蓝'].map((visual_summary,i)=>({
    visual_summary,narration:'test',review_flag:true,start_ms:i*2000,end_ms:(i+1)*2000
  }))
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({segments})}}]})
}
const server = createStudio(port,{send})
try {
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  const html = await (await fetch(origin)).text()
  assert(html.includes("const fileKeys = 'file'"))
  const session = /const session = '([a-f0-9-]+)'/.exec(html)[1]
  let revision = ''
  const post = async (path, status, provider='deepseek', extra={}) => {
    const res = await fetch(origin + path,{method:'POST',headers:{
      Origin:origin,'X-Studio-Session':session,'X-Key-Revision':revision,'X-Provider':provider,...extra
    }})
    assert.equal(res.status,status)
    const body = await res.text()
    assert(!body.includes(key))
    const data = JSON.parse(body)
    if (data.revision) revision = data.revision
    return data
  }
  assert.equal((await post('/status',200)).configured,false)
  const file = join(dir,'deepseek.key')
  await post('/configure',500)
  await writeFile(file,key,{mode:0o600})
  await chmod(file,0o644)
  await post('/configure',500)
  await chmod(file,0o600)
  assert.equal((await post('/configure',200)).configured,true)
  assert.equal(calls,0)
  const probe = await post('/probe',200,'deepseek',{
    'X-Model':'deepseek-flash','X-Route':'B','X-Send-Video':'deepseek:deepseek-flash:B:sample'
  })
  assert.deepEqual(probe.verified,['deepseek-flash'])
  assert.equal(calls,1)
  assert.equal((await post('/clear',200)).configured,false)
  await symlink(file,join(dir,'chat.key'))
  assert.equal((await post('/status',200,'chat')).configured,false)
  await post('/configure',500,'chat')
  console.log('Non-root Linux: real FFmpeg, private mock key, mode/symlink rejection, probe, isolation and clear passed')
} finally {
  server.close()
  await rm(dir,{recursive:true,force:true})
}
