---
name: recordly-install-permissions
description: Recordly Duo 项目安装、替换、重签名或回退 macOS 试用包时必须执行的权限迁移与实际录屏验收；也用于权限开关已开启但应用反复要求授权的故障。
---

# Recordly Duo 换包与权限验收

目标是让固定入口的新版实际能录屏。安装成功、签名通过、进程存在、系统设置开关开启都不能单独证明交付完成。不要等用户再次提醒权限残留。

## 固定边界

- 项目根目录 `/Users/jessie/ai/codex拆解/final-post/双人版recordly`。
- 唯一正常启动入口为根目录下 `试用版/Recordly Duo.app`，预期 bundle ID 为 `dev.recordly.duo`；每次从 Info.plist 读取并核对，不能仅凭应用名称判断。
- 旧包移入 `试用版/备份/`，外层改为 `.app.disabled`，内部 `Contents` 改为 `Contents.disabled`。候选包在安装前也保持禁用，避免同名副本被系统登记。
- 不强退正在录制、导出或有未保存工作的应用，不清空全系统授权，不直接改 TCC 数据库，不替用户授予隐私权限。
- 用户已授权安装、修复或回退时，继续执行必要的退出、备份、定向清理和重启；不要重复询问已授权事项。系统授权本身需要用户操作时，明确说明具体操作和原因。

## 每次换包的必经流程

1. 安装前检查实际运行路径和录制、导出状态；保留可回退旧包。记录新旧版本、ASAR SHA256、bundle ID 和 `codesign -d -r-` 的 designated requirement。核验候选包 `codesign --verify --deep --strict`。
2. 正常退出应用，再替换固定入口并禁用旧包。核验实际安装内容与候选一致。
3. **首次启动新版前处理权限迁移。** 本项目临时签名的 requirement 包含 cdhash；若新旧 requirement 不同，旧录屏和辅助功能授权可能仍显示开启却拒绝新版。对本应用定向重置 ScreenCapture 和 Accessibility，记录每条命令的成功或失败。若 requirement 未变，不无条件清空正常授权；出现拒绝时按下节定位。缺少旧签名记录时，从禁用备份检查旧可执行文件或核对系统拒绝日志，不能跳过检查。
4. 只用固定入口正常启动，核对实际进程路径。让用户在 macOS 提示/系统设置中重新允许录屏与辅助功能；按系统要求退出并重新打开。摄像头和麦克风也要核对实际可用，只有其拒绝证据指向失效授权时才定向重置对应服务。
5. **正常应用内验收。** 确认不再循环请求权限，能枚举并选择屏幕/窗口、出现实时画面、开始和停止短录并回看有效画面；核对光标/辅助功能和所需音视频输入。不能用另一个诊断程序获权来代替这个应用的验收。不要把用户长项目作为权限试验素材。
6. 在项目 `验证/` 写安装与权限记录，包含签名、哈希、固定进程路径、重置结果、用户授权状态、实际短录证据及未完成项。更新相关交付文档。未完成用户授权或实际录屏验收时，只能报告“已安装，权限/录屏验收待完成”，不能说“可以正常用了”。

## 定向诊断与修复

已知真实故障日志是 `Failed to match existing code requirement for subject dev.recordly.duo`，涉及 `kTCCServiceScreenCapture` 和 `kTCCServiceAccessibility`。新旧 cdhash 不同导致设置开关与实际授权脱节；重复打开设置或只重启应用不能清理旧 requirement。

```sh
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' '试用版/Recordly Duo.app/Contents/Info.plist'
codesign -d -r- '试用版/Recordly Duo.app'
/usr/bin/log show --last 15m --style compact --predicate 'process == "tccd" AND eventMessage CONTAINS "dev.recordly.duo"'
```

确认退出且匹配上述迁移条件或拒绝证据后，逐条执行并检查返回值；失败就处理失败，不能继续宣称清理成功。

```sh
tccutil reset ScreenCapture dev.recordly.duo
tccutil reset Accessibility dev.recordly.duo
open '试用版/Recordly Duo.app'
```

重置意味着删除旧决定、重新请求，不代表已经获权。不要使用 `tccutil reset All`，不要重置其他应用，也不要为了绕过提示降低系统安全设置。

## 防止再次遗漏

修改或生成安装脚本时，将“对比 requirement → 必要时定向重置 → 正常启动 → 待授权/实际验收状态”纳入流程。自动部分失败必须显式报错；脚本不能把 `open` 成功当作权限验收成功。稳定签名身份若将来可用可减少迁移，但不能以未来方案替代当前验收。

本次反例见根目录 `验证/2026-12-16-长视频导出加速/权限修复记录.md`；历史同类证据见 `验证/2026-11-27-邀请备用线路/验证.md`。
