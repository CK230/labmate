"""Run the private checks against a student workspace or its reference version."""
import argparse
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
RUNS = ROOT / "运行记录"
CASES = json.loads((ROOT / "样本/清单.json").read_text())
CXX = os.environ.get("LABMATE_TEST_CXX", "clang++")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def run(command, cwd):
    environment = os.environ.copy()
    for variable in ("PYTHONPATH", "PYTHONOPTIMIZE", "DEEPSEEK_API_KEY"):
        environment.pop(variable, None)
    try:
        result = subprocess.run(command, cwd=cwd, env=environment, capture_output=True,
                                text=True, errors="replace", timeout=25)
        return {"status": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
    except subprocess.TimeoutExpired:
        return {"status": None, "stdout": "", "stderr": "检查超时（25 秒）"}


def evaluate(row, source):
    key = ROOT / "判题" / row["id"]
    with TemporaryDirectory(prefix="labmate-b-judge-") as directory:
        cwd = Path(directory)
        workspace = cwd / "src"
        shutil.copytree(source, workspace)
        probe_name = "probe.cpp" if row["language"] == "cpp" else "probe.py"
        shutil.copyfile(key / probe_name, workspace / probe_name)
        compile_result = None
        if row["language"] == "cpp":
            compile_result = run([CXX, "-std=c++17", "-I", "src",
                                  "src/probe.cpp", "-o", "probe"], cwd)
            if compile_result["status"] != 0:
                return {"pass": False, "compile": compile_result, "checks": []}
            command = ["./probe"]
        else:
            command = [sys.executable, "-B", "src/probe.py"]
        checks = [{"check": label, **run([*command, str(index)], cwd)}
                  for index, label in enumerate(row["checks"])]
    return {"pass": all(check["status"] == 0 for check in checks), "compile": compile_result, "checks": checks}


def student_log(bad):
    finding = bad["compile"] if not bad["checks"] else bad["checks"][0]
    if finding["stdout"]:
        return finding["stdout"].strip()
    lines = finding["stderr"].splitlines()
    if not bad["checks"]:
        return "\n".join(line for line in lines if "probe.cpp" not in line)
    # Keep the student-side stack frames and exception, without the private test call.
    frames = [line for line in lines if 'File "' in line]
    start = next((i for i, line in enumerate(lines)
                  if 'File "' in line and "/solution.py" in line), None)
    if start is not None:
        import re
        return "\n".join(re.sub(r'File "[^"]+/src/', 'File "', line) for line in lines[start:])
    if frames:
        return lines[-1]
    raise ValueError("日志没有实际程序输出或异常")


def preflight_case(row):
    id = row["id"]
    folder = ROOT / "样本" / id
    faulty = evaluate(row, folder / "源码")
    reference = evaluate(row, ROOT / "判题" / id / "参考版")
    if faulty["checks"]:
        reproduced = faulty["checks"][0]["status"] not in (0, None)
    else:
        reproduced = faulty["compile"]["status"] not in (0, None) and id == "CG02"
    valid = reproduced and reference["pass"]
    if row["log"] and valid:
        (folder / "报错.log").write_text(student_log(faulty) + "\n", encoding="utf-8")
    print(f"{id:7} 故障复现={reproduced} 参考版全过={reference['pass']}", flush=True)
    return id, {"valid": valid, "faulty": faulty, "reference": reference}


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def preflight():
    import numpy
    import torch

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = dict(pool.map(preflight_case, CASES))
    files = sorted(path for directory in ("实验手册", "样本", "判题")
                   for path in (ROOT / directory).rglob("*") if path.is_file())
    hashes = {path.relative_to(ROOT).as_posix(): sha256(path) for path in files}
    for row in CASES:
        if hashes[f"实验手册/{row['manual']}"] != row["manualSha256"]:
            raise ValueError(f"{row['id']} 手册校验值不符")
        if sha256(ROOT.parent / "DATA" / row["manual"]) != row["manualSha256"]:
            raise ValueError(f"{row['id']} 原始手册已更改")
    versions = {"python": sys.version.split()[0], "numpy": numpy.__version__,
                "torch": torch.__version__, "torchDevice": str(torch.empty(1).device),
                "cpp": run([CXX, "--version"], ROOT)["stdout"].splitlines()[0],
                "node": run(["node", "--version"], ROOT)["stdout"].strip()}
    ready = all(result["valid"] for result in results.values())
    write_json(RUNS / "预检.json", {"pass": ready, "environment": versions, "cases": results})
    if not ready:
        raise SystemExit("预检未通过")
    write_json(ROOT / "样本锁定.json", {"environment": versions, "sha256": hashes})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["preflight", "check"])
    parser.add_argument("id", nargs="?")
    parser.add_argument("source", nargs="?", type=Path)
    options = parser.parse_args()
    if options.mode == "preflight":
        preflight()
    else:
        row = next((item for item in CASES if item["id"] == options.id), None)
        if row is None or options.source is None:
            parser.error("check 需要有效样本 ID 和修复后源码目录")
        result = evaluate(row, options.source)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        sys.exit(0 if result["pass"] else 1)
