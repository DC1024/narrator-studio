import { spawn } from 'node:child_process'
import { createStudio } from './studio.mjs'

const port = 17362
const origin = 'http://127.0.0.1:' + port
const server = createStudio(port)
server.on('error', () => {
  console.error('Port 17362 unavailable. Check for an existing Narrator Studio API window.')
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  console.log('Narrator Studio API | ' + origin)
  console.log('Ctrl+C to stop and clear the session key.')
  if (process.argv.includes('--open')) {
    const child = spawn('explorer.exe', [origin], {stdio:'ignore', detached:true})
    child.on('error', () => console.log('Open ' + origin + ' in Chrome.'))
    child.unref()
  }
})