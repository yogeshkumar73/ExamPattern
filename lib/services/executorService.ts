import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { validateLabCustomInput, type InputSpec } from '@/lib/data/labFundamentals';

export interface LabTestCase {
  input: string;
  output: string;
}

export interface LabTestCaseResult {
  index: number;
  input: string;
  expected: string;
  actual: string;
  passed: boolean;
  error?: string;
}

export interface DebuggerInfo {
  stage: 'input' | 'syntax' | 'runtime' | 'logic';
  errorType: string;
  line?: number;
  hint: string;
  expected?: string;
  actual?: string;
  failingInput?: string;
}

export interface ExecuteCodeOptions {
  testCases?: LabTestCase[];
  functionName?: string;
  sampleInput?: string;
  sampleOutput?: string;
  inputSpec?: InputSpec;
  debugHint?: string;
  isSubmit?: boolean;
}

export interface ExecuteCodeResult {
  passed: boolean;
  output: string;
  error?: string;
  runtimeMs?: number;
  passedCount?: number;
  totalCount?: number;
  testResults?: LabTestCaseResult[];
  debuggerInfo?: DebuggerInfo;
  engine?: string;
}

function splitTopLevelArgs(expr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  let esc = false;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (esc) {
      cur += ch;
      esc = false;
      continue;
    }
    if (ch === '\\') {
      cur += ch;
      esc = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) depth--;

    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseValue(raw: string): any {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null') return null;
  if (!Number.isNaN(Number(s)) && s !== '') return Number(s);
  try {
    return JSON.parse(s);
  } catch {
    if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
      return s.slice(1, -1);
    }
    try {
      return vm.runInNewContext(`(${s})`, Object.create(null), { timeout: 200 });
    } catch {
      return s;
    }
  }
}

function parseTestCaseArgs(inputStr: string): any[] {
  const s = (inputStr || '').trim();
  if (!s) return [];
  const parts = splitTopLevelArgs(s);
  if (parts.length > 0 && parts.every((p) => /^[A-Za-z_$][\w$]*\s*=/.test(p))) {
    return parts.map((p) => {
      const idx = p.indexOf('=');
      return parseValue(p.slice(idx + 1));
    });
  }
  return parts.map((p) => parseValue(p));
}

function valuesEqual(actual: any, expected: any): boolean {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Number.isNaN(actual) && Number.isNaN(expected)) return true;
    return Math.abs(actual - expected) < 1e-4;
  }
  if (actual === expected) return true;
  try {
    return JSON.stringify(actual) === JSON.stringify(expected);
  } catch {
    return String(actual).trim() === String(expected).trim();
  }
}

function formatVal(v: any): string {
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function isJsStarterStub(code: string): boolean {
  const cleaned = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return true;
  if (/^function\s+[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{\s*\}$/.test(cleaned)) return true;
  if (
    /^function\s+solve\s*\(\s*input\s*\)\s*\{\s*return\s+input\s*;?\s*\}$/.test(cleaned) &&
    code.includes('// Write your code here')
  ) {
    return true;
  }
  return false;
}

function extractDeclaredFunctionNames(code: string): string[] {
  const names: string[] = [];
  const fnRegex = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
  const varFnRegex = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g;
  let m: RegExpExecArray | null;
  while ((m = fnRegex.exec(code)) !== null) names.push(m[1]);
  while ((m = varFnRegex.exec(code)) !== null) names.push(m[1]);
  return names;
}

function extractLineFromStack(err: any): number | undefined {
  const stack = String(err?.stack || '');
  const match = stack.match(/solution\.js:(\d+)/);
  return match ? Number(match[1]) : undefined;
}

const LOCAL_PYTHON_FALLBACK_RUNNER = `
import ast, io, json, re, sys
from contextlib import redirect_stdout

payload = json.loads(sys.stdin.read())
code = payload["code"]
custom_args = payload.get("customArgs")
test_cases = payload.get("testCases") or []
func_name = payload.get("functionName")

try:
    tree = ast.parse(code)
except SyntaxError as e:
    print(json.dumps({"passed": False, "output": "", "error": f"SyntaxError (line {e.lineno or 1}): {e.msg}", "line": e.lineno or 1, "stage": "syntax", "errorType": "SyntaxError"}))
    sys.exit(0)

# Stub check
for node in tree.body:
    if isinstance(node, ast.FunctionDef):
        meaningful = [s for s in node.body if not isinstance(s, ast.Pass) and not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant) and isinstance(s.value.value, str))]
        if not meaningful:
            print(json.dumps({"passed": False, "output": "", "error": "Solution is still starter boilerplate. Replace 'pass' with your code.", "line": node.lineno, "stage": "logic", "errorType": "IncompleteSolutionError"}))
            sys.exit(0)

def parse_lit(t):
    s = (t or "").strip()
    if s == "true": return True
    if s == "false": return False
    if s == "null": return None
    try: return json.loads(s)
    except Exception: pass
    try: return ast.literal_eval(s)
    except Exception: return s

def split_args(expr):
    parts, cur, depth, q, esc = [], [], 0, None, False
    for ch in expr:
        if esc: cur.append(ch); esc = False; continue
        if ch == "\\\\": cur.append(ch); esc = True; continue
        if q:
            cur.append(ch)
            if ch == q: q = None
            continue
        if ch in ('"', "'"): q = ch; cur.append(ch); continue
        if ch in "([{": depth += 1
        elif ch in ")]}" and depth > 0: depth -= 1
        if ch == "," and depth == 0: parts.append("".join(cur).strip()); cur = []
        else: cur.append(ch)
    if cur: parts.append("".join(cur).strip())
    return [p for p in parts if p]

def parse_args(s):
    parts = split_args((s or "").strip())
    if parts and all(re.match(r"^[A-Za-z_]\\w*\\s*=", p) for p in parts):
        return [parse_lit(p.split("=", 1)[1]) for p in parts]
    return [parse_lit(p) for p in parts]

ns = {}
buf = io.StringIO()
try:
    with redirect_stdout(buf):
        exec(compile(code, "<solution>", "exec"), ns, ns)
except Exception as e:
    print(json.dumps({"passed": False, "output": buf.getvalue().strip(), "error": f"{type(e).__name__}: {e}", "stage": "runtime", "errorType": type(e).__name__}))
    sys.exit(0)

fn = ns.get(func_name) if func_name and callable(ns.get(func_name)) else None
if not fn:
    fns = [v for k, v in ns.items() if not k.startswith("_") and callable(v) and getattr(v, "__module__", None) != "builtins"]
    fn = fns[-1] if fns else None

if test_cases and fn:
    results, passed_c = [], 0
    for idx, tc in enumerate(test_cases):
        exp = parse_lit(tc.get("output", ""))
        args = parse_args(tc.get("input", ""))
        try:
            call_args = [list(a) if isinstance(a, list) else a for a in args]
            act = fn(*call_args)
            if act is None and len(call_args) == 1 and isinstance(call_args[0], list):
                act = call_args[0]
            ok = act == exp or (isinstance(act, float) and isinstance(exp, (int, float)) and abs(act - float(exp)) < 1e-4)
            if ok: passed_c += 1
            results.append({"index": idx+1, "input": tc.get("input", ""), "expected": json.dumps(exp) if not isinstance(exp, str) else exp, "actual": json.dumps(act) if not isinstance(act, str) else act, "passed": ok})
        except Exception as e:
            results.append({"index": idx+1, "input": tc.get("input", ""), "expected": str(tc.get("output", "")), "actual": "", "passed": False, "error": f"{type(e).__name__}: {e}"})
    all_ok = passed_c == len(test_cases)
    fail = next((r for r in results if not r["passed"]), None)
    err = None
    if fail:
        err = f"Test Case #{fail['index']} runtime error: {fail['error']}" if fail.get("error") else f"Test Case #{fail['index']} failed: expected {fail['expected']}, got {fail['actual']}"
    print(json.dumps({"passed": all_ok, "output": buf.getvalue().strip() or f"Verified {passed_c}/{len(test_cases)} test cases.", "error": err, "testResults": results, "passedCount": passed_c, "totalCount": len(test_cases), "stage": "logic", "errorType": "WrongAnswerError"}))
    sys.exit(0)

out = buf.getvalue().strip()
if fn and isinstance(custom_args, list) and len(custom_args) > 0:
    try:
        res = fn(*custom_args)
        if res is not None:
            out = (out + "\\n" + (json.dumps(res) if not isinstance(res, str) else res)).strip()
    except Exception as e:
        print(json.dumps({"passed": False, "output": out, "error": f"{type(e).__name__}: {e}", "stage": "runtime", "errorType": type(e).__name__}))
        sys.exit(0)

print(json.dumps({"passed": True, "output": out or "Python execution completed.", "error": None, "testResults": [], "passedCount": 1, "totalCount": 1}))
`;

async function runPythonLocalSubprocess(
  code: string,
  customArgs: any[] | undefined,
  options: ExecuteCodeOptions,
  start: number
): Promise<ExecuteCodeResult | null> {
  return new Promise((resolve) => {
    const payload = JSON.stringify({
      code,
      customArgs,
      functionName: options.functionName,
      testCases: options.testCases || [],
    });

    const child = spawn('python', ['-I', '-c', LOCAL_PYTHON_FALLBACK_RUNNER], {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 2500,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {}
      resolve({
        passed: false,
        output: '',
        error: 'TimeLimitExceeded: Execution timed out after 2500ms.',
        debuggerInfo: {
          stage: 'runtime',
          errorType: 'TimeLimitExceeded',
          hint: 'Check your loops for an infinite loop condition.',
        },
        runtimeMs: Date.now() - start,
        passedCount: 0,
        totalCount: options.testCases?.length || 0,
        engine: 'python-lab-engine',
      });
    }, 2600);

    child.on('error', () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(null);
      }
    });

    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    child.on('close', () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      try {
        const lastLine = stdout.trim().split('\n').pop() || '';
        const parsed = JSON.parse(lastLine);
        const failCase = (parsed.testResults || []).find((r: any) => !r.passed);
        resolve({
          passed: Boolean(parsed.passed),
          output: parsed.output || '',
          error: parsed.error || undefined,
          testResults: parsed.testResults || [],
          passedCount: parsed.passedCount ?? 0,
          totalCount: parsed.totalCount ?? (options.testCases?.length || 0),
          debuggerInfo: parsed.passed
            ? undefined
            : {
                stage: parsed.stage || 'runtime',
                errorType: parsed.errorType || 'PythonError',
                line: parsed.line,
                hint: options.debugHint || 'Inspect the error line and test output below.',
                expected: failCase?.expected,
                actual: failCase?.actual,
                failingInput: failCase?.input,
              },
          runtimeMs: Date.now() - start,
          engine: 'python-lab-engine',
        });
      } catch {
        resolve({
          passed: false,
          output: stdout.trim(),
          error: stderr.trim() || 'Python execution failed.',
          debuggerInfo: {
            stage: 'runtime',
            errorType: 'ExecutionError',
            hint: options.debugHint || 'Check Python syntax and indentation.',
          },
          runtimeMs: Date.now() - start,
          engine: 'python-lab-engine',
        });
      }
    });

    child.stdin.write(payload);
    child.stdin.end();
  });
}

async function runPythonViaGameEngine(
  code: string,
  input: string,
  customArgs: any[] | undefined,
  options: ExecuteCodeOptions,
  start: number
): Promise<ExecuteCodeResult> {
  const battleUrl = process.env.BATTLE_SERVICE_URL || 'http://127.0.0.1:8001';
  try {
    const res = await fetch(`${battleUrl}/api/v1/lab/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'python',
        code,
        customInput: input || '',
        functionName: options.functionName,
        sampleInput: options.sampleInput,
        sampleOutput: options.sampleOutput,
        debugHint: options.debugHint,
        testCases: options.testCases || [],
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (res.ok) {
      const data = await res.json();
      return {
        passed: Boolean(data.passed),
        output: data.output || '',
        error: data.error || undefined,
        debuggerInfo: data.debuggerInfo || undefined,
        runtimeMs: data.runtimeMs ?? Date.now() - start,
        passedCount: data.passedCount ?? 0,
        totalCount: data.totalCount ?? (options.testCases?.length || 0),
        testResults: data.testResults || [],
        engine: data.engine || 'python-game-engine',
      };
    }
  } catch {
    // Fall through to local Python subprocess if battle-service is unreachable or not restarted
  }

  const localRes = await runPythonLocalSubprocess(code, customArgs, options, start);
  if (localRes) return localRes;

  return {
    passed: false,
    output: '',
    error: 'Python Lab Engine is unreachable on this environment. Switch to JavaScript or start the Python service.',
    debuggerInfo: {
      stage: 'runtime',
      errorType: 'ServiceUnavailable',
      hint: 'Start server/battle-service or select JavaScript for browser-native VM execution.',
    },
    runtimeMs: Date.now() - start,
    passedCount: 0,
    totalCount: options.testCases?.length || 0,
    engine: 'local-fallback',
  };
}

export async function executeCodeLocal(
  language: string,
  code: string,
  input: string,
  options: ExecuteCodeOptions = {}
): Promise<ExecuteCodeResult> {
  const start = Date.now();
  const lang = (language || 'javascript').toLowerCase();
  const consoleOutput: string[] = [];

  // 1. Verify User Custom Input FIRST using InputSpec
  const inputCheck = validateLabCustomInput(options.inputSpec, input);
  if (!inputCheck.valid) {
    return {
      passed: false,
      output: '',
      error: inputCheck.error || 'Invalid user input.',
      debuggerInfo: {
        stage: 'input',
        errorType: 'InputValidationError',
        hint: inputCheck.hint || 'Check the expected input format in the Problem description.',
        failingInput: input,
      },
      runtimeMs: Date.now() - start,
      passedCount: 0,
      totalCount: options.testCases?.length || 0,
      engine: 'coding-lab-engine',
    };
  }

  if (lang === 'python') {
    return runPythonViaGameEngine(code, input, inputCheck.parsedArgs, options, start);
  }

  if (lang === 'javascript' || lang === 'typescript') {
    if (!code || !code.trim()) {
      return {
        passed: false,
        output: '',
        error: 'Code cannot be empty. Write your solution before running.',
        debuggerInfo: {
          stage: 'syntax',
          errorType: 'EmptySolutionError',
          line: 1,
          hint: 'Write your JavaScript function body before running.',
        },
        runtimeMs: Date.now() - start,
        passedCount: 0,
        totalCount: options.testCases?.length || 0,
        engine: 'coding-lab-engine-vm',
      };
    }

    if (isJsStarterStub(code)) {
      return {
        passed: false,
        output: '',
        error: 'Solution is incomplete (empty or unmodified starter template). Please write your implementation.',
        debuggerInfo: {
          stage: 'logic',
          errorType: 'IncompleteSolutionError',
          line: 2,
          hint: options.debugHint || 'Implement the function body and return the expected value.',
        },
        runtimeMs: Date.now() - start,
        passedCount: 0,
        totalCount: options.testCases?.length || 0,
        engine: 'coding-lab-engine-vm',
      };
    }

    try {
      const safeConsole = {
        log: (...args: any[]) => {
          consoleOutput.push(
            args
              .map((arg) => {
                if (typeof arg === 'object') {
                  try {
                    return JSON.stringify(arg);
                  } catch {
                    return String(arg);
                  }
                }
                return String(arg);
              })
              .join(' ')
          );
        },
        error: (...args: any[]) => safeConsole.log(...args),
        warn: (...args: any[]) => safeConsole.log(...args),
      };

      const sandbox: Record<string, any> = {
        console: safeConsole,
        input: inputCheck.normalizedInput || input,
        Math,
        JSON,
        Array,
        Object,
        String,
        Number,
        Boolean,
        Map,
        Set,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
      };

      const context = vm.createContext(sandbox);
      const script = new vm.Script(code, { filename: 'solution.js' });
      const topResult = script.runInContext(context, { timeout: 1500 });

      const declared = extractDeclaredFunctionNames(code);
      const targetName =
        (options.functionName && typeof sandbox[options.functionName] === 'function'
          ? options.functionName
          : undefined) ||
        declared.find((n) => typeof sandbox[n] === 'function');

      const testCases: LabTestCase[] =
        options.testCases && options.testCases.length > 0 ? options.testCases : [];

      if (testCases.length > 0) {
        if (!targetName || typeof sandbox[targetName] !== 'function') {
          return {
            passed: false,
            output: consoleOutput.join('\n').trim(),
            error: `FunctionNotFoundError: Expected function "${options.functionName || 'solve'}" was not defined.`,
            debuggerInfo: {
              stage: 'syntax',
              errorType: 'FunctionNotFoundError',
              line: 1,
              hint: `Make sure your function is named "${options.functionName || 'solve'}" and has valid syntax.`,
            },
            runtimeMs: Date.now() - start,
            passedCount: 0,
            totalCount: testCases.length,
            testResults: [],
            engine: 'coding-lab-engine-vm',
          };
        }

        const fn = sandbox[targetName];
        const testResults: LabTestCaseResult[] = [];
        let passedCount = 0;

        for (let i = 0; i < testCases.length; i++) {
          const tc = testCases[i];
          const expectedVal = parseValue(tc.output);
          const rawArgs = parseTestCaseArgs(tc.input);
          const clonedArgs = rawArgs.map((a) =>
            Array.isArray(a) || (a && typeof a === 'object') ? JSON.parse(JSON.stringify(a)) : a
          );

          try {
            let actual = fn(...clonedArgs);
            if (actual === undefined && clonedArgs.length === 1 && Array.isArray(clonedArgs[0])) {
              actual = clonedArgs[0];
            }
            const ok = valuesEqual(actual, expectedVal);
            if (ok) passedCount++;
            testResults.push({
              index: i + 1,
              input: tc.input,
              expected: formatVal(expectedVal),
              actual: formatVal(actual),
              passed: ok,
            });
          } catch (caseErr: any) {
            testResults.push({
              index: i + 1,
              input: tc.input,
              expected: formatVal(expectedVal),
              actual: '',
              passed: false,
              error: caseErr?.message ?? String(caseErr),
            });
          }
        }

        // Also run user's valid customInput (if provided) so they see their custom input output too
        if (input.trim()) {
          const customArgs = inputCheck.parsedArgs || parseTestCaseArgs(input);
          try {
            const customOut = fn(...customArgs);
            consoleOutput.push(`Custom Input (${input.trim()}) => ${formatVal(customOut)}`);
          } catch (cErr: any) {
            consoleOutput.push(`Custom Input Error (${input.trim()}): ${cErr?.message || cErr}`);
          }
        }

        const allPassed = passedCount === testCases.length;
        const firstFail = testResults.find((r) => !r.passed);
        const failErr = firstFail
          ? firstFail.error
            ? `Test Case #${firstFail.index} Runtime Error: ${firstFail.error}`
            : `Test Case #${firstFail.index} Failed (${firstFail.input}): Expected ${firstFail.expected}, got ${firstFail.actual}`
          : undefined;

        return {
          passed: allPassed,
          output:
            consoleOutput.join('\n').trim() ||
            `Verified ${passedCount}/${testCases.length} test case(s) via Coding Lab Engine.`,
          error: failErr,
          debuggerInfo: allPassed
            ? undefined
            : {
                stage: firstFail?.error ? 'runtime' : 'logic',
                errorType: firstFail?.error ? 'RuntimeError' : 'WrongAnswerError',
                hint:
                  options.debugHint ||
                  `Compare expected (${firstFail?.expected}) vs actual (${firstFail?.actual}) for input: ${firstFail?.input}`,
                expected: firstFail?.expected,
                actual: firstFail?.actual,
                failingInput: firstFail?.input,
              },
          runtimeMs: Date.now() - start,
          passedCount,
          totalCount: testCases.length,
          testResults,
          engine: 'coding-lab-engine-vm',
        };
      }

      // No structured testCases: run with customInput if function exists
      const outputParts = [...consoleOutput];
      if (targetName && typeof sandbox[targetName] === 'function' && input.trim()) {
        const callArgs = inputCheck.parsedArgs || parseTestCaseArgs(input);
        const fnOut = sandbox[targetName](...callArgs);
        if (fnOut !== undefined && fnOut !== null) {
          outputParts.push(formatVal(fnOut));
        }
      } else if (topResult !== undefined && topResult !== null) {
        outputParts.push(formatVal(topResult));
      }

      return {
        passed: true,
        output: outputParts.join('\n').trim() || 'Execution completed with 0 errors.',
        runtimeMs: Date.now() - start,
        passedCount: 1,
        totalCount: 1,
        engine: 'coding-lab-engine-vm',
      };
    } catch (error: any) {
      const errName = error?.name || 'Error';
      const line = extractLineFromStack(error);
      const isSyntax = errName === 'SyntaxError';
      return {
        passed: false,
        output: consoleOutput.join('\n').trim(),
        error: `${errName}${line ? ` (line ${line})` : ''}: ${error?.message ?? String(error)}`,
        debuggerInfo: {
          stage: isSyntax ? 'syntax' : 'runtime',
          errorType: errName,
          line,
          hint: isSyntax
            ? `Fix JavaScript syntax near line ${line || 1}: check brackets, parentheses, and quotes.`
            : options.debugHint || `Inspect line ${line || 1} where ${errName} occurred.`,
        },
        runtimeMs: Date.now() - start,
        passedCount: 0,
        totalCount: options.testCases?.length || 0,
        engine: 'coding-lab-engine-vm',
      };
    }
  }

  return {
    passed: false,
    output: '',
    error: `Language "${language}" cannot execute natively in the browser VM. Select JavaScript or Python for live test execution & debugging.`,
    debuggerInfo: {
      stage: 'runtime',
      errorType: 'UnsupportedRuntimeError',
      hint: 'Switch Language to JavaScript or Python to run real test cases and use the live debugger.',
    },
    runtimeMs: Date.now() - start,
    passedCount: 0,
    totalCount: options.testCases?.length || 0,
    engine: 'coding-lab-engine',
  };
}
