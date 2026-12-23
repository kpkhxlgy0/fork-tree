# Fork Tree

Codex++ 侧栏的分叉会话树。鼠标悬停或键盘聚焦父会话时，右侧 Pin 按钮前显示展开和折叠箭头。
子会话通过树线和缩进表示层级，移开鼠标后标题区恢复原有宽度。
不会修改会话标题、Pin、项目、Group、归档状态或原始排序数据。

## 排列规则

- 只在同一原生列表和相同置顶区域内，按 Codex 的 `forkedFromId` 连接父子。改名后关系仍然保留。
- 只置顶父项或子项、把其中一项移进或移出分组时，两个列表独立显示。
  折叠父项不会隐藏另一个列表里的行。两个会话再次出现在同一列表时，自动恢复树形排列。
- 支持多级折叠。折叠状态按主机和会话保存在本机。切换到隐藏的会话时展开其祖先。
- 原会话被归档、被筛选或尚未通过“显示更多”加载时，当前分叉可以独立访问。不会额外拉取列表页。
- 同名、带数字后缀的普通会话不会被当成 Fork。子代理和附属侧聊不参与归组。
- 通过 CSS 排列原生行。在支持 `reading-flow` 的客户端，Tab 焦点跟随视觉顺序。
  Codex 专用的会话切换快捷键和拖放仍由客户端处理，可能沿用原生列表顺序。

## 从 Tweak Store 安装

在 [Codex++](https://github.com/kpkhxlgy0/codex-plusplus) 1.0.17 或更高版本中，
打开 **Settings → Codex++ → Tweak Store**，搜索 **Fork Tree** 并选择 **Install**。
在同一列表中打开有分叉的会话，将鼠标移到父会话行，点击 Pin 左侧的箭头即可折叠或展开。

## Windows 本地开发

在已安装 Codex++ 的 Windows 上，在本目录运行以下命令。安装时链接到本目录，保留此目录即可。
更新由 Codex++ 的 Tweak 热加载处理。

```powershell
pwsh -NoProfile -File .\Inject-CodexPlusPlus.ps1
pwsh -NoProfile -File .\Uninject-CodexPlusPlus.ps1
```

两个命令都支持 `-CheckOnly`。卸载只移除指向本目录的开发链接，不删除项目文件。
使用相邻的 Codex++ 源码目录时，也可用 `npm run install:local` 建立开发链接。

## 运行与验证

主进程通过当前窗口对应的本地或远程连接读取已加载行的会话元数据，使用 `includeTurns: false`。
仅向侧栏返回父会话 ID。并发上限为 3，成功结果在内存中复用，无后台轮询。连接暂不可用时保留原生行。
不依赖本地会话数据库或日志目录，运行时不需要安装 npm 依赖。

在本目录运行 `npm ci`、`npm test` 和 `npm run validate`。校验脚本使用相邻的
`../codex-plusplus` 仓库。当前适配 Codex++ 1.0.17，侧栏标记和主机接口可能随 Codex 升级变化。
