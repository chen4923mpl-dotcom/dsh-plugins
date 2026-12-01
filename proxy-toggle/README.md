# dsh-plugin-proxy-toggle v0.2.0

在 DeepSeek Harness（dsh）插件配置页开启中国大陆分流。dsh 宿主的全局
`fetch` 使用这套规则，包括「发现」页的索引和仓库详情请求。

## 安装与配置

在 dsh 的「插件」页打开「安装第三方插件」，填写
`git+https://github.com/chen4923mpl-dotcom/dsh-plugins.git#path:proxy-toggle`，
或选择本地 `proxy-toggle` 目录。确认当前配置档的已安装 bundle 已启用，
再打开插件配置页里的 `enabled`。配置变化后，新请求使用重新加载的规则。

| 配置项 | 默认值 | 用途 |
| --- | --- | --- |
| `enabled` | `false` | 开启宿主分流。关掉时恢复开启前的 dispatcher 和代理环境。通常即恢复直连。 |
| `proxyUrl` | `http://127.0.0.1:10808` | HTTP(S) 代理地址，例如 v2rayN 的本地混合端口。 |
| `systemProxy` | `false` | 在 Windows 上为当前用户安装系统 PAC。 |
| `selfTest` | `true` | 每次启用或重新加载配置时检查两条路由。 |

启用后，本机、局域网、`.cn`、`.local`、`.lan`、`.home`、内置大陆服务域名和
大陆 IPv4 段直连。域名列表在 `src/routing.ts`。大陆 IPv4 表取自 APNIC 的
2026-11-30 委派快照，合并相邻前缀时保留地址边界。该快照记录资源委派，
当前使用地可能不同。IPv6 除回环、私有和链路本地地址外走代理。
[APNIC 委派数据](https://rsync.apnic.net/stats/apnic/2026/delegated-apnic-extended-20261130.gz)

其他目的地经 HTTP CONNECT 交给代理，宿主无需先解析目标域名。代理连接失败时，
请求直接报错。子进程可从环境继承 HTTP(S) 代理和域名绕行列表，各工具对
`NO_PROXY` 的匹配能力有所不同。

宿主日志的 `[proxy-toggle] self-test:` 行显示两条结果。代理探针请求发布仓库的
GitHub Raw 索引，预期 HTTP 200。直连探针请求 npmmirror，收到任意 HTTP 响应
即说明连接成功。探针报错时插件继续运行。

## Windows 系统代理

开启 `systemProxy` 后，插件在 `127.0.0.1` 的临时端口提供独立的 HTTP
`/proxy.pac`。安装 PAC 的系统客户端可以直接访问该端点，无需 dsh UI
连接或认证。PAC 使用与宿主相同的地址、域名列表和匹配规则。默认代理地址
生成 `PROXY 127.0.0.1:10808`，HTTPS 代理生成 `HTTPS` 指令，
需客户端支持。PAC 只包含代理的主机与端口。

插件保存 Windows 当前用户 Internet Settings 注册表的 `ProxyEnable`、
`ProxyServer` 和 `AutoConfigURL`，再设置 PAC 并刷新 WinINet。关闭或正常
卸载插件时恢复原来的值和类型，并停止 PAC 端点。其他平台会记录提示并继续
使用宿主分流。系统代理只适用于读取 Windows 系统代理设置的应用。

## 构建与测试

使用同级 `deepseek-harness` 源码目录及其已安装的开发依赖构建。
`lib/` 随 bundle 分发，Git 安装直接使用构建产物。

```sh
cd proxy-toggle
npm install --ignore-scripts
npm run build
npm test
```
