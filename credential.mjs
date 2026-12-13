import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const run = promisify(execFile)

// This fixed PowerShell command contains no user data. Only the local child pipe
// returns the typed value. Do not forward stdout or exceptions to the browser.
const command = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
[xml]$template = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        Title="Narrator Studio · Google Gemini" Width="480" SizeToContent="Height"
        WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Topmost="True"
        Background="White" FontSize="14" FontFamily="Microsoft YaHei UI">
  <StackPanel Margin="24">
    <TextBlock FontSize="18" FontWeight="SemiBold" Text="配置 Gemini API Key"/>
    <TextBlock Margin="0,10,0,14" TextWrapping="Wrap" Text="仅供本机工作台当前会话使用。确认后仍需手动发起测试或分析。"/>
    <PasswordBox Name="Secret" Padding="8" MaxLength="512"/>
    <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,20,0,0">
      <Button Content="取消" IsCancel="True" Padding="14,6" Margin="0,0,10,0"/>
      <Button Name="Apply" Content="本次使用" IsDefault="True" Padding="14,6"/>
    </StackPanel>
  </StackPanel>
</Window>
"@
$window = [Windows.Markup.XamlReader]::Load([System.Xml.XmlNodeReader]::new($template))
$secret = $window.FindName('Secret')
$window.Add_ContentRendered({ [void]$secret.Focus() })
$window.FindName('Apply').Add_Click({
  if ($secret.SecurePassword.Length -gt 0) { $window.DialogResult = $true }
})
if ($window.ShowDialog() -eq $true) {
  [Console]::Out.Write($secret.Password)
}
$secret.Clear()
`

// Linux: no automatic discovery. The operator opts in with a directory path.
// The HTTP caller can only choose an existing profile, never a file path.
async function readProfileKey(profile) {
  const dir = process.env.NARRATOR_KEYS_DIR
  if (!dir || !isAbsolute(dir) || !/^[a-z]+$/.test(profile)) throw Error('No key directory')
  const file = await open(join(dir, profile + '.key'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) ||
        stat.size < 1 || stat.size > 514) throw Error('Invalid key file')
    const key = (await file.readFile('utf8')).trim()
    if (!key) throw Error('Empty key file')
    return key
  } finally {
    await file.close()
  }
}

export async function promptForKey(name, protocol, profile) {
  if (process.platform === 'linux') return readProfileKey(profile)
  if (!['Google Gemini', 'OpenAI', 'DeepSeek', 'Anthropic'].includes(name)) throw Error('Unknown provider')
  if (!/^[A-Za-z ·]{1,42}$/.test(protocol)) throw Error('Unknown protocol')
  const dialog = command.replace('Google Gemini', name + ' / ' + protocol).replace('配置 Gemini API Key', '配置 ' + name + ' API Key')
  const powershell = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  const {stdout} = await run(powershell, ['-NoProfile','-NonInteractive','-STA','-Command', dialog], {
    timeout: 120000, windowsHide: true, maxBuffer: 4096
  })
  return stdout.trim()
}