const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
process.chdir(__dirname)
const assert = require("node:assert/strict")
const {execFileSync} = require("node:child_process")
const {chromium} = require("playwright")
const temp = fs.mkdtempSync(path.join(os.tmpdir(),"narrator-round1-"))
async function test(){
 const source = path.join(temp,"测试 视频.mp4")
 const short = path.join(temp,"短片.webm")
 const bad = path.join(temp,"bad.mp4")
 fs.writeFileSync(bad,'bad')
 for(const [name,duration,codec] of [[source,'20.2','libx264'],[short,'0.6','libvpx-vp9']]){
   execFileSync("ffmpeg.exe",["-loglevel","error","-f","lavfi","-i","testsrc2=size=320x180:rate=10","-t",duration,"-c:v",codec,"-threads","2",name])
 }

 const {createStudio}=await import('./studio.mjs')
 const sample=fs.readFileSync('./sample.mp4')
 let fail=false,deleted=0,transcript=false,uploaded=0
 const calls=[],errors=[]
 const ask=async (name,protocol)=>'dummy-'+name.split(' ')[0]+protocol.split(' · ')[1].split(' ')[0]
 const segments=['红色','绿色','蓝色'].map((visual_summary,i)=>({start_ms:i*2000,end_ms:(i+1)*2000,visual_summary,narration:'测试原稿'+i,review_flag:true}))
 const text=JSON.stringify({segments})
 const send=async(url,opts)=>{
   calls.push(url)
   try {
    const auth=opts.headers.Authorization
    assert.equal(opts.redirect,'error')
    if(url==='https://generativelanguage.googleapis.com/v1beta/interactions'){
     assert.equal(opts.headers['x-goog-api-key'],'dummy-GoogleInteractions')
     assert.equal(JSON.parse(opts.body).model,'gemini-3.6-flash')
     return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'text',text}]}]})
    }
    if(url==='https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent'){
      assert.equal(opts.headers['x-goog-api-key'],'dummy-GooglegenerateContent')
      const json=JSON.parse(opts.body)
      assert.equal(json.generationConfig.responseMimeType,'application/json')
      assert.equal(json.contents[0].parts[0].inlineData.data,sample.toString('base64'))
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]})
    }
    if(typeof opts.body==='string' && !opts.body.includes('gpt-6.3-astra')){
     const request=JSON.parse(opts.body)
     const replies=!!request.input,claude=url==='https://api.anthropic.com/v1/messages'
     const content=(request.input||request.messages)[0].content
     if(claude){
       assert.equal(opts.headers['x-api-key'],'dummy-AnthropicMessages')
       assert.equal(opts.headers['anthropic-version'],'2026-10-21')
       assert.equal(request.model,'claude-sonnet-4-6')
       assert.equal(request.output_config.format.type,'json_schema')
     } else if (replies){
       assert.equal(request.model,'gpt-6-luna')
       assert.equal(auth,'Bearer dummy-OpenAIResponses')
       assert.equal(url,'https://api.openai.com/v1/responses')
       assert(!request.tools)
     } else if(url==='https://api.openai.com/v1/chat/completions'){
       assert.equal(auth,'Bearer dummy-OpenAIChat')
       assert.equal(request.model,'gpt-6-luna')
       assert.equal(request.response_format.type,'json_schema')
     } else {
       assert.equal(url,'https://api.deepseek.com/chat/completions')
       assert.equal(auth,'Bearer dummy-DeepSeekChat')
       assert.equal(request.model,'deepseek-flash')
     }
     assert(!opts.body.includes('video/mp4')&&!opts.body.includes('audio/'))
     assert.equal(opts.body.includes('原声转录测试'),transcript)
     assert.equal(opts.body.includes('测试 视频.mp4'),false)
     const images=content.filter(x=>x.type===(claude?'image':replies?'input_image':'image_url'))
     assert(images.length>=3&&images.every(x=>claude?(x.source.media_type==='image/jpeg'&&x.source.data.startsWith('/9j/')):(replies?x.image_url:x.image_url.url).startsWith('data:image/jpeg;base64,/9j/')))
     const times=content.filter(x=>x.text?.startsWith('画面时间')).map(x=>Number(x.text.match(/\d+/)[0]))
     assert.equal(times.length,images.length)
     if(images.length===3)assert.deepEqual(times,[0,2000,4000])
     if(transcript)assert(opts.body.includes('"start_ms\\":100'))
     if(claude)return Response.json({stop_reason:'end_turn',content:[{type:'text',text}]})
     if(replies)return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]})
     return Response.json({choices:[{finish_reason:'stop',message:{content:text}}]})
    }
    assert.equal(auth,'Bearer dummy-OpenAIResponses')
    if(url==='https://api.openai.com/v1/files'){
     assert.equal(opts.body.get('purpose'),'user_data')
     assert.equal(opts.body.get('expires_after[seconds]'),'3600')
     const buf=Buffer.from(await opts.body.get('file').arrayBuffer())
     assert(buf.equals(sample)||buf.equals(fs.readFileSync(source)))
     uploaded++
     return Response.json({id:'file-test'})
    }
    if(url==='https://api.openai.com/v1/files/file-test'){
     assert.equal(opts.method,'DELETE')
     deleted++
     return Response.json({deleted:true})
    }
    assert.equal(url,'https://api.openai.com/v1/responses')
    const req=JSON.parse(opts.body)
    assert.equal(req.model,'gpt-6.3-astra')
    assert.deepEqual(req.tools,[{type:'video_read',execution:'server'}])
    assert.equal(req.input[0].content[0].file_id,'file-test')
    if(fail)return Response.json({error:{message:'rate limit'}},{status:429})
    return Response.json({status:'completed',output:[{type:'video_read_call'},{type:'message',content:[{type:'output_text',text}]}]})
   } catch(e){errors.push(e.message.slice(0,150));throw e}
 }
 const port=17496
 const server=createStudio(port,{ask,send})
 await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
   const p=await browser.newPage({acceptDownloads:true})
   p.setDefaultTimeout(4500)
   p.on('pageerror',e=>errors.push(e.message))
   let cancel=false
   p.on('dialog',d=>{
     if(!d.message().includes('地址：https://')||!d.message().includes('协议：'))errors.push('missing destination')
     return cancel?d.dismiss():d.accept()
   })
   const ready=async()=>p.waitForSelector('#vendor:enabled',{state:'attached'})
   const vendor=async v=>{await p.selectOption('#vendor',v);await ready()}
   const key=async()=>{await p.click('#configure');await ready()}
   const probe=async()=>{await p.click('#probe');await ready();assert(await p.isVisible('#editor'),(await p.innerText('#message'))+errors.join(','));await p.click('#back')}
   await p.goto('http://127.0.0.1:'+port)
   await ready()
   const protocol=async s=>{await p.selectOption('#protocol',s);await ready()}
   const chat='OpenAI · Chat Completions',resp='OpenAI · Responses',anth='Anthropic · Messages',inter='Gemini · Interactions'
   assert.equal(await p.locator('#protocol option').count(),5)
   await key()
   cancel=true
   await p.click('#probe')
   assert.equal(calls.length,0)
   cancel=false
   await probe()
   for(const pr of [inter,anth,chat]){
     await protocol(pr)
     assert(await p.isDisabled('#probe'))
     await key()
     await probe()
   }
   await vendor('deepseek')
   assert(await p.isDisabled('#probe'))
   await vendor('chat')
   assert(await p.isEnabled('#probe'))
   await protocol(inter)
   assert(await p.isEnabled('#probe'))
   await protocol(chat)
   assert.equal(await p.inputValue('#vendor'),'chat')
   await p.click('[data-route="A"]')
   await vendor('deepseek')
   assert(await p.isDisabled('#probe'))
   assert.match(await p.innerText('#routeInfo'),/手动更改/)
   await key()
   assert(await p.isDisabled('#probe'))
   await p.click('[data-route="B"]')
   await probe()
   await p.setInputFiles('#file',source)
   await p.waitForSelector('#analyze:enabled')
   await p.fill('#transcript','wrong')
   const before=calls.length
   await p.click('#analyze')
   await ready()
   assert.match(await p.innerText('#message'),/SRT/)
   assert.equal(calls.length,before)
   transcript=true
   await p.fill('#transcript','1\n00:00:00,100 --> 00:00:01,500\n原声转录测试')
   await p.click('#analyze')
   await ready()
   assert(await p.isVisible('#editor'),(await p.innerText('#message'))+errors.join(','))
   assert.match(await p.innerText('#sourceInfo'),/参考了 1 条/)
   await p.locator('#segments textarea').first().fill('多供应商改稿')
   const dl=p.waitForEvent('download')
   await p.click('#export')
   assert(fs.readFileSync(await (await dl).path(),'utf8').includes('多供应商改稿'))
   await p.click('#back')
   transcript=false
   await p.setInputFiles('#file',source)
   await p.click('#analyze')
   await ready()
   assert.match(await p.innerText('#sourceInfo'),/未附转录/)
   await p.click('#back')
   await protocol(resp)
   assert(await p.isDisabled('#probe'))
   await p.click('[data-route="auto"]')
   assert.match(await p.innerText('#keyState'),/尚未/)
   await key()
   await probe()
   await p.setInputFiles('#file',source)
   await p.click('#analyze')
   await ready()
   assert.match(await p.innerText('#sourceInfo'),/astra/)
   await p.click('#back')
   await p.selectOption('#model','gpt-6-luna')
   assert.match(await p.innerText('#capability'),/尚未/)
   assert.match(await p.innerText('#routeInfo'),/自动选择 B/)
   await probe()
   await p.selectOption('#model','gpt-6.3-astra')
   fail=true
   await p.click('#probe')
   await ready()
   assert.match(await p.innerText('#message'),/限流/)
   assert.match(await p.innerText('#capability'),/已通过/)
   assert.equal(uploaded,3)
   assert.equal(deleted,3)
   await p.click('#clear')
   await ready()
   assert(await p.isDisabled('#probe'))
   for(const v of [inter,chat,anth]){
     await protocol(v)
     assert(await p.isEnabled('#probe'))
     assert.match(await p.innerText('#capability'),/已通过/)
   }
   assert(!(await p.evaluate(()=>JSON.stringify(localStorage))).includes('dummy-'))
   assert.deepEqual(errors,[])
   console.log('5 protocols, 6 isolated keys, 7 model profiles, probe results, manual lock, SRT validation, frame-only payload, draft export, 3/3 cleanup including failure passed')
 } finally {await browser.close();server.close()}
}
test().catch(e=>{console.error(String(e).slice(0,480),e.stack?.split('\n').slice(-2));process.exitCode=1}).finally(()=>fs.rmSync(temp,{recursive:true}))
