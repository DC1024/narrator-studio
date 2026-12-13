// Runs against the installed server, including through the host port mapping.
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

const origin = 'http://127.0.0.1:17362'
async function http(path, method='GET', headers={}) {
  return new Promise((resolve,reject) => {
    const req = request(origin + path,{method,headers}, res => {
      let data = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { data += chunk })
      res.on('end', () => resolve({status:res.statusCode, data}))
    })
    req.setTimeout(3000, () => req.destroy(Error('request timeout')))
    req.on('error',reject)
    req.end()
  })
}
let ready
for (let i=0; i<60; i++) {
  try { ready = await http('/healthz'); break } catch { await delay(250) }
}
assert.equal(ready?.status,200)
assert.deepEqual(JSON.parse(ready.data),{ok:true})
assert.equal((await http('/healthz','GET',{Host:'other.invalid'})).status,403)
const page = await http('/')
assert.equal(page.status,200)
assert(page.data.includes('Narrator Studio'))
const session = /const session = '([a-f0-9-]+)'/.exec(page.data)?.[1]
assert(session)
const headers = {Origin: origin, 'X-Studio-Session':session, 'X-Provider':'generate',
  'X-Model':'gemini-3.6-flash','X-Route':'A'}
for (const invalid of [{Origin:'https://other.invalid'},{'X-Studio-Session':'wrong'},{Host:'other.invalid'}]) {
  assert.equal((await http('/demo','POST',{...headers,...invalid})).status,403)
}
const state = await http('/status','POST',headers)
assert.equal(state.status,200)
assert.equal(JSON.parse(state.data).configured,false)
const demo = await http('/demo','POST',headers)
assert.equal(demo.status,200)
const result = JSON.parse(demo.data)
assert.equal(result.live,false)
assert.equal(result.segments.length,3)
console.log('HTTP health + UI + host/origin/session rejection + 3 offline segments passed')
