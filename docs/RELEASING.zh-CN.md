# 发布流程

## 固定约定

- 仓库：`ethan-yangcheng/decaid-timemore-esp`。
- 插件 ID：`timemore-esp.reaplugin`，更新时不得改变。
- 主分支：`main`。
- Release 标签：`vX.Y.Z`，与 manifest 的 `X.Y.Z` 精确对应。
- 一个 Release 恰好一个安装 ZIP；可附 `.sha256` 校验文件。
- ZIP 顶层恰好一个 `timemore-esp.reaplugin/` 目录，包含 manifest.json、plugin.js。
- 普通 Release 并设为 Latest，供 Decaid GitHub Release 来源解析。
  不用 draft/prerelease 作为正常安装入口；测试边界在说明中明确列出。
- 已发布的版本不覆盖资产、不移动标签；修复递增版本另发 Release。

## 发布前

1. 修改代码，更新 manifest 版本，以及状态接口中的版本、安装说明。
2. 新增 `docs/releases/vX.Y.Z.md`，写清变化、验证证据和实机验证边界。
3. 执行：

   ```sh
   node --check timemore-esp.reaplugin/plugin.js
   node --test test/*.test.mjs
   python3 scripts/package.py
   git diff --check
   ```

4. 检查 ZIP 结构与 manifest，核对安装包 SHA256。脚本固定 ZIP 时间戳和文件权限，
   相同来源在本地和 CI 的构建结果应相同。
5. 提交、推送 main，等待测试通过。

## 标准 CI 发布

当前 GitHub CLI 凭据不具备 `workflow` scope，首次发布采用下述手动发布流程。
工作流模板保存在 `docs/workflows/release.yml`，尚未启用；它不是已执行的 CI 记录。
获得合适权限后将该模板放入 `.github/workflows/release.yml`，提交并推送，
再使用下面的自动标签发布流程。

```sh
git tag -a vX.Y.Z -m 'Release vX.Y.Z'
git push origin vX.Y.Z
```

工作流启用后，GitHub Actions 执行测试、版本标签核对、打包、上传构建产物，然后使用仓库级
`GITHUB_TOKEN` 创建 Latest Release。Release 说明取自对应版本的 Markdown 文件。
日常测试 job 只读；只有发布 job 有 contents:write 权限，不在代码内保存个人 token。

确认 Action 成功后，通过 Releases API 再核对 `draft=false`、`prerelease=false`、
标签和资产；下载发布 ZIP，对照本地 SHA256 并复核包结构。

## 受限凭据下的手动发布

若当前凭据不能上传 workflow，而用户已授权发布，可使用相同源代码、测试和
可复现打包流程发布；发布说明必须如实注明此次是否实际执行了 GitHub Actions。
推送源码和不可变标签后，以已测试的安装 ZIP 和校验文件创建普通 Latest Release：

```sh
gh release create vX.Y.Z dist/* --verify-tag --latest \
  --title 'vX.Y.Z · 泰摩 ESP 秤插件' \
  --notes-file docs/releases/vX.Y.Z.md
```

不得在没有 CI 运行记录时声称“CI 已通过”。这项备用流程不是跳过测试或包校验。
应在获得合适权限后补齐工作流，保持版本与文档一致。

## 发布后验收

从 `releases/latest` 下载资产，验证 SHA256、ZIP 顶层及 manifest ID/version。
再按安装指南从 Decaid 的 GitHub Release 来源安装。Android 与两套皮肤的实机
验收结果单独登记，不把 Node 回放结果改写成实机结论。
