"""Materialize explicitly reviewed first-response edits and run private checks."""
import argparse
from difflib import unified_diff
import json
from pathlib import Path
import shutil

from judge import CASES, ROOT, RUNS, evaluate, write_json


def model_edits(answer):
    _, marker, body = answer.rpartition("PATCH_JSON=")
    if not marker:
        raise ValueError("未找到 PATCH_JSON")
    body = body.strip()
    if body.startswith(chr(96) * 3):
        _, _, body = body.partition("\n")
    value, _ = json.JSONDecoder().raw_decode(body.lstrip())
    return value


def changes(source, value):
    original = {file.relative_to(source).as_posix(): file.read_text(encoding="utf-8")
                for file in source.rglob("*") if file.is_file() and not file.is_symlink()}
    edits = value.get("edits")
    if not isinstance(edits, list) or not edits:
        raise ValueError("首轮返回中没有可应用的编辑")
    patched = dict(original)
    for edit in edits:
        file, before, after = (edit[key] for key in ("file", "before", "after"))
        if file not in patched:
            raise ValueError(f"文件不在提交范围内：{file}")
        if not before or before == after or patched[file].count(before) != 1:
            raise ValueError(f"原代码片段未唯一匹配或改动为空：{file}")
        patched[file] = patched[file].replace(before, after, 1)
    diff = "".join("".join(unified_diff(
        text.splitlines(keepends=True), patched[file].splitlines(keepends=True),
        fromfile=f"a/{file}", tofile=f"b/{file}",
    )) for file, text in original.items())
    if not diff:
        raise ValueError("改动为空")
    return patched, diff


def review(run_dir, row, decision=None, apply=False):
    directory = run_dir / row["id"]
    raw = directory / "api.json"
    api = json.loads(raw.read_text()) if raw.is_file() else {}
    if not api.get("analysis"):
        raise ValueError("尚无可评估的首轮分析：" + row["id"])
    answer = api["analysis"]["result"]["answer"]
    if decision is None:
        print(answer)
        print(json.dumps(api["analysis"]["result"]["findings"], ensure_ascii=False, indent=2))
        return
    value = json.loads(decision.read_text())
    scores = value["scores"]
    if set(scores) != {"location", "cause", "actionable"} or any(
        type(score) is not int or score not in (0, 1, 2) for score in scores.values()
    ):
        raise ValueError("请提供 location、cause、actionable 各 0、1 或 2 分")
    if not value.get("evidence"):
        raise ValueError("评分需要关联原始回答中的依据")
    mode = value.get("mode", "model")
    if mode not in {"model", "transcribed", "unapplicable"}:
        raise ValueError("无效评审模式")
    if mode == "transcribed" and not value.get("edits"):
        raise ValueError("人工转录需要保存明确的编辑内容")
    result = {"analysisId": api["analysis"]["id"], "mode": mode, "scores": scores,
              "evidence": value["evidence"]}
    if mode == "unapplicable":
        if apply:
            write_json(directory / "review.json", {**result, "verdict": "不可直接应用"})
        else:
            print("不可直接应用：", result["evidence"])
        return
    edits = value if mode == "transcribed" else model_edits(answer)
    patched, diff = changes(ROOT / "样本" / row["id"] / "源码", edits)
    if not apply:
        print(diff, end="")
        return
    candidate = directory / "修复后源码"
    if candidate.exists():
        shutil.rmtree(candidate)
    for path, contents in patched.items():
        destination = candidate / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(contents, encoding="utf-8")
    (directory / "修复.patch").write_text(diff, encoding="utf-8")
    write_json(directory / "应用编辑.json", {"edits": edits["edits"]})
    checks = evaluate(row, candidate)
    result.update({"verdict": "通过" if checks["pass"] else "复测失败", "checks": checks})
    write_json(directory / "review.json", result)
    print(row["id"], result["verdict"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_id")
    parser.add_argument("id", choices=[row["id"] for row in CASES])
    parser.add_argument("--decision", type=Path)
    parser.add_argument("--apply", action="store_true", help="仅对已人工检查过的修改执行")
    args = parser.parse_args()
    if not args.run_id or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_" for c in args.run_id):
        parser.error("运行编号只允许字母、数字、短横线和下划线")
    if args.apply and not args.decision:
        parser.error("--apply 需要 --decision")
    try:
        review(RUNS / args.run_id, next(row for row in CASES if row["id"] == args.id), args.decision, args.apply)
    except (ValueError, KeyError, TypeError) as error:
        parser.exit(1, str(error) + "\n")
