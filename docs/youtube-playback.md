# YouTube 播放

播放页和导图弹窗共用 `YouTubePlayerPanel`。打开视频默认先解析，已有播放源会直接进入媒体检查。可以在「播放诊断与设置」中关闭「默认解析播放」，下次打开时使用 YouTube 嵌入页。

## 默认播放流程

1. 用本机 yt-dlp 获取媒体地址。显式配置了 NewPipe 辅助进程时沿用该配置。
2. 通过应用的本地代理请求媒体的前 4096 字节。分离流要同时检查视频和音频。遇到超时、过期或 403，自动刷新一次。媒体检查失败后优先尝试分离流。
3. 兼容的 MP4 交给 HTML5。分离流及其他格式交给 Windows 内嵌 libmpv。HTML5 读取失败也会尝试 libmpv。内嵌解码器使用软件画布，画面最大 1280 × 720，暂停、跳转、音量和倍速共用播放页控制接口。
4. 本地解析工具缺失或播放失败时，自动尝试 Shaka。YouTube 明确要求登录或真人验证时停止自动重试。点击「在 YouTube 验证」会带上当前进度。普通重试使用匿名解析，用户主动选择浏览器会话后才会读取该会话。
5. 在播放页的「设置」中查看播放流程、音视频检查结果、最近一次失败和可用组件。失败提示里的「查看诊断」也可以展开右栏。
6. 需要在独立窗口播放时，在「切换播放方式」选择「外部 MPV / ffplay」。程序会检查实际启动的后端、播放信号、异常退出和超时。外部窗口的进度和控制独立于主页面。

## 内置播放器

YouTube.js 取得播放信息，Shaka 负责 DASH、HLS 或 SABR。可直接访问的 DASH 地址及 HLS 清单会先做媒体检查。SABR 在加载播放流时验证，面板用横线标注没有单独探测的项目。视频出现首帧后才记录进度。

## 本地媒体代理

WebView 对跨域请求强制 CORS，也不能设置 YouTube 要求的 Origin 和 Referer。Seamind 在 `127.0.0.1` 的随机端口上启动一个代理（第一次播放时才启动），页面通过它访问 YouTube：

- 每次启动生成随机令牌，请求必须带 `x-seamind-token`，并校验 `Host` 和 `Origin`，其他网页即使知道端口也用不了。
- 只转发到 `youtube.com`、`googlevideo.com`、`ytimg.com` 的 HTTPS 地址；重定向的每一跳都重新检查。
- 只转发白名单里的请求头；Cookie 和 Authorization 不会发给 YouTube，响应里的 Set-Cookie 也不会回到页面。请求体最大 1 MB。
- 响应按流转发，支持 Range，所以拖动进度不需要等整段下载。

## 网络慢或延迟高时

经过代理或 VPN 的链路上，每建立一个新连接都要付出约一秒的 TLS 握手，而播放器的分片只有几十到几百 KB，所以小请求的速度远低于大文件下载的速度。Seamind 做了几件事来缓解：

- 内置播放器从较低画质起播，再根据实测带宽上升，而不是相信浏览器给出的乐观估计；播放中画质可能先低后高，这是预期行为。
- googlevideo 经常把请求重定向到另一个节点（出口 IP 与解析时不一致时，会带 `cms_redirect` 和 `ipbypass` 重新签名），并且那个重定向会关闭连接。本地代理记住每个地址的最终位置（15 分钟），之后的请求直接访问最终节点；记住的节点失效时会自动忘掉并回到原始地址重试。
- 代理到 YouTube 的空闲连接保留 90 秒，并开启 TCP keep-alive，让一个节点上的连续请求复用同一条连接。

可以用 `cargo test --lib live_throughput -- --ignored --nocapture` 量一下当前链路的单流速度和重定向的代价。

## 失败时怎么看

窗口会把失败分成以下几类，并给出对应的提示：

| 类型 | 含义 |
| --- | --- |
| 机器人验证 | YouTube 对当前出口 IP 和这个视频要求验证。**这是按视频动态判定的**：同一个出口上，有的视频可以播放，有的不行。 |
| 年龄限制、会员专享、私享、地区不可用、找不到、直播未开始 | 所有客户端都会得到同样的结果，不会再尝试其他客户端。 |
| 网络 | 到本地代理或 YouTube 的连接失败。 |
| 播放地址被拒绝（403） | 地址过期，或者解析和取流走了不同的网络出口。直链绑定的是解析时的出口 IP，多出口或轮换节点的代理会导致这个问题，请固定一个节点。 |

“播放诊断与设置”里的“测试连通性”分层检查：内嵌播放器自己的网络、应用后端到 YouTube、应用后端到视频服务器、解析当前视频。当前视频解析失败时还会解析一个参考视频，如果参考视频可以解析，说明连接正常，只是这个视频被限制了。

## 设置和环境变量

- **代理**：诊断面板里的代理地址（`http`、`https`、`socks5`、`socks5h`，不含账号密码）同时用于内置播放器、yt-dlp、mpv 和 ffplay（后两者只支持 HTTP 代理）。YouTube 内嵌播放器使用 WebView2 的网络，保存后需要重启应用才会带上这个代理。留空则使用系统网络；TUN 模式的代理工具不需要设置。设置保存在 `%LOCALAPPDATA%\Seamind\youtube-settings.json`。
- **yt-dlp**：诊断面板的“安装 / 更新 yt-dlp”会从 GitHub 发布页下载官方 `yt-dlp.exe`，用同一发布页的 `SHA2-256SUMS` 校验，验证能运行后保存到 `%LOCALAPPDATA%\Seamind\tools`。该校验只能发现下载损坏，不能证明发布者身份。查找顺序：`SEAMIND_YT_DLP_PATH`、应用目录的 `tools\yt-dlp.exe`、`%LOCALAPPDATA%\Seamind\tools\yt-dlp.exe`、桌面上的 yt-dlp 源码、系统 PATH。官方可执行文件自带 JavaScript 挑战求解组件，但仍需要系统里有 Node.js（`--js-runtimes node`）。桌面上的源码版没有 `yt-dlp-ejs`。在开发机上对同一个视频实测：官方版约 8 秒得到可直接播放的 MP4，源码版用了约 15 秒，并且只得到需要 mpv 的分离流（网络波动也会影响耗时，仅供参考）。
- **Windows x64 可选运行时**。从仓库根目录执行 `.\apps\desktop\scripts\install-mpv.ps1`。脚本校验下载包的 SHA-256，将 libmpv 和 MPV 安装到 `%LOCALAPPDATA%\Seamind\tools\mpv`。重启后在诊断面板确认检测结果。也可以用 `SEAMIND_LIBMPV_PATH` 指定 libmpv 2 DLL 绝对路径，或用 `SEAMIND_MPV_PATH` 指定外部程序。外部程序依次检查环境变量、用户工具目录和 PATH。仓库不包含运行时二进制文件。
- **浏览器会话**：YouTube 要求登录或真人验证时，可以让 yt-dlp 读取浏览器的 Cookie 重试。Firefox 最可靠；Chrome 127 之后和 Edge 在 Windows 上的 Cookie 通常无法被读取。Seamind 不保存也不外传 Cookie。
- **解析时限**：yt-dlp 最长 60 秒，超时或关闭播放窗口时会终止 yt-dlp 及它启动的所有子进程（Windows 作业对象）。同一个视频的解析结果会缓存到播放地址过期前，外部播放会重新检查缓存里的音视频流。

## 可选的 NewPipe 解析器

NewPipe Extractor 按 GPL-3.0-or-later 发布，因此 Seamind 不链接或打包该代码。设置 `SEAMIND_NEWPIPE_BRIDGE` 指向独立的辅助进程后，Seamind 会在 yt-dlp 之前调用它；**未设置时不会使用，也不再自动查找桌面上的脚本**。开发桥接脚本需要 JDK 21+ 和 NewPipe 仓库，首次运行会用 Gradle 编译，还可能弹出 YouTube 验证窗口，所以时限是 120 秒。只接受 HTTPS `googlevideo.com` 媒体地址。若要分发 NewPipe 辅助程序，需单独处理 GPL 源码、许可证和第三方依赖告知；跨进程设计本身不替代分发许可审查。

## 开发与测试

- 在 `apps/desktop/src-tauri` 下执行 `cargo test --lib embedded_frames_and_controls -- --ignored`，使用本地测试图和独立正弦音轨验证 Windows 内嵌播放器。
- 在 PowerShell 中将 `$env:SEAMIND_TEST_PUBLIC_ID` 设为允许测试的公开视频 ID，然后执行 `cargo test --lib public_youtube_to_libmpv -- --ignored --nocapture`。设置 `$env:SEAMIND_TEST_SPLIT='1'` 可以测试优先分离流。该测试匿名联网，遇到服务端要求验证时会报告失败。测试使用空音频输出设备，仅检查音频解码。


- Rust：`cargo test --lib`。联网测试默认忽略，`cargo test --lib live_ -- --ignored` 会向 YouTube 请求一个公开视频，经本地代理取一段媒体数据。把抓取到的播放器脚本放进 JSON（`{"script", "expected"}`）并设置 `SEAMIND_PLAYER_FIXTURE`，可以用 `cargo test --lib evaluates_a_real_player_fixture -- --ignored` 检查 QuickJS 对真实脚本的结果。
- 前端：在 `apps/desktop` 下运行 `vitest --run test/`。
- 端到端：构建带内嵌前端的调试版，设置 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`、`WEBVIEW2_USER_DATA_FOLDER=<临时目录>` 和 `SEAMIND_YT_PROXY_ALLOW_LOOPBACK=1`，在页面里执行 `localStorage.setItem('seamind.debug.youtube', '1')` 后刷新，就会出现 `window.__seamindYouTube.open(...)`，可以直接打开指定视频，或者传入本地 DASH 清单验证代理、Shaka 和 MSE。回环上游只在调试构建里生效。
