# session-relay

DeepSeek Harness 会话接力插件。默认在一个会话完成第 90 次模型回复时整理上下文。该工作区下次新建普通会话时，插件把最新接力包放进待处理上下文。用户发送第一条消息后，模型会同时收到接力包和新指示。

## 安装与配置

适用于提供 `sessionPersistence`、`agent.inject()` 和 `llm.prepareCall()` 的 DeepSeek Harness 0.2.3-alpha.2 宿主。源码目录可作为 bundle 安装。从本仓库根目录执行，按需替换 `demo`。

```bash
dsh plugin --profile demo add ./session-relay
dsh --profile demo
```

以同一 profile 重启宿主后，在「设置 → 插件 → session-relay」调整配置。CLI 用户可在 profile 的用户 patch 层覆盖同名挂载行的配置。

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 监听回复并处理接力 |
| `threshold` | `90` | 触发所需的成功模型回复数，正整数 |
| `autoInject` | `true` | 自动将接力包加入新会话 |
| `retention` | `5` | 每工作区历史代数，正整数，下次生成时应用 |

## 运行方式

- 统计成功的模型回复。一次用户交互触发的工具续跑可能产生多次模型回复。取消后的部分回复、失败尝试及 fork 继承的回复不计入当前会话。
- 插件启动前已经超阈值的会话，在下一次成功回复时补生成。摘要请求复用会话当前 provider 和 model 的宿主配置，不占用原会话的轮数。生成期间原会话可以继续操作。
- 在 `<DSH_HOME>/data/session-relay/<workspace-key>/` 查找 `latest.summary.md` 和 `latest.context.json`。工作区键为规范化工作目录路径的 SHA-256，JSON 的 `workspace` 字段也记录该路径。未设置 `DSH_HOME` 时根目录是 `~/.dsh`。
- 编号文件保留历史代。接力包成功写入新会话的持久 inbox 后标记已消费，文件保留至轮转。已有会话恢复、fork 和不同工作目录的新会话不会消耗该接力包。关闭自动导入时，可从磁盘复制这两个文件的内容到新会话。
- 接力摘要是模型根据历史提取的结果。输入达到预算时会保留开头和较新的对话并标记省略。模型输出无效或请求失败时会在下一次成功回复重试。较长的生成可能在新会话创建之后才完成，此时新会话需手动读取文件，或等之后的新会话导入。
- 同一个数据目录由一个 DSH 宿主进程管理。会话缺少工作目录时无法按工作区接力。工作区按目录归属，指向同一真实路径的入口共用接力历史。

**接力包会继承对话内容和硬状态。** 摘要调用会把选取的对话文本和相关工具文本发给该会话当前 provider。接力包可能包含敏感信息，请勿外传含敏感内容的文件。插件本身不采集遥测，也不向其他服务发送请求。

## 开发验证

```bash
cd session-relay
npm install
npm test
npm run build
npm pack --dry-run
```

插件直接运行 `src/` 的 ESM，构建命令执行无输出的 JavaScript 类型检查。
