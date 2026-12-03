# 《1000亿分之一》自动化工程 · 全自动拆包工厂

**领包、拆包、升级接成流水线；鼠标一动，自动化让路。**

[![Test](https://github.com/zongeli65-lang/100bcards-automation-engineering/actions/workflows/test.yml/badge.svg)](https://github.com/zongeli65-lang/100bcards-automation-engineering/actions/workflows/test.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[1000亿分之一](https://100bcards.com/) 的非官方自动化工具。包含自动领取与开包程序、可操作的真实浏览器窗口，以及本机实时查看页。只领取免费资源，默认运行24小时。

## 能做什么

- 读取基础包和货架的刷新倒计时，按最早到期时间唤醒。
- 领取免费卡包、等级宝箱，处理升级确认、动画和多张卡包的后续步骤。
- **保留前世回忆包、同名之缘包**，不填写或提交姓名。
- 接续已有存档，使用专用持久化浏览器配置，不覆盖其他浏览器存档。
- 显示真实 Chromium/Chrome 游戏窗口；手动操作时让出控制，空闲90秒后恢复自动化。
- 提供仅本机可访问的实时画面和按需图鉴统计。日志不保存卡片结果。

## 快速开始

需要 Node.js 20 或更新版本。

```sh
git clone https://github.com/zongeli65-lang/100bcards-automation-engineering.git
cd 100bcards-automation-engineering
npm ci
npx playwright install chromium
cp config.example.json config.json
```

先准备自己的游戏存档。可以在已有游戏页面的开发者工具中，找到 Application → Local Storage → `https://100bcards.com`，将 `human-archive-pixel-2` 的完整值保存为本机 `save.private.json`。

也可在关闭源浏览器后，从其 Local Storage LevelDB 目录导出这个游戏键：

```sh
npm run export-save -- "/path/to/Local Storage/leveldb" save.private.json
```

导入并启动：

```sh
npm run import-save -- ./save.private.json
npm start
```

导入只写入本项目专用浏览器配置，已有不同存档时会拒绝覆盖。未导入存档时，程序拒绝自动开新档。存档、浏览器配置和运行数据都保存在本机，不随仓库发布。

## 两种页面，分别使用

**真正玩游戏：使用程序打开的 Chromium/Chrome 窗口。** 这个窗口可以直接点击、滚动、拖动；有界面模式启动时先留出90秒供手动查看。鼠标或键盘操作会延长让出时间。

**观察后台：使用 `data/runtime/view.json` 中的本机地址。** 它提供实时画面、图鉴汇总，以及主页/图鉴/市场/奖杯切换按钮。画面是截图流，不能直接点击截图操作游戏。地址仅绑定 `127.0.0.1`，带随机访问令牌。

不同浏览器有独立的本地存储。直接在另一个浏览器打开官网，不会自动继承程序的专用存档。

## 配置和运行状态

复制的 `config.json` 仅在本机使用，配置字段见 [`config.example.json`](config.example.json)。

| 字段 | 含义 |
| --- | --- |
| `runHours` | 首次启动后的运行时长，默认24小时 |
| `cutoffAt` | 可选的 ISO 截止时间；设置后优先于运行时长 |
| `headless` | `false` 显示可操作窗口，`true` 后台运行 |
| `browserExecutable` | 可选的本机 Chrome/Chromium 可执行文件路径 |
| `windowPlacement` | `right` 将真实浏览器放到屏幕右侧 |
| `manualIdleMs` | 手动操作后的让出时间 |
| `protectedTypes` | 额外保留的卡包类型；两种姓名包始终保留 |
| `dataDirectory` | 独立数据目录，默认 `./data` |

环境变量 `CARDS_AUTO_CONFIG`、`CARDS_AUTO_DATA_DIR`、`CARDS_AUTO_BROWSER_EXECUTABLE` 可指定配置文件、数据目录和浏览器路径。

- `data/profile/`：程序的游戏存档所在浏览器配置。
- `data/runtime/status.json`：心跳、当前状态、下一次唤醒、保护检查及错误。
- `data/runtime/run.json`：本次运行的截止时间；进程重启不会重新计时24小时。

```sh
node worker.cjs --status
npm test
```

前台运行时按 `Ctrl+C` 停止。需要新的一轮运行时，先停止程序，再移除 `data/runtime/run.json`；浏览器存档无需删除。主机需要保持运行。

## macOS 后台托管

```sh
npm run service -- install
npm run service -- status
npm run service -- stop
```

服务使用 launchd，异常退出后重启，并在运行期间防止空闲休眠。`remove` 会删除服务注册，保留游戏数据。若后台无法读取受保护目录，可将仓库放到 `~/.local/share/100bcards-automation-engineering` 后重新安装服务。

## 源码

| 文件 | 用途 |
| --- | --- |
| [`worker.cjs`](worker.cjs) | 自动领取、开包、倒计时调度、手动让出 |
| [`live-view.cjs`](live-view.cjs) | 本机实时画面、只读统计、视图切换 |
| [`lib/config.cjs`](lib/config.cjs) | 可移植配置和数据路径 |
| [`import-save.cjs`](import-save.cjs) / [`extract-save.cjs`](extract-save.cjs) | 存档接续工具 |
| [`service-macos.cjs`](service-macos.cjs) | macOS 后台服务管理 |
| [`test.cjs`](test.cjs) | 姓名包保护、时间边界、编码和本机查看接口检查 |

本工具依赖游戏官网的页面结构和存档格式，网站更新后可能需要适配。仓库不包含游戏源码、人物数据、图片或任何玩家存档。

## 许可

本项目代码使用 [MIT License](LICENSE)。游戏及其数据、素材的版权范围见 [NOTICE](NOTICE)。
