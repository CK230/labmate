"""输出隐藏组别的答卷，或从盲评记录生成配对结果。"""

import argparse
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CHECKS_PER_QUESTION = 3


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def blind_order(run_id, question_id):
    digest = hashlib.sha256(f"{run_id}/{question_id}/blind".encode()).digest()
    return ("rag", "noRag") if digest[0] % 2 == 0 else ("noRag", "rag")


def latest(pair, group):
    return pair["result"][group][-1]


def print_blind(run_id, questions, pairs, subset):
    for question in questions:
        question_id = question["id"]
        if question_id not in pairs or (subset and question_id not in subset):
            continue
        pair = pairs[question_id]
        print(f"\n{question_id} {question['question']}")
        for index, criterion in enumerate(question["checks"], 1):
            print(f"{index}. {criterion}")
        for label, group in zip("AB", blind_order(run_id, question_id)):
            response = latest(pair, group)
            if response["status"] == 200:
                print(f"{label}｜{response['answer']}")
            else:
                print(f"{label}｜无有效回答（状态 {response['status']}）")


def results(run_id, questions, pairs, reviews):
    rows = []
    for q in questions:
        question_id = q["id"]
        pair = pairs.get(question_id)
        assert pair is not None or question_id not in reviews, f"{question_id} 无对应问答记录"
        row = {
            "题号": question_id,
            "课程": pair["domain"] if pair else "",
            "题型": q["type"],
            "手册位置": q["source"],
            "自拟问题": q["question"],
        }
        if pair:
            assert q["question"] == pair["payload"]["question"]
        for label, group in zip("AB", blind_order(run_id, question_id)):
            display = "RAG" if group == "rag" else "无 RAG"
            response = latest(pair, group) if pair else {"status": "未运行"}
            scores = reviews.get(question_id, {}).get(label)
            row[f"{display}状态"] = response["status"]
            row[f"{display}首轮状态"] = pair["result"][group][0]["status"] if pair else "未运行"
            if response["status"] == 200:
                assert scores is not None, f"{question_id} {label} 缺失评分"
                vector = scores["points"]
                assert len(vector) == CHECKS_PER_QUESTION and all(type(x) is int and x in (0, 1) for x in vector)
                assert sum(vector) == CHECKS_PER_QUESTION or scores.get("note"), f"{question_id} {label} 缺失扣分说明"
                row[f"{display}得分"] = sum(vector)
                row[f"{display}评分点"] = "/".join(map(str, vector))
                row[f"{display}扣分说明"] = scores.get("note", "")
            else:
                assert scores is None, f"{question_id} {label} 请求失败，不应记为质量分"
                row[f"{display}得分"] = None
                row[f"{display}评分点"] = ""
                row[f"{display}扣分说明"] = response.get("error", "")
        a, b = row["RAG得分"], row["无 RAG得分"]
        row["差值"] = a - b if a is not None and b is not None else None
        rows.append(row)
    return rows


def summarize(rows):
    paired = [row for row in rows if row["差值"] is not None]
    n = len(paired)
    ceiling = CHECKS_PER_QUESTION * n
    rag = sum(row["RAG得分"] for row in paired)
    baseline = sum(row["无 RAG得分"] for row in paired)
    differences = [row["差值"] for row in paired]
    score = lambda points: points / ceiling * 100 if ceiling else None
    return {
        "题数": len(rows), "有效配对": n, "配对满分": ceiling, "RAG原始分": rag, "无RAG原始分": baseline,
        "RAG百分制": score(rag), "无RAG百分制": score(baseline), "差值百分点": score(rag - baseline),
        "RAG获胜": sum(delta > 0 for delta in differences), "平局": differences.count(0),
        "无RAG获胜": sum(delta < 0 for delta in differences),
        "RAG满分题": sum(row["RAG得分"] == CHECKS_PER_QUESTION for row in paired),
        "无RAG满分题": sum(row["无 RAG得分"] == CHECKS_PER_QUESTION for row in paired),
        "RAG有效回答": sum(row["RAG状态"] == 200 for row in rows),
        "无RAG有效回答": sum(row["无 RAG状态"] == 200 for row in rows),
        "RAG首轮有效回答": sum(row["RAG首轮状态"] == 200 for row in rows),
        "无RAG首轮有效回答": sum(row["无 RAG首轮状态"] == 200 for row in rows),
    }


def table_line(label, stats):
    fmt = lambda number: f"{number:.2f}" if number is not None else "—"
    delta = stats["差值百分点"]
    difference = (f"{delta:+.2f}" if delta else "0.00") if delta is not None else "—"
    return (
        f"| {label} | {stats['有效配对']}/{stats['题数']} | {fmt(stats['RAG百分制'])} "
        f"| {fmt(stats['无RAG百分制'])} | {difference} | "
        f"{stats['RAG获胜']} / {stats['平局']} / {stats['无RAG获胜']} |"
    )


def write_report(run_dir, env, rows):
    def by(column):
        return {
            value: summarize([row for row in rows if row[column] == value])
            for value in dict.fromkeys(row[column] for row in rows) if value
        }

    overall = summarize(rows)
    by_type = by("题型")
    by_course = by("课程")
    summary = {"总体": overall, "按题型": by_type, "按课程": by_course}
    (run_dir / "统计.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (run_dir / "逐题结果.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    lines = [
        "# LabMate TEST C · RAG 问答对照测评", "",
        "## 结果", "",
        f"同一批 {overall['题数']} 道题中，RAG 组获得 {overall['RAG有效回答']} 份有效回答，"
        f"无 RAG 组获得 {overall['无RAG有效回答']} 份有效回答。"
        f"有效配对 {overall['有效配对']} 道。两组满分题分别为 {overall['RAG满分题']} 和 {overall['无RAG满分题']} 道。", "",
        f"首轮有效回答为 RAG {overall['RAG首轮有效回答']}/{overall['题数']}、"
        f"无 RAG {overall['无RAG首轮有效回答']}/{overall['题数']}。模型返回格式错误时追加一次请求，"
        "内容评分使用首份有效回答。", "",
        "| 范围 | 有效配对 | RAG / 100 | 无 RAG / 100 | RAG 差值（百分点） | RAG 胜 / 平 / 负 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        table_line("总体", overall),
        *[table_line(label, stats) for label, stats in by_type.items()],
        "", "## 按课程", "",
        "| 课程 | 有效配对 | RAG / 100 | 无 RAG / 100 | RAG 差值（百分点） | RAG 胜 / 平 / 负 |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        *[table_line(label, stats) for label, stats in by_course.items()],
        "", "## 扣分题", "",
    ]
    for row in rows:
        if row["差值"] is None or min(row["RAG得分"], row["无 RAG得分"]) == CHECKS_PER_QUESTION:
            continue
        notes = [row["RAG扣分说明"], row["无 RAG扣分说明"]]
        reasons = notes[0] if notes[0] == notes[1] else " ".join(
            f"{label}扣分原因是{note}" for label, note in zip(("RAG ", "无 RAG "), notes) if note
        )
        lines.append(
            f"- **{row['题号']}**（{row['题型']}）RAG {row['RAG得分']}/3，无 RAG {row['无 RAG得分']}/3。{reasons}"
        )
    lines += [
        "", "## 设计与评分", "",
        "- 从 TEST B 选取全部 12 个正式样本对应的手册，为每份手册自拟两道单轮问题。"
        "题库与评分点在模型运行前确定，问题覆盖手册细节、应用推理和依据边界。",
        f"- 两组使用项目配置的真实模型 `{env['model']}`。每题共享 TEST B 归档的初版方案、"
        "实验环境、无历史答疑的初始记录、问题及系统指令。RAG 组走产品问答接口，"
        "使用本地 BGE 检索最多 5 段对应手册文字。无 RAG 组直接进入同一个回答生成函数，"
        "证据数组为空。两组都未接入额外课程知识库。逐题用哈希核验共享模型输入和系统指令一致。",
        "- 初版方案由完整手册生成，已保留部分手册事实。分数差值衡量在这些共享事实基础上，答疑时额外检索资料的增益。",
        "- 单评审按打乱组别的答卷评分。每题 3 个预设评分点，每点 1 分，完整且无矛盾才给分，"
        "接受等价表述。百分制以两组都有效的题目为分母；请求成功数另计。",
        "- 每题每组采集一份有效回答。结果描述这批自拟题与这次运行，未测多轮追问和回答稳定性。",
        "", "## 复现与复核", "",
        "- [题库与评分依据](../../题库.json)、[盲评记录](盲评记录.json)、[逐题结果](逐题结果.csv)、"
        "[运行环境及共享方案](运行环境.json)和[结构化统计](统计.json)。",
        f"- 运行编号 `{env['runId']}`。每题的 JSON 保存两组回答、模型输入审计和实际检索片段。",
        '- 从项目根目录运行 `node --import tsx "TEST/TEST C/运行测评.mjs" <新运行编号>`；用 '
        '`python3 -B "TEST/TEST C/汇总测评.py" <运行编号> blind` 查看待评分答卷，以同目录盲评记录为填写范例。'
        '保存该次盲评后，将 `blind` 改成 `summary` 生成统计和报告。',
        "",
    ]
    (run_dir / "测评报告.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("run_id")
    parser.add_argument("mode", choices=["blind", "summary"])
    parser.add_argument("subset", nargs="*")
    args = parser.parse_args()
    run_dir = ROOT / "运行记录" / args.run_id
    questions = read_json(ROOT / "题库.json")
    pairs = {}
    for q in questions:
        path = run_dir / f"{q['id']}.json"
        if path.exists():
            pairs[q["id"]] = read_json(path)
    if args.mode == "blind":
        print_blind(args.run_id, questions, pairs, set(args.subset))
    else:
        env = read_json(run_dir / "运行环境.json")
        assert env["questionsSha256"] == hashlib.sha256((ROOT / "题库.json").read_bytes()).hexdigest()
        reviews = read_json(run_dir / "盲评记录.json")
        write_report(run_dir, env, results(args.run_id, questions, pairs, reviews))


if __name__ == "__main__":
    main()
