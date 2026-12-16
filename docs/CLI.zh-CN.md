# 命令行增加缩放与导出

CLI 复用 Recordly Duo 的工程格式和应用导出器。需要 Node.js 20 或更新版本。项目读写不需要打开软件；导出需要 macOS 图形会话和固定试用包。

## 给录好的视频增加缩放

在源码目录运行以下命令。已有 `.recordly` 工程时，跳过 `create`。

```sh
npm run cli -- create /绝对路径/录屏.mp4 --output /绝对路径/原始.recordly
npm run cli -- zoom add /绝对路径/原始.recordly \
  --start 3 --end 7 --scale 2.2 --x 0.7 --y 0.4 --mode manual \
  --id zoom-demo --output /绝对路径/放大版.recordly
npm run cli -- export /绝对路径/放大版.recordly --output /绝对路径/成片.mp4
```

这段缩放在时间线第 3–7 秒放大到 2.2 倍，固定观察画面横向 70%、纵向 40% 的位置。过渡动画使用工程中的现有设置。输出工程可以在软件中继续编辑。

双人录制请优先使用软件保存的 `.recordly` 工程。`create` 只引用传入的视频，不会从旁边的文件自动拼装双人摄像头、独立声音和断线片段。修改已有工程会保留这些轨道与其他未修改字段。修改后的工程清空撤销历史，原工程保持不变。

## 缩放参数

| 参数 | 含义 |
| --- | --- |
| `--start`、`--end` | 编辑时间线上的秒数；内部四舍五入为毫秒；结束必须晚于开始 |
| `--scale` | 1.25、1.5、1.8、2.2、3.5、5，默认 1.8 |
| `--x`、`--y` | 裁剪后画面的归一化焦点，范围 0–1；左上角是 0,0；默认 0.5,0.5 |
| `--mode auto` | 默认值，与界面“增加缩放”一致；有可用光标数据时跟随光标 |
| `--mode manual` | 固定焦点，不随光标移动 |
| `--id` | 可选唯一标识，省略时自动生成 |
| `--output` | 新工程路径，必须以 `.recordly` 结尾 |

`auto` 不会为普通 MP4 推断光标轨迹。轨迹由原录制文件关联的光标数据提供。没有轨迹时使用给定焦点。

新增缩放不会覆盖已有缩放。与已有缩放重叠、批量项目互相重叠、重复 ID 都会报错。工程已有明确的片段范围时，缩放必须位于一个片段内。没有片段范围的工程不检查视频总时长，请使用实际视频内的时间。

列出和删除缩放：

```sh
npm run cli -- zoom list /绝对路径/放大版.recordly
npm run cli -- zoom remove /绝对路径/放大版.recordly \
  --id zoom-demo --output /绝对路径/移除版.recordly
```

批量增加缩放时，将以下内容保存为 `zooms.json`。它使用秒数，与 `zoom add` 参数一致。

```json
[
  {"id":"zoom-1","start":2,"end":5,"scale":1.8,"mode":"auto"},
  {"id":"zoom-2","start":8,"end":12,"scale":3.5,"x":0.65,"y":0.4,"mode":"manual"}
]
```

```sh
npm run cli -- zoom batch /绝对路径/原始.recordly \
  --file zooms.json --output /绝对路径/批量缩放.recordly
```

## 修改其他编辑设置

`inspect` 输出完整工程和本版支持的编辑字段。

```sh
npm run cli -- inspect /绝对路径/原始.recordly
npm run cli -- edit /绝对路径/原始.recordly \
  --patch editor.json --output /绝对路径/修改版.recordly
```

`editor.json` 直接包含 `editor` 内的字段，不再包一层 `editor`。对象逐项合并，数组整体替换。未提供的设置保持原值。未知字段或越界参数报错，不会静默忽略。

```json
{
  "trimRegions": [{"id":"cut-intro","startMs":0,"endMs":1500}],
  "speedRegions": [{"id":"speed-1","startMs":5000,"endMs":8000,"speed":1.5}],
  "webcam": {"mirror":false,"width":25,"height":25},
  "showCursor":true,
  "borderRadius":12,
  "padding":20
}
```

这里的 `startMs`、`endMs` 使用毫秒。`trimRegions` 指删除的区间，不是保留的区间。`speedRegions` 支持 0.25、0.5、0.75、1.25、1.5、1.75、2 倍。`zoomRegions` 使用应用原生格式，其中 `depth` 1–6 对应上述六档倍率；日常增加缩放请使用 `zoom add` 或 `zoom batch`。

可编辑字段包括缩放、删除区间、变速、片段、声音区间、主持人和嘉宾人像、源音轨音量、背景、画幅、边距、裁切、圆角、阴影、背景模糊、缩放模糊及光标显示。详细字段以 `inspect` 的 `cli.supportedEditorFields` 和应用工程格式为准。音频数组整体替换，修改前先读取完整数组，以免漏掉其他嘉宾片段。

工程和补丁中的相对媒体路径都按输入工程所在目录解析，保存为绝对路径。移动工程文件不会使这些已解析的引用改指另一目录。素材本身不会复制。

## 导出设置与执行结果

```sh
npm run cli -- export /绝对路径/放大版.recordly \
  --output /绝对路径/成片.mp4 --quality good --fps 30 --timeout 600
```

- `--quality` 支持 `medium`、`good`、`high`、`source`，默认 `good`。
- `--fps` 支持 24、30、60，默认 30。
- `--timeout` 使用秒，默认 600，范围 1–86400。
- `--encoding-mode` 支持 `quality`、`balanced`、`fast`；省略时沿用应用默认。它与 `--quality` 的输出质量/尺寸档位是不同设置。
- `--backend` 支持 `auto`、`webcodecs`、`breeze`；省略时沿用应用默认。`breeze` 显式启用 modern 原生编码路径，对应本次性能测试的编码配置。它与画面渲染后端是不同设置。
- `--render-backend` 支持 `webgl`、`webgpu`；省略时沿用应用默认。指定的是优先后端，WebGPU 初始化失败时应用会尝试 WebGL；初始化后发生的渲染错误不保证自动重试 WebGL。

保持原分辨率、60 帧和 quality 编码，显式尝试 WebGPU：

```sh
node scripts/recordly-duo.mjs export /绝对路径/工程.recordly \
  --output /绝对路径/成片.mp4 --quality source --fps 60 \
  --encoding-mode quality --render-backend webgpu --backend breeze
```

返回 JSON 的 `exportSettings` 同时列出请求值与实际值。`requestedBackend` 是编码后端请求值，`actualBackend` 来自报告的 `metrics.encodeBackend`（例如 `breeze-native-stream`），缺失时为 `null`。`actualRenderBackend` 来自本次导出报告，若旧包没有报告该字段则为 `null`，不会将请求值冒充实际后端。可用 `--render-backend webgl` 显式选择原渲染路径。WebGPU 是否更快及画面是否一致，需要用目标工程验证。


导出从 `试用版/Recordly Duo.app` 启动独立应用实例。它使用临时用户目录和工程副本，不修改原工程，也不关闭已打开的编辑窗口。导出期间可能出现应用窗口，这不是无图形环境的渲染器。

命令读取应用本次生成的完成报告，并检查 MP4 非空后才返回成功。失败报告、超时、缺失素材和已有输出都返回非零退出码。导出超时不会强制杀掉仍在运行的应用；错误信息保留诊断目录，处理结束后可删除。报告已经成功但实例未及时退出时，返回值会包含仍保留的诊断目录。

所有命令拒绝覆盖已有文件。成功结果写入标准输出，错误 JSON 写入标准错误。`npm run` 会额外打印 npm 的脚本提示；供其他程序读取 JSON 时，直接调用：

```sh
node scripts/recordly-duo.mjs zoom list /绝对路径/放大版.recordly
```

运行自动测试：

```sh
npm run test:cli
```
