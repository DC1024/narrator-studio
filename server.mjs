import { spawn } from 'node:child_process'
import { createStudio } from './studio.mjs'

const port = 17362
const origin = 'http://127.0.0.1:' + port
const server = createStudio(port)
server.on('error', () => {
  console.error('Port 17362 unavailable. Check for an existing Narrator Studio API window.')
  process.exitCode = 1
})
// Only the container entry point opts into bridge networking. The public
// browser origin and Host/Origin validation remain fixed to loopback.
const bridge = process.platform === 'linux' && process.argv.includes('--container')
server.listen(port, bridge ? '0.0.0.0' : '127.0.0.1', () => {
  console.log('Narrator Studio API | ' + origin)
  console.log('Ctrl+C to stop and clear the session key.')
  if (process.argv.includes('--open') && process.env.NARRATOR_NO_BROWSER !== '1') {
    const child = spawn('explorer.exe', [origin], {stdio:'ignore', detached:true})
    child.on('error', () => console.log('Open ' + origin + ' in Chrome.'))
    child.unref()
  }
})