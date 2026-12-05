# LabMate 本地 MVP

LabMate 把可提取文字的实验手册转成分步方案，保存执行进度，并基于手册向量检索与 DeepSeek 提供答疑、报错分析、方案修订和实验复盘。当前版本供单人在本机使用。

## 启动与重启

以下命令均在 `project/` 目录运行。项目已在 Node.js 26.8.1 和 npm 11.19.0 上验证；新电脑请先安装 Node.js（自带 npm），然后用 `node --version` 和 `npm --version` 确认安装成功。

### 第一次在新环境运行

1. 打开终端，进入项目目录。路径有空格或中文时，给路径加引号：

   ```bash
   cd "/你的路径/labmate/project"
   ```

2. 安装依赖，并从示例创建本机配置：

   ```bash
   npm ci
   cp .env.example .env
   ```

   Windows PowerShell 可将第二条命令改为 `Copy-Item .env.example .env`。如果已有 `.env`，不要覆盖它。

3. 打开 `project/.env`，填写 `DEEPSEEK_API_KEY=你的密钥`。密钥只由后端读取；`.env` 已被 Git 忽略。默认 API 端口为 3001。开发模式的前端代理固定指向该端口，因此不要只修改 `.env` 中的 `PORT`。

4. 首次检查并缓存本地向量模型，然后启动开发服务：

   ```bash
   npm run model:check
   npm run dev
   ```

   终端保持运行，浏览器打开 <http://127.0.0.1:5173>。`npm run dev` 同时启动 3001 端口的 API 和 5173 端口的前端；修改代码后会自动重新加载。`model:check` 首次运行需要联网从 ModelScope 下载约 24 MB 的中文 BGE ONNX 模型，缓存到 `data/models/`，后续启动无需重复运行。模型来自 [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5)，本项目使用 [Xenova 的 ONNX 版本](https://huggingface.co/Xenova/bge-small-zh-v1.5)。

### 已运行过的环境

保留原有的 `project/.env` 和 `project/data/`，进入项目目录后启动：

```bash
cd "/你的路径/labmate/project"
npm run dev
```

再打开 <http://127.0.0.1:5173>。平时无需重复执行 `npm ci` 或 `npm run model:check`；只有依赖变更、`node_modules/` 丢失，或模型缓存丢失时才需要对应地重跑。

要重启，先在**运行服务的终端**按 `Ctrl+C` 停止，再运行 `npm run dev`。开发服务仍在运行时，通常只需刷新浏览器即可看到前端修改。

如果之前使用的是单服务模式，则停止旧进程后执行：

```bash
npm run build
npm start
```

浏览器打开 <http://127.0.0.1:3001>。代码更新后需要重新构建并重启这个服务；只执行 `npm start` 不会重新构建前端。如果 3001 端口提示已占用，说明旧服务可能仍在运行。macOS 可用 `lsof -nP -iTCP:3001 -sTCP:LISTEN` 查看 PID，确认它是本项目进程后用 `kill -TERM` 加实际 PID 停止（例如 `kill -TERM 12345`），再启动新服务。开发模式下也不要同时启动另一个占用 3001 端口的单服务进程。

实验数据保存在 `project/data/labmate.sqlite`，模型缓存在 `project/data/models/`。正常停止或重启服务不会清空数据；迁移到新电脑时，先停止旧服务，再复制整个 `data/` 目录和 `.env`。不要通过删除 `data/` 来重启服务。

## 使用流程

1. 上传可复制文本的 PDF 或 DOCX 手册（最大 10 MB），填写实验名称与当前环境。扫描 PDF 暂不支持。
2. 生成初始方案，检查每步的手册出处，勾选已完成步骤并记录执行结果。
3. 在“答疑与排错”中提问，或粘贴代码及报错文本。系统只分析输入，**不会执行学生代码**。手册证据与 AI 推断分别显示。
4. 需要改变后续步骤时，选择“调整方案”。对照新旧方案，确认后才形成新版本；已完成且内容未变的步骤保留进度。
5. 结束实验生成复盘。完成数量和错误分类由已保存记录计算，模型只生成定性分析。结束后实验只读。
6. 在首页实验列表或实验详情页可删除进行中或已完成的实验。确认删除后，该实验的方案、进度、问答和复盘会一并删除，已上传手册仍会保留。

`data/` 和 `.env` 已被忽略；清空 `data/` 会删除本机实验记录和模型缓存。
手册片段、学生问题及用于分析的代码和日志会按功能需要发送给 DeepSeek API；向量模型和数据库在本机运行。

## 系统组成

- **Manual**：解析手册，生成带出处的目标、前置条件、步骤和验收标准。
- **RAG**：用本地 BGE 生成 512 维向量，检索当前手册的相关片段。
- **Debug**：结合代码、报错、环境、进度和手册证据分析问题；不运行代码。
- **Manager**：组织回答及待确认的方案修订。
- **Review**：根据步骤、问答和版本记录生成复盘。

主要 API：`POST /api/manuals`、`POST /api/experiments`、`GET /api/experiments/:id`、`DELETE /api/experiments/:id`、`PATCH /api/experiments/:id/steps/:stepId`、`POST /api/experiments/:id/messages`、`POST /api/experiments/:id/revisions/:revisionId/apply`、`POST /api/experiments/:id/finish`。

## 验证

```bash
npm run typecheck
npm test
npm run model:check
npm run build
```

自动测试使用模拟 DeepSeek 响应，覆盖 PDF/DOCX 解析、向量排序、上传、生成方案、进度持久化、排错、修订、复盘和删除。`model:check` 调用真实的本地 BGE 模型。使用真实课程手册和 DeepSeek API 的最终验收，需要提供相应手册及有效密钥。
