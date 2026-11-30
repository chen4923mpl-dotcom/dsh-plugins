# dsh-plugin-proxy-toggle — DeepSeek Harness 代理开关

给 DeepSeek Harness（dsh）桌面端加一个**运行时代理开关**：在插件配置页里打开，dsh 的全部出站请求（包括模型对话流量）就走你指定的代理；关掉就直连。不用改启动器、不用重启软件。

## 行为

- **默认关闭 = 直连。** 刚装好时什么都不改变。
- 打开开关后，新发起的请求走 `proxyUrl` 指定的代理；已经在进行的请求不受影响。
- 开关状态保存在当前配置档（profile）里，下次启动仍然生效。
- 只支持 `http://` / `https://` 代理地址（例如本机 v2rayN 的混合端口 `http://127.0.0.1:10808`）；SOCKS 地址不支持，填了会被拒绝并在日志里提示。
- 本机回环地址（127.0.0.1、localhost 等）永远直连，不会绕进代理。

## 安装（图形界面，不用命令行）

任选一种：

1. **从 Git 仓库安装**：打开 dsh → 左侧栏「插件」→ 右上角「Add plugin」旁的小箭头 →「安装第三方插件」→ 填仓库地址并指定子目录：
   `git+https://github.com/chen4923mpl-dotcom/dsh-plugins.git#path:proxy-toggle`
   （也可以先点开仓库的某次提交，把地址固定到提交：`...git#<40 位 commit>#path:proxy-toggle`。）
2. **从「发现」页安装**：左侧栏「插件」→「发现」标签 → 管理索引源，添加本仓库的 `index.json` 地址（仓库根目录），之后就能在列表里点「安装」。
3. **从本地目录安装**：把本仓库克隆/下载到本地后，同样走「安装第三方插件」，选本地目录 `proxy-toggle` 文件夹。

装好后在「插件」页的「已安装」列表里能看到 **dsh-plugin-proxy-toggle**，把它启用。

## 使用

1. 在「插件」页点开 **dsh-plugin-proxy-toggle** 的配置页。
2. `enabled` 开关：开 = 走代理，关 = 直连。切换后对新请求立即生效（后台切换约需一瞬），不用重启。
3. `proxyUrl`：代理地址，默认 `http://127.0.0.1:10808`。用别的代理软件/端口时改这里（注意：走代理前要先确保代理软件本身开着）。

## 卸载

「插件」页里先把该插件关掉（关掉即恢复直连），再点卸载并确认。卸载不影响任何会话数据。

## 原理（给好奇的人）

dsh 启动时已经把「启动环境里的代理设置」装成了进程级出站策略（undici 全局 dispatcher）。本插件在加载时用自己的配置重新解析并安装一份策略，盖过启动时的那份；配置变化时 Cordis 会重启本插件的 fiber，旧策略被还原、新策略生效。关闭开关时装的是显式直连策略，所以「关」就是直连，与启动环境无关。

## 开发

源码在 `src/index.ts`（Cordis function plugin：`name` / `Config` / `apply`）。`lib/` 是构建产物并随仓库提交（Git 安装不会跑构建）。在本仓库的 deepseek-harness 源码树旁重新构建：

```sh
# 需要 deepseek-harness 仓库位于 ../deepseek-harness（仅类型解析用）
node ../deepseek-harness/node_modules/.bin/tsc -p tsconfig.build.json
mv lib/index.d.ts lib/types/index.d.ts
```
