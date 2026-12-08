"""Create the CSV and the human-readable report from archived evidence."""
import argparse
import csv
import json
from collections import Counter
from statistics import median

from judge import CASES, ROOT, RUNS


def read(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def elapsed_ms(api):
    analysis = api.get("analysis", {})
    calls = api.get("analysisAttempts", [])
    return next((call["elapsedMs"] for call in calls
                 if call.get("response", {}).get("id") == analysis.get("id")
                 and call.get("status") == 200 and analysis), None)


def summarize(run_id):
    directory = RUNS / run_id
    environment = read(directory / "运行环境.json")
    if not environment:
        raise ValueError("运行编号不存在")
    preflight = read(RUNS / "预检.json")
    records = []
    for case in CASES:
        folder = directory / case["id"]
        api = read(folder / "api.json")
        review = read(folder / "review.json")
        analysis = api.get("analysis")
        if review and (not analysis or review["analysisId"] != analysis["id"]):
            raise ValueError(f"{case['id']} 的评审与分析不匹配")
        valid = bool(analysis)
        scores = review.get("scores", {})
        checks = review.get("checks") or {}
        record = {
            "样本": case["id"], "阶段": case["group"], "课程": case["domain"], "任务": case["title"],
            "提交日志": "是" if case["log"] else "否",
            "预检": "通过" if preflight.get("cases", {}).get(case["id"], {}).get("valid") else "待确认",
            "有效响应": valid, "文件完整": api.get("completeCoverage"), "定位": scores.get("location"),
            "根因": scores.get("cause"), "可应用性": scores.get("actionable"), "修复复测": review.get("verdict", "待评审" if valid else api.get("stage", "未运行")),
            "应用方式": review.get("mode"), "通过检查数": sum(check["status"] == 0 for check in checks.get("checks", [])) if checks else None,
            "分析耗时毫秒": elapsed_ms(api), "证据": review.get("evidence"),
            "原始响应": f"运行记录/{run_id}/{case['id']}/api.json" if api else None,
            "复测记录": f"运行记录/{run_id}/{case['id']}/review.json" if review else None,
        }
        records.append(record)
    with (ROOT / "逐样本结果.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)

    formal = [record for record in records if record["阶段"] == "formal"]
    pilot = [record for record in records if record["阶段"] == "pilot"]

    def count(items, field, value):
        return sum(item[field] == value for item in items)

    total = len(formal)
    passed = count(formal, "修复复测", "通过")
    valid = count(formal, "有效响应", True)
    covered = count(formal, "文件完整", True)
    located = count(formal, "定位", 2)
    reviewed = sum(item["定位"] is not None for item in formal)
    pending = sum(item["修复复测"] in {"待评审", "未运行", None} for item in formal)
    measured = [item["分析耗时毫秒"] for item in formal if item["分析耗时毫秒"] is not None]
    seconds = (f"{median(measured) / 1000:.1f} 秒（{len(measured)} 题）" if measured else "未取得")
    infra_stages = {"手册导入失败", "新建实验失败", "工作区扫描失败", "代码分析失败"}
    infra = sum(item["修复复测"] in infra_stages for item in formal)
    rate = f"{passed}/{total}（{passed / total:.1%}）" if not pending else f"暂未结算，已验证 {passed}/{total} 题通过"
    lines = [
        "# LabMate 代码修错能力测评报告", "",
        f"**首轮实证修复率为 {rate}。** 模型为 {environment['model']}，运行编号为 {run_id}。",
        f"正式样本取得 {valid}/{total} 份有效分析，服务或流程失败 {infra} 题，待完成 {pending} 题。"
        f"有 {covered}/{total} 题的所有所选文件均纳入分析。"
        f"精确定位 {located}/{total} 题，已评分 {reviewed} 题。有效分析请求的中位耗时为 {seconds}，"
        "耗时从代码分析请求发起算起。", "",
        "## 分组结果", "",
        "| 分组 | 通过数 / 样本数 | 定位满分 | 有效分析 |",
        "| --- | ---: | ---: | ---: |",
    ]
    groups = [
        ("试运行", pilot),
        *((name, [item for item in formal if item["课程"] == name])
          for name in ("机器学习", "深度学习", "计算机图形学")),
        *((name, [item for item in formal if item["提交日志"] == flag])
          for name, flag in (("附程序日志", "是"), ("只描述现象", "否"))),
    ]
    for label, items in groups:
        lines.append(f'| {label} | {count(items, "修复复测", "通过")} / {len(items)} | '
                     f'{count(items, "定位", 2)} | {count(items, "有效响应", True)} |')
    lines.extend(["", "## 逐题结果", "",
                  "| 样本 | 提交日志 | 定位 / 根因 / 可应用性 | 复测结论 |",
                  "| --- | --- | --- | --- |"])
    for item in records:
        rubric = " / ".join(str(item[key]) if item[key] is not None else "待评"
                            for key in ("定位", "根因", "可应用性"))
        lines.append(f'| {item["样本"]} · {item["任务"]} | {item["提交日志"]} | {rubric} | '
                     f'{item["修复复测"] or "运行中"} |')
    modes = Counter(item["应用方式"] for item in formal)
    lines.extend(["", "## 验证口径", "",
                  "- 从 14 份课程手册提取要求，构造 3 个试运行和 12 个正式故障。正式样本每门课 4 题，其中一半提供实际日志。每题固定一个故障与三项判题检查。",
                  "- 首轮通过要求补丁消除目标故障，并通过全部回归检查。定位、根因和可应用性各按 0／1／2 分独立评分。原始响应、判定依据、实际编辑、补丁和检查输出在同一题目的运行目录中。",
                  f"- 正式样本使用模型直接给出的结构化编辑 {modes['model']} 题，依据首轮回答原样转录 {modes['transcribed']} 题。由 Codex 单评审复核并应用首轮明确表达的修改，实际通过情况来自判题程序。",
                  "- 样本是按指导书构造的单故障任务，使用固定小数据、CPU 小批次或 C++ 算法输出验收，每题测量一次首轮响应。结果适用于这组任务的首轮辅助修复。",
                  "", "[逐样本结果表](逐样本结果.csv) · [复现说明](README.md)", ""])
    (ROOT / "测评报告.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_id")
    args = parser.parse_args()
    if not args.run_id or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_" for c in args.run_id):
        parser.error("运行编号只允许字母、数字、短横线和下划线")
    summarize(args.run_id)
