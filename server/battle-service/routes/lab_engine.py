"""
Smart Experiment Lab — Python Game Engine Code & Test Evaluator.
Provides sandboxed Python syntax checking, test-case verification, and error reporting
without affecting any existing Battle Arena endpoints.
"""

from __future__ import annotations

import ast
import asyncio
import json
import sys
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/lab", tags=["Smart Lab Engine"])


class TestCaseInput(BaseModel):
    input: str = ""
    output: str = ""


class LabEvaluateRequest(BaseModel):
    language: str = "python"
    code: str = ""
    customInput: str = ""
    functionName: Optional[str] = None
    sampleInput: Optional[str] = None
    sampleOutput: Optional[str] = None
    debugHint: Optional[str] = None
    testCases: List[TestCaseInput] = Field(default_factory=list)


_PYTHON_RUNNER_HARNESS = r'''
import ast, io, json, re, sys, traceback
from contextlib import redirect_stdout

payload = json.loads(sys.stdin.read())
code = payload["code"]
custom_input = payload.get("customInput") or ""
test_cases = payload.get("testCases") or []
func_name = payload.get("functionName")

def parse_literal_or_json(text):
    s = (text or "").strip()
    if s == "":
        return ""
    if s == "true":
        return True
    if s == "false":
        return False
    if s == "null":
        return None
    try:
        return json.loads(s)
    except Exception:
        pass
    try:
        return ast.literal_eval(s)
    except Exception:
        return s

def split_top_level_args(expr):
    parts = []
    cur = []
    depth = 0
    quote = None
    esc = False
    for ch in expr:
        if esc:
            cur.append(ch)
            esc = False
            continue
        if ch == "\\":
            cur.append(ch)
            esc = True
            continue
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in ('"', "'"):
            quote = ch
            cur.append(ch)
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}" and depth > 0:
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    if cur:
        parts.append("".join(cur).strip())
    return [p for p in parts if p]

def parse_test_args(input_str):
    s = (input_str or "").strip()
    if not s:
        return [], {}
    parts = split_top_level_args(s)
    if parts and all(re.match(r"^[A-Za-z_]\w*\s*=", p) for p in parts):
        args = []
        kwargs = {}
        for p in parts:
            k, v = p.split("=", 1)
            val = parse_literal_or_json(v)
            args.append(val)
            kwargs[k.strip()] = val
        return args, kwargs
    return [parse_literal_or_json(p) for p in parts], {}

def values_equal(actual, expected):
    if isinstance(actual, float) and isinstance(expected, (int, float)):
        return abs(actual - float(expected)) < 1e-4
    if actual == expected:
        return True
    try:
        return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)
    except Exception:
        return str(actual).strip() == str(expected).strip()

ns = {}
stdout_buf = io.StringIO()
try:
    with redirect_stdout(stdout_buf):
        exec(compile(code, "<solution>", "exec"), ns, ns)
except Exception as exc:
    tb = traceback.format_exc(limit=3)
    print(json.dumps({
        "passed": False,
        "output": stdout_buf.getvalue().strip(),
        "error": f"{type(exc).__name__}: {exc}",
        "traceback": tb,
        "testResults": [],
        "passedCount": 0,
        "totalCount": len(test_cases),
    }))
    sys.exit(0)

# Resolve target callable
target_fn = None
if func_name and callable(ns.get(func_name)):
    target_fn = ns[func_name]
else:
    user_fns = [v for k, v in ns.items() if not k.startswith("_") and callable(v) and getattr(v, "__module__", None) != "builtins"]
    if user_fns:
        target_fn = user_fns[-1]

if test_cases:
    if not target_fn:
        print(json.dumps({
            "passed": False,
            "output": stdout_buf.getvalue().strip(),
            "error": "No callable solution function found. Please define your solution function.",
            "testResults": [],
            "passedCount": 0,
            "totalCount": len(test_cases),
        }))
        sys.exit(0)

    results = []
    passed_count = 0
    for idx, tc in enumerate(test_cases):
        raw_in = tc.get("input", "")
        raw_exp = tc.get("output", "")
        expected = parse_literal_or_json(raw_exp)
        args, _kwargs = parse_test_args(raw_in)
        case_buf = io.StringIO()
        try:
            with redirect_stdout(case_buf):
                # Copy mutable list args so in-place solutions like reverseString work reliably
                call_args = [list(a) if isinstance(a, list) else a for a in args]
                actual = target_fn(*call_args)
                if actual is None and len(call_args) == 1 and isinstance(call_args[0], list):
                    actual = call_args[0]
            ok = values_equal(actual, expected)
            if ok:
                passed_count += 1
            results.append({
                "index": idx + 1,
                "input": raw_in,
                "expected": json.dumps(expected) if not isinstance(expected, str) else expected,
                "actual": json.dumps(actual) if not isinstance(actual, str) else actual,
                "passed": ok,
            })
        except Exception as exc:
            results.append({
                "index": idx + 1,
                "input": raw_in,
                "expected": str(raw_exp),
                "actual": "",
                "passed": False,
                "error": f"{type(exc).__name__}: {exc}",
            })

    all_passed = passed_count == len(test_cases) and len(test_cases) > 0
    err_msg = None
    if not all_passed:
        first_fail = next((r for r in results if not r["passed"]), None)
        if first_fail:
            if first_fail.get("error"):
                err_msg = f"Test Case #{first_fail['index']} runtime error: {first_fail['error']}"
            else:
                err_msg = f"Test Case #{first_fail['index']} failed: expected {first_fail['expected']}, got {first_fail['actual']}"

    print(json.dumps({
        "passed": all_passed,
        "output": stdout_buf.getvalue().strip() or f"Passed {passed_count}/{len(test_cases)} test cases.",
        "error": err_msg,
        "testResults": results,
        "passedCount": passed_count,
        "totalCount": len(test_cases),
    }))
    sys.exit(0)

# Custom input / general execution
out = stdout_buf.getvalue().strip()
if target_fn and custom_input.strip():
    try:
        parsed = parse_literal_or_json(custom_input)
        call_buf = io.StringIO()
        with redirect_stdout(call_buf):
            res = target_fn(parsed)
        parts = [p for p in [out, call_buf.getvalue().strip(), json.dumps(res) if res is not None else ""] if p]
        out = "\n".join(parts)
    except Exception as exc:
        print(json.dumps({
            "passed": False,
            "output": out,
            "error": f"{type(exc).__name__}: {exc}",
            "testResults": [],
            "passedCount": 0,
            "totalCount": 0,
        }))
        sys.exit(0)

print(json.dumps({
    "passed": True,
    "output": out or "Python execution completed with no errors.",
    "error": None,
    "testResults": [],
    "passedCount": 0,
    "totalCount": 0,
}))
'''


def _is_python_stub_only(code: str) -> bool:
    stripped = (code or "").strip()
    if not stripped:
        return True
    try:
        tree = ast.parse(stripped)
    except SyntaxError:
        return False
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            meaningful = [
                stmt for stmt in node.body
                if not isinstance(stmt, ast.Pass)
                and not (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str))
            ]
            if not meaningful:
                return True
            if (
                len(meaningful) == 1
                and isinstance(meaningful[0], ast.Return)
                and "# Write your code here" in code
            ):
                # Default CodingLabWorkspace stub: `def solve(input):\n    # Write your code here\n    return input`
                if isinstance(meaningful[0].value, ast.Name) and meaningful[0].value.id == "input":
                    return True
    return False


@router.post("/evaluate")
async def evaluate_lab_code(req: LabEvaluateRequest):
    t0 = time.monotonic()
    lang = (req.language or "python").strip().lower()
    code = req.code or ""

    if not code.strip():
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": "Code cannot be empty. Write your solution before running.",
            "debuggerInfo": {
                "stage": "syntax",
                "errorType": "EmptySolutionError",
                "line": 1,
                "hint": "Write your Python function logic before running or submitting.",
            },
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "testResults": [],
            "runtimeMs": 0,
        }

    if lang != "python":
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": f"Python Game Engine evaluator handles Python; received '{lang}'.",
            "debuggerInfo": {
                "stage": "runtime",
                "errorType": "UnsupportedLanguageError",
                "hint": "Switch language to Python or JavaScript to run live verification.",
            },
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "testResults": [],
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }

    # 1. Fast AST Syntax Check
    try:
        ast.parse(code)
    except SyntaxError as syn_err:
        line_info = f" (line {syn_err.lineno})" if syn_err.lineno else ""
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": f"SyntaxError{line_info}: {syn_err.msg}",
            "debuggerInfo": {
                "stage": "syntax",
                "errorType": "SyntaxError",
                "line": syn_err.lineno or 1,
                "hint": f"Check Python syntax near line {syn_err.lineno or 1}: {syn_err.msg} (e.g. missing ':', indentation, or unclosed bracket).",
            },
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "testResults": [],
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }

    if _is_python_stub_only(code):
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": "Solution is still starter boilerplate. Please implement your logic first.",
            "debuggerInfo": {
                "stage": "logic",
                "errorType": "IncompleteSolutionError",
                "line": 1,
                "hint": req.debugHint or "Replace 'pass' / starter template with your implementation and return the result.",
            },
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "testResults": [],
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }

    # 2. Isolated Python Subprocess Execution with 2.5s timeout
    payload = json.dumps({
        "code": code,
        "customInput": req.customInput,
        "functionName": req.functionName,
        "testCases": [tc.model_dump() for tc in req.testCases],
    })

    try:
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-I",
            "-c",
            _PYTHON_RUNNER_HARNESS,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(payload.encode("utf-8")), timeout=2.5)
        raw_out = stdout_b.decode("utf-8", errors="replace").strip()
        raw_err = stderr_b.decode("utf-8", errors="replace").strip()
        if raw_out:
            parsed = json.loads(raw_out.splitlines()[-1])
            passed_flag = bool(parsed.get("passed"))
            err_text = parsed.get("error")
            dbg_info = None
            if not passed_flag and err_text:
                test_results = parsed.get("testResults") or []
                first_fail = next((r for r in test_results if not r.get("passed")), None)
                stage = "logic" if first_fail and not first_fail.get("error") else "runtime"
                dbg_info = {
                    "stage": stage,
                    "errorType": "WrongAnswerError" if stage == "logic" else "RuntimeError",
                    "hint": req.debugHint or "Inspect the failing test case values and trace your function step by step.",
                    "expected": first_fail.get("expected") if first_fail else None,
                    "actual": first_fail.get("actual") if first_fail else None,
                    "failingInput": first_fail.get("input") if first_fail else None,
                }
            return {
                "success": passed_flag,
                "engine": "python-game-engine",
                "passed": passed_flag,
                "output": parsed.get("output", ""),
                "error": err_text,
                "debuggerInfo": dbg_info,
                "testResults": parsed.get("testResults", []),
                "passedCount": parsed.get("passedCount", 0),
                "totalCount": parsed.get("totalCount", len(req.testCases)),
                "runtimeMs": int((time.monotonic() - t0) * 1000),
            }
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": raw_err or "Execution produced no result.",
            "testResults": [],
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }
    except asyncio.TimeoutError:
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": "TimeLimitExceeded: Execution timed out after 2500ms (possible infinite loop).",
            "testResults": [],
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }
    except Exception as exc:
        return {
            "success": False,
            "engine": "python-game-engine",
            "passed": False,
            "output": "",
            "error": f"Engine Error: {exc}",
            "testResults": [],
            "passedCount": 0,
            "totalCount": len(req.testCases),
            "runtimeMs": int((time.monotonic() - t0) * 1000),
        }
