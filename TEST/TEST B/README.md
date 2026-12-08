# LabMate 第二项测评 · 代码修错能力

本轮从课程指导书构造 15 个可运行的单故障样本。3 个用于试运行，12 个用于正式测评，正式题按机器学习、深度学习、计算机图形学各 4 题分层。各课程有 2 题提交实际日志、2 题只描述现象。LabMate 通过代码分析入口生成首轮修复建议，判题脚本在副本中验证建议。

## 归档

| 材料 | 内容 |
| --- | --- |
| [实验手册](实验手册/) | 14 份 PDF/DOCX 原件，从同级 DATA 目录复制。DL01 试运行和正式题共用一份手册 |
| [样本](样本/) | 题面、故障源码、适用题目的真实日志及样本清单 |
| [判题](判题/) | 正确参考版、根因与位置、每题 3 项独立运行检查 |
| [样本锁定](样本锁定.json) | 输入、判题文件和手册的 SHA-256，以及预检运行环境 |
| [运行记录](运行记录/) | 预检、原始请求与响应、评审决定、实际编辑、补丁、修复副本及复测结果 |
| [逐样本结果](逐样本结果.csv) · [测评报告](测评报告.md) | 数据表及汇总报告 |

## 如何复现

从项目根目录运行。需要项目的 Node.js 依赖与缓存 BGE 模型、已有 DeepSeek API 配置、支持 C++17 的编译器，以及装有 NumPy 和 PyTorch 的 Python。实际版本记录在样本锁定和运行环境文件。Python 默认使用当前环境，可用装有依赖的解释器绝对路径替换下列命令中的 python3；C++ 编译器可用 LABMATE_TEST_CXX 指定。Python 与 C++ 探针每次在临时目录中运行。

1. 跑带错与参考版本的预检，重建日志和样本锁定文件。

       python3 -B "TEST/TEST B/脚本/judge.py" preflight

2. 为新测评选择一个全新的运行编号。运行器通过项目的 Fastify 业务入口上传手册、新建独立实验、扫描文件并发起分析。每个编号使用临时目录中的独立 SQLite 数据库，使用当前配置的真实模型。已有成功响应会被复用。外层对可重试失败先检查是否已落库，最多追加一次请求。

       node --import tsx "TEST/TEST B/脚本/run.mjs" pilot new-run

3. 查看单题首轮回答。评审决定 JSON 保存三个 0／1／2 分值（scores.location、scores.cause、scores.actionable）与原文证据说明（evidence）。结构化编辑使用 mode=model；首轮回答以代码片段明确表达了修改时，可按原文转录为 mode=transcribed，并填写 edits（每项包含 file、before、after）。建议无法明确落地时使用 mode=unapplicable。

       python3 -B "TEST/TEST B/脚本/review.py" new-run P-ML04

4. 复核实际 diff，确认模型建议能忠实落地，再为同一命令加上 --apply，生成修复后源码及检查结果。每道试运行题均完成复测后，运行正式样本并重复评审。

       python3 -B "TEST/TEST B/脚本/review.py" new-run P-ML04 --decision path/to/decision.json
       python3 -B "TEST/TEST B/脚本/review.py" new-run P-ML04 --decision path/to/decision.json --apply
       node --import tsx "TEST/TEST B/脚本/run.mjs" formal new-run

5. 从归档证据生成结果。该命令刷新本目录的结果表和报告，也可针对已有编号 20261207 重建结果。

       python3 -B "TEST/TEST B/脚本/summary.py" new-run

## 评分口径

- **定位**。0 分为漏报或文件错误。1 分为文件正确但未指出准确范围。2 分为定位到包含注入故障的行或等效表达式。
- **根因**。0 分为错误或缺失。1 分只描述相关症状或原因不完整。2 分解释错误代码如何导致本题现象。额外建议或推断在评审依据中记录。
- **可应用性**。0 分无有效修复。1 分给出思路但仍需补充实现。2 分给出可无歧义应用的代码编辑。
- **实证修复**。将首轮建议原样应用在故障代码副本后，目标检查与全部回归检查通过，且修改符合相关手册要求。正式样本各占一个名额，分母固定为 12。试运行和基础设施问题另外报告。
