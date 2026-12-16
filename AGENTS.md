# 双人版 Recordly：session 入口

开始或恢复开发、同步分支、打包、验收和合并 PR 前，必须先读取共享总记录：

[/Users/jessie/ai/codex拆解/final-post/双人版recordly/AGENTS.md](/Users/jessie/ai/codex拆解/final-post/双人版recordly/AGENTS.md)

该文件统一维护用户确认的范围、两个 session 的 worktree 与分工、已完成证据、验证限制和下一步完成条件；进度更新写回该文件。原本此处的需求、共享方案与分工已迁入总记录。2026-11-18 起，屏幕共享必须进入试用包并验收。

先用 `git status`、当前分支和工作目录确认自己所在 checkout，再按总记录分工执行，保留其他 session 的未提交改动。GitHub PR 状态及构建所含提交以操作前重新核查为准。

若在新机器或云端 checkout 无法访问此本地总记录，先取得该文件内容及最新交接，再继续依赖这些要求的操作；旧版“屏幕共享可省略”不再适用。

## 换包权限验收

安装、替换、重签名、回退 macOS 试用包，或权限已开却反复请求时，必须读取并执行 [recordly-install-permissions](.agents/skills/recordly-install-permissions/SKILL.md)。核对签名变化、定向清理旧授权、正常启动并实际录屏验收；不能用系统开关或进程存在代替验收。
