# dsh-plugins

自用的 DeepSeek Harness（dsh）第三方插件仓库。每个插件一个子目录，都是可独立安装的 bundle 包。

| 目录 | 插件 | 说明 |
| --- | --- | --- |
| `proxy-toggle/` | `dsh-plugin-proxy-toggle` | 运行时代理开关：插件配置页里切换出站流量走代理/直连，默认直连 |

## 安装方式

- **图形界面按子目录装**：dsh「插件」页 → Add plugin ▸ 安装第三方插件 → 填
  `git+https://github.com/chen4923mpl-dotcom/dsh-plugins.git#path:<子目录名>`
- **发现页装**：把本仓库根目录的 `index.json` 加为索引源，在「发现」标签里点安装。
- **本地目录装**：克隆本仓库后，选对应子目录安装。

各插件的用法见各自目录里的 README。
