# 泰摩 BLACK MIRROR ESP / TES015 的 Decaid 插件

版本：0.1.0，首个 GitHub Release，待 Android 实机验收。

仓库：https://github.com/ethan-yangcheng/decaid-timemore-esp

发布：https://github.com/ethan-yangcheng/decaid-timemore-esp/releases/latest

完整安装、更新和验收步骤见 [安装指南](docs/INSTALL.zh-CN.md)。

用户安排后续再增加的模式切换、秤面穿透计时启动，记录在
[后续功能清单](docs/ROADMAP.zh-CN.md)，不属于当前版本功能。

这是独立蓝牙秤驱动，不需要修改 Decaid、Streamline 或已有中文版皮肤。
Decaid 负责扫描、连接、连接角色、休眠断开及恢复策略；插件负责 TES015 协议。
不依赖 Mac 上的 Python 采集程序。安装后平板直接连接秤。

## 安装与选择

1. 使用支持 `transport.ble` / `host.devices.bindDriver` 的 Decaid。当前实现以
   Decaid main `ca9c37826ad2a1b42bd0fb4fb490390b4af02d2d` 的官方接口为依据。
   `apiVersion: 1` 本身不能证明某个旧版 Decaid 已具备 BLE 驱动接口。
2. 在 Decaid 原生设置的插件管理中，选择 **Install plugin → GitHub Release**。
3. 仓库输入 `ethan-yangcheng/decaid-timemore-esp`，安装并加载。优先使用此来源，
   以后可检查发布更新。ZIP 安装仍可用，但不追踪 GitHub 更新。
4. 关闭 Mac 采集程序以及其他正在连接秤的 App。开启秤的蓝牙；首次在新设备连接，
   按说明书进入配对状态：侧面拨钮向模式方向保持约 5 秒。不要保持到 10 秒，
   10 秒是恢复出厂设置。普通模式切换只短拨。
5. 在 Decaid 设备管理或皮肤设备面板扫描 `BM-ESP`，选择为萃取秤 / brewing scale。
   连接选择由 Decaid 管理，不在插件里另造自动扫描循环。
6. 先用常规模式验证空秤为零、放杯重量一致、去皮成功，再做下述兼容验收。

包的固定 ID 为 `timemore-esp.reaplugin`；后续更新保留它。发布使用普通 Release，
以便 Decaid 通过 GitHub latest 获取；普通 Release 标识不代表已经通过 Android 验收。
发布须使版本标签与 manifest.version 完全一致，
每个 Release 只放一个 ZIP 资产（校验文件可以另附），ZIP 只含一个顶层插件目录。

## 常规 / 意式计时

插件不自动切换模式、不发送配对清除、恢复出厂或关机指令。连接时只订阅通知、设置
重量单位为克并请求电量，不去皮、不启动或复位计时。模式由你在秤上短拨选择。

插件设置 `timerControl` 有两个值；修改后重新加载插件、重连秤：

| 设置 | 行为 |
| --- | --- |
| `decaid`（默认） | 接受 Decaid 的启动、停止、复位计时指令。兼容标准机器计时流程；蓝牙启动直接启动左侧计时，不启动穿透计时。 |
| `scale` | 三个主程序计时指令均拒绝执行，在秤上手动启动和结束计时，适合使用意式穿透功能。重量、流速和去皮仍有效。 |

Decaid 萃取流程会自动重置、启动秤计时。在 `scale` 设置下，这些操作将报告计时
由秤控制，主程序会记录命令失败；当前 Decaid 源码捕获这些计时错误而不因此中断
萃取。机器自身的萃取时钟仍由机器维护。不要把秤上左侧时间、穿透时间和机器总时间
当成同一个计时值。去皮仍会执行，因此应在机器准备和去皮完成后、实际开泵时手动
启动穿透计时。实际机器预热、去皮时机仍须在 Android 上验收。

## 两套皮肤

- 已维护中文版：`ethan-yangcheng/liquid-aqua-skin` 的 `feat/simplified-chinese`，
  检查时提交为 `7253a45`。
- 官方 Streamline：`decentespresso/streamline-js`。

普通重量、连接状态、流速通过同一标准 `/ws/v1/scale/snapshot` 接口提供。
去皮经标准 `/api/v1/scale/tare`，计时经标准 `/api/v1/scale/timer/...`。
插件发布的是 `weight`、`flow`、`battery`、`timerMs`；Decaid 控制器转换成皮肤消费的
`weightFlow`、`timerValue` 等字段，不是让皮肤直接读取驱动内部字段。
宿主采样时间 token 原样随单次发布传递，不用 JS 当前时间伪装采样时间。

独立穿透时间不是标准 Scale 字段，不会强塞进标准 WebSocket。
本版本不改两套皮肤的主界面；它们不会自动多出一个穿透计时数字。
在插件“打开”页面查看扩展数据和最近 100 条秤端记录：

`http://<平板IP>:8080/api/v1/plugins/timemore-esp.reaplugin/ui`

原始 JSON：

`http://<平板IP>:8080/api/v1/plugins/timemore-esp.reaplugin/status`

记录在已验证的意式结束状态保存，自动清零不删除；它们是独立秤端记录，
`shotId` 为 null，**没有声称已经关联到 Decaid 萃取记录**。持久化要求宿主支持
storage protocol 2；如不支持或保存失败，诊断页会显示 `storageError`。
读取历史失败时不会用空历史覆盖已有数据。

刚连接时模式可能显示 unknown：目前仅解析设备主动推送的模式通知，
尚未向硬件验证主动读取模式指令。短拨一次再拨回会更新模式显示。

## 已有证据与验证边界

实物为 `BM-ESP / TES015 / v1.0.2`。官方 TIMEMORE 基本协议和本机采集相互核对。
Mac 上已验证连接、实时正负重量、去皮、启动/停止/复位计时和重新连接。
采集脚本保存了 6,626 条真实通知，包含 6 秒穿透、12 秒萃取、63.2g 的完整测试，
随后自动清零，以及常规 / 意式往返切换。

`test/fixtures/tes015-v1.0.2.json` 只含通知字节和时间，不含设备标识或账户。
JS 驱动回放全部数据，覆盖粘包、分包、CRC 错误恢复、负重量、样本 token 单次使用、
模式识别、双计时结束保存、重置后保留历史、重连后的旧回调隔离、四设备独立状态、
连接失败/静默、手动计时策略和只读诊断接口。
另外执行两套皮肤真实消费回调的隔离测试；不是只验证自己重写的消费代码。

**尚未做：** 将本插件放入 Android 的 Decaid 实际运行，真实 BLE 恢复和休眠唤醒，
真实机器按目标重量停止、两套完整皮肤端到端流程。本机没有 Flutter SDK，
没有运行 Decaid Dart/Flutter 测试；Node 测试不替代宿主或 Android 验收。

Android 验收请在两套皮肤分别完成：

1. 扫描并选为萃取秤，0g、负重、放杯重量与秤面一致。
2. 去皮，换皮肤后仍使用同一秤；原始重量没有额外倍率。
3. 默认 `decaid` 设置启动/停止/复位计时；目标重量停止首次需看守实测。
4. `scale` 设置，机器准备完成后手动开始穿透计时；6s/12s 一类试验与诊断历史一致。
5. 秤先开/后开、断线重连、机器休眠唤醒，错误与恢复均由 Decaid 正常处理。
6. 自动清零、重载插件后，已完成的秤端记录仍能读取。

对通知静默采用暂定 3 秒截止；正常采集约 10Hz。超时只向宿主报告断开，
由 Decaid 决定恢复，不在插件中自行抢占秤。CRC 严格按本机固件验证，
其他型号或固件需单独验证，不匹配 Dot 和匿名 FFF0 设备。

## 开发

```sh
node --test test/*.test.mjs
python3 scripts/package.py
```

无运行时 npm 依赖，插件文件可直接装入支持 BLE 驱动的 Decaid。
协议来源：TIMEMORE-COFFEE/open-scale-protocol；宿主契约：decentespresso/decaid
的 doc/Plugins.md、PluginScale 与 ScaleController；皮肤摘录来源和 SHA256
在 test/fixtures/skin-consumers.json。没有复制未授权的 Dot 插件源码。
代码及测试以 GPL-3.0-or-later 发布；见 LICENSE。
