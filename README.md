# TIMEMORE ESP for Decaid

Independent TES015 BLE scale plugin. See [中文安装与验证说明](README.zh-CN.md).

Install in Decaid: **Plugins → Install plugin → GitHub Release**, repository:

```text
ethan-yangcheng/decaid-timemore-esp
```

[Latest release](https://github.com/ethan-yangcheng/decaid-timemore-esp/releases/latest)
· [详细安装步骤](docs/INSTALL.zh-CN.md)
· [发布流程](docs/RELEASING.zh-CN.md)

Targets Decaid's standard Scale interface, shared by Streamline and the maintained
Simplified Chinese Liquid Aqua fork. Mode selection remains manual. Penetration
timing and bounded persisted scale-session history have a separate read-only UI.

Version 0.1.0 is ready for Android acceptance testing, not yet hardware-validated
inside Decaid. Offline tests replay 6,626 real TES015 notifications and execute
actual consumer callbacks from both skins. Those tests are not end-to-end Android
or Flutter runtime tests.

```sh
node --test test/*.test.mjs
python3 scripts/package.py
```

License: GPL-3.0-or-later. Protocol reference:
[TIMEMORE](https://github.com/TIMEMORE-COFFEE/open-scale-protocol).
Host contract: [Decaid](https://github.com/decentespresso/decaid/blob/main/doc/Plugins.md).
Consumer excerpts: [Streamline](https://github.com/decentespresso/streamline-js) and
[Chinese Liquid Aqua](https://github.com/ethan-yangcheng/liquid-aqua-skin/tree/feat/simplified-chinese).
