# Narrator Studio

本机单用户视频解说工作台。用浏览器打开 http://127.0.0.1:17362/ ，可先选择本地演示，编辑合成样片的时间轴，导出 TXT。真实分析须自行配置对应服务的 Key，并逐次确认发送，可能产生费用。浏览器草稿与源视频不会随发行包分发。当前未提供成片渲染、配音或配乐。

## 安装和运行

支持目标为 Ubuntu 24.04 LTS amd64。安装包仅含脚本和静态资源，架构字段是 all。其他系统或 CPU 尚未验证。安装时由 APT 获取 Node.js ≥ 18.19、FFmpeg ≥ 5 和 CA 证书，需要启用 Ubuntu 的 universe 软件源。全程以普通用户运行应用，无后台系统服务。

正式版本在 [Releases](https://github.com/DC1024/narrator-studio/releases) 提供 narrator-studio.deb 与 SHA256SUMS。演练也可从通过的 Actions 运行下载 verified-distribution，解压后在同一目录执行以下命令。

```sh
sha256sum -c SHA256SUMS
sudo apt update
sudo apt install ./narrator-studio.deb
narrator-studio
```

使用 Ctrl+C 停止，使用 `sudo apt remove narrator-studio` 卸载。原生仅监听 127.0.0.1。源码运行可在 Node.js 22 和 FFmpeg 已就绪时执行 `node server.mjs`，Windows 双击 `Start.cmd`。

## Docker

Linux amd64、Docker Engine 28 或更新版本。演练包验证校验和后用 `docker load -i narrator-studio.tar.gz` 载入，运行如下。

```sh
docker run --rm --read-only --cap-drop ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=128m \
  -p 127.0.0.1:17362:17362 narrator-studio:tested
```

正式发布后，以实际版本替换下方占位符，在有权拉取时执行，再用对应镜像名替换上面最后一项。GHCR 包可见性独立于仓库，首次发布后需由所有者核对包设置与匿名拉取权限。未提供 latest 标签。

```sh
docker pull ghcr.io/dc1024/narrator-studio:vX.Y.Z
```

容器入口用 `--container` 在容器内监听 0.0.0.0，宿主机仅映射回环地址。浏览器必须使用上面的固定地址，不能使用 localhost 或其他端口。检查 `curl -f http://127.0.0.1:17362/healthz`。不要使用 host 网络、对外暴露、转发或与不可信容器共享网络。Host、Origin 和会话检查不代替账户认证，服务只适用于可信单用户主机。

## 可选的真实连接

默认不加载密钥。Windows 使用本机密码框。Linux 仅在点击载入后读取服务进程的 NARRATOR_KEYS_DIR 所指定的绝对目录下对应文件。目录放在仓库外，权限 0700。每个文件只写一行 Key，归运行进程的用户所有，权限 0600，不支持软链接。用安全的本地编辑器写入，避免把密钥放在命令行、环境变量、Git 或日志里。

| 文件 | 协议及服务商 |
| --- | --- |
| generate.key | Gemini generateContent |
| gemini.key | Gemini Interactions |
| openai.key | OpenAI Responses |
| chat.key | OpenAI Chat Completions |
| deepseek.key | DeepSeek Chat Completions |
| anthropic.key | Anthropic Messages |

原生可执行 `NARRATOR_KEYS_DIR="$HOME/.config/narrator-keys" narrator-studio`。Linux Docker 在镜像名前追加以下参数，使用密钥文件所有者的普通用户 ID，并只挂载需要的专用目录。

```sh
--user "$(id -u):$(id -g)" --mount "type=bind,src=$HOME/.config/narrator-keys,dst=/run/narrator-keys,readonly" -e NARRATOR_KEYS_DIR=/run/narrator-keys
```

清除配置会移除内存中的连接，保留磁盘文件。A 发送完整原视频，B 只发送本机提取的时间码图片及可选转录。仅在服务支持的地区和授权范围内使用。离线演示不接入供应商。

## 构建与发布

- Ubuntu amd64 上安装 dpkg、Docker 和 Node，使用干净工作树并确保 17362 端口空闲。执行 `bash packaging/build.sh` 后运行 `bash packaging/verify.sh`。产物在 dist/。本机协议与入口测试需要 Chrome 和 Playwright 1.62.1，执行 `node startup-test.cjs` 与 `node protocol-test.cjs`。
- 分支推送、PR 和手动运行只做检查与演练。验证安装包会从空白 Ubuntu 容器安装并启动，随后用同一个包构建非 root 镜像，从宿主访问端口。模拟测试使用合成样片和临时假密钥。通过后存储 7 天的测试制品。
- 只有原仓库新推送的严格 vX.Y.Z 版本标签，且提交已进入 main 历史，才进入发布任务。建议配置标签保护限制创建和移动权限。发布任务只下载同次运行的已测产物，不检出源码，不使用个人令牌。它先推 GHCR 版本镜像，再创建对应 GitHub Release，附上安装包和校验和。发布失败后先核对远端状态，避免重复发版。
