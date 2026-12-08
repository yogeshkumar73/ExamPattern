export type InputValidationType =
  | "integer"
  | "non_negative_int"
  | "number"
  | "number_pair"
  | "number_triple"
  | "string"
  | "number_array"

export interface InputSpec {
  type: InputValidationType
  label: string
  placeholder: string
  hint: string
  required?: boolean
}

export interface FundamentalProblem {
  _id: string
  title: string
  fundamental: string
  topic: string
  difficulty: "Easy"
  category: string
  description: string
  sampleInput: string
  sampleOutput: string
  constraints: string[]
  tags: string[]
  inputSpec: InputSpec
  functionName: {
    javascript: string
    python: string
  }
  starterCode: Record<string, string>
  testCases: Array<{ input: string; output: string }>
  debugHint: string
}

export const FUNDAMENTAL_CATEGORIES = [
  "Variables & Arithmetic",
  "Conditionals (If / Else)",
  "Loops & Series",
  "Strings & Digits",
  "Arrays & Lists Basics",
] as const

export const FUNDAMENTAL_PROBLEMS: FundamentalProblem[] = [
  {
    _id: "fund_add_two",
    title: "Sum of Two Numbers",
    fundamental: "Variables & Arithmetic",
    topic: "Arithmetic Operators",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Write a small program function addNumbers(a, b) that takes two numbers a and b and returns their sum (a + b).",
    sampleInput: "a = 5, b = 7",
    sampleOutput: "12",
    constraints: ["-10000 <= a, b <= 10000"],
    tags: ["Variables", "Addition", "Beginner"],
    inputSpec: {
      type: "number_pair",
      label: "Two numbers (e.g., 5, 7)",
      placeholder: "5, 7",
      hint: "Enter two valid numbers separated by a comma or space, like: 5, 7",
    },
    functionName: { javascript: "addNumbers", python: "add_numbers" },
    starterCode: {
      javascript: "function addNumbers(a, b) {\n  // Return the sum of a and b\n  \n}",
      python: "def add_numbers(a, b):\n    # Return the sum of a and b\n    pass\n",
      java: "class Solution {\n    public int addNumbers(int a, int b) {\n        return a + b;\n    }\n}",
      cpp: "int addNumbers(int a, int b) {\n    return a + b;\n}",
    },
    testCases: [
      { input: "a = 5, b = 7", output: "12" },
      { input: "a = -3, b = 10", output: "7" },
      { input: "a = 0, b = 0", output: "0" },
    ],
    debugHint: "Check that you return `a + b` instead of concatenating strings or returning undefined.",
  },
  {
    _id: "fund_celsius_to_f",
    title: "Celsius to Fahrenheit",
    fundamental: "Variables & Arithmetic",
    topic: "Formula & Expressions",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Convert a temperature from Celsius (c) to Fahrenheit using the formula: (c * 9 / 5) + 32.",
    sampleInput: "c = 25",
    sampleOutput: "77",
    constraints: ["-273 <= c <= 1000"],
    tags: ["Math", "Formula", "Beginner"],
    inputSpec: {
      type: "number",
      label: "Temperature in Celsius (e.g., 25)",
      placeholder: "25",
      hint: "Enter a single valid number for Celsius, e.g. 0 or 25 or 37.5",
    },
    functionName: { javascript: "toFahrenheit", python: "to_fahrenheit" },
    starterCode: {
      javascript: "function toFahrenheit(c) {\n  // Formula: (c * 9 / 5) + 32\n  \n}",
      python: "def to_fahrenheit(c):\n    # Formula: (c * 9 / 5) + 32\n    pass\n",
      java: "class Solution {\n    public double toFahrenheit(double c) {\n        return (c * 9.0 / 5.0) + 32;\n    }\n}",
      cpp: "double toFahrenheit(double c) {\n    return (c * 9.0 / 5.0) + 32;\n}",
    },
    testCases: [
      { input: "c = 0", output: "32" },
      { input: "c = 25", output: "77" },
      { input: "c = 100", output: "212" },
    ],
    debugHint: "Make sure operator precedence is `(c * 9 / 5) + 32` and not `c * (9 / 5 + 32)`.",
  },
  {
    _id: "fund_even_odd",
    title: "Even or Odd Checker",
    fundamental: "Conditionals (If / Else)",
    topic: "Modulo & If-Else",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      'Given an integer n, return "Even" if n is divisible by 2, otherwise return "Odd".',
    sampleInput: "n = 8",
    sampleOutput: '"Even"',
    constraints: ["-10^6 <= n <= 10^6 (integer)"],
    tags: ["Conditionals", "Modulo", "Beginner"],
    inputSpec: {
      type: "integer",
      label: "An integer n (e.g., 8)",
      placeholder: "8",
      hint: "Enter a whole integer (no decimals or letters), e.g. 8 or -3",
    },
    functionName: { javascript: "checkEvenOdd", python: "check_even_odd" },
    starterCode: {
      javascript: 'function checkEvenOdd(n) {\n  // Return "Even" or "Odd"\n  \n}',
      python: 'def check_even_odd(n):\n    # Return "Even" or "Odd"\n    pass\n',
      java: 'class Solution {\n    public String checkEvenOdd(int n) {\n        return (n % 2 == 0) ? "Even" : "Odd";\n    }\n}',
      cpp: 'string checkEvenOdd(int n) {\n    return (n % 2 == 0) ? "Even" : "Odd";\n}',
    },
    testCases: [
      { input: "n = 8", output: '"Even"' },
      { input: "n = 7", output: '"Odd"' },
      { input: "n = 0", output: '"Even"' },
    ],
    debugHint: 'Use `n % 2 === 0` (JS) or `n % 2 == 0` (Python) and return exact strings `"Even"` or `"Odd"`.',
  },
  {
    _id: "fund_largest_three",
    title: "Largest of Three Numbers",
    fundamental: "Conditionals (If / Else)",
    topic: "Comparison Logic",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given three numbers a, b, and c, return the largest number among them.",
    sampleInput: "a = 12, b = 45, c = 27",
    sampleOutput: "45",
    constraints: ["-10^6 <= a, b, c <= 10^6"],
    tags: ["If-Else", "Comparison", "Beginner"],
    inputSpec: {
      type: "number_triple",
      label: "Three numbers (e.g., 12, 45, 27)",
      placeholder: "12, 45, 27",
      hint: "Enter exactly three numbers separated by commas, e.g. 12, 45, 27",
    },
    functionName: { javascript: "largestOfThree", python: "largest_of_three" },
    starterCode: {
      javascript: "function largestOfThree(a, b, c) {\n  // Return the largest number\n  \n}",
      python: "def largest_of_three(a, b, c):\n    # Return the largest number\n    pass\n",
      java: "class Solution {\n    public int largestOfThree(int a, int b, int c) {\n        return Math.max(a, Math.max(b, c));\n    }\n}",
      cpp: "int largestOfThree(int a, int b, int c) {\n    return max(a, max(b, c));\n}",
    },
    testCases: [
      { input: "a = 12, b = 45, c = 27", output: "45" },
      { input: "a = -5, b = -1, c = -9", output: "-1" },
      { input: "a = 10, b = 10, c = 5", output: "10" },
    ],
    debugHint: "Use `>=` when comparing `a >= b && a >= c` so duplicate maximum values are handled correctly.",
  },
  {
    _id: "fund_leap_year",
    title: "Leap Year Checker",
    fundamental: "Conditionals (If / Else)",
    topic: "Boolean Conditions",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Return true if a given year is a leap year, otherwise return false. A year is a leap year if divisible by 400, OR divisible by 4 and not by 100.",
    sampleInput: "year = 2024",
    sampleOutput: "true",
    constraints: ["1 <= year <= 9999"],
    tags: ["Boolean", "Modulo", "Beginner"],
    inputSpec: {
      type: "non_negative_int",
      label: "Year integer (e.g., 2024)",
      placeholder: "2024",
      hint: "Enter a positive integer year like 2024 or 1900",
    },
    functionName: { javascript: "isLeapYear", python: "is_leap_year" },
    starterCode: {
      javascript: "function isLeapYear(year) {\n  // Return true or false\n  \n}",
      python: "def is_leap_year(year):\n    # Return True or False\n    pass\n",
    },
    testCases: [
      { input: "year = 2024", output: "true" },
      { input: "year = 1900", output: "false" },
      { input: "year = 2000", output: "true" },
    ],
    debugHint: "Remember century years like 1900 are NOT leap years unless divisible by 400 (like 2000).",
  },
  {
    _id: "fund_sum_n",
    title: "Sum of First N Numbers",
    fundamental: "Loops & Series",
    topic: "For / While Loop",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given a non-negative integer n, calculate and return the sum 1 + 2 + ... + n using a loop.",
    sampleInput: "n = 5",
    sampleOutput: "15",
    constraints: ["0 <= n <= 10000"],
    tags: ["Loops", "Accumulator", "Beginner"],
    inputSpec: {
      type: "non_negative_int",
      label: "Non-negative integer n (e.g., 5)",
      placeholder: "5",
      hint: "Enter an integer >= 0, e.g. 5 or 10",
    },
    functionName: { javascript: "sumUpToN", python: "sum_up_to_n" },
    starterCode: {
      javascript: "function sumUpToN(n) {\n  // Sum numbers from 1 to n\n  \n}",
      python: "def sum_up_to_n(n):\n    # Sum numbers from 1 to n\n    pass\n",
    },
    testCases: [
      { input: "n = 5", output: "15" },
      { input: "n = 10", output: "55" },
      { input: "n = 0", output: "0" },
    ],
    debugHint: "Initialize `sum = 0` and loop `i` from `1` to `n` inclusive (`i <= n` or `range(1, n + 1)`).",
  },
  {
    _id: "fund_factorial",
    title: "Factorial of a Number",
    fundamental: "Loops & Series",
    topic: "Product Loop",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given a non-negative integer n, return its factorial (n!). Recall that 0! = 1 and 5! = 120.",
    sampleInput: "n = 5",
    sampleOutput: "120",
    constraints: ["0 <= n <= 12"],
    tags: ["Loops", "Factorial", "Beginner"],
    inputSpec: {
      type: "non_negative_int",
      label: "Non-negative integer n (0..12)",
      placeholder: "5",
      hint: "Enter a non-negative integer like 0, 4, or 5",
    },
    functionName: { javascript: "factorial", python: "factorial" },
    starterCode: {
      javascript: "function factorial(n) {\n  // Return n!\n  \n}",
      python: "def factorial(n):\n    # Return n!\n    pass\n",
    },
    testCases: [
      { input: "n = 5", output: "120" },
      { input: "n = 0", output: "1" },
      { input: "n = 4", output: "24" },
    ],
    debugHint: "Start `result = 1` (not 0!) so multiplying by loop index works, and return `1` when `n === 0`.",
  },
  {
    _id: "fund_fibonacci",
    title: "Nth Fibonacci Number",
    fundamental: "Loops & Series",
    topic: "Fibonacci Sequence",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given n >= 0, return the nth Fibonacci number where fib(0) = 0, fib(1) = 1, fib(2) = 1, fib(3) = 2, fib(6) = 8.",
    sampleInput: "n = 6",
    sampleOutput: "8",
    constraints: ["0 <= n <= 30"],
    tags: ["Loops", "Series", "Beginner"],
    inputSpec: {
      type: "non_negative_int",
      label: "Index n >= 0 (e.g., 6)",
      placeholder: "6",
      hint: "Enter a non-negative integer like 0, 1, 6, or 10",
    },
    functionName: { javascript: "fibonacci", python: "fibonacci" },
    starterCode: {
      javascript: "function fibonacci(n) {\n  // Return nth Fibonacci number\n  \n}",
      python: "def fibonacci(n):\n    # Return nth Fibonacci number\n    pass\n",
    },
    testCases: [
      { input: "n = 0", output: "0" },
      { input: "n = 1", output: "1" },
      { input: "n = 6", output: "8" },
    ],
    debugHint: "Handle `n <= 1` first, then iterate from `2` to `n` updating `prev` and `curr`.",
  },
  {
    _id: "fund_count_vowels",
    title: "Count Vowels in String",
    fundamental: "Strings & Digits",
    topic: "String Traversal",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given a string s, count and return the total number of vowels (a, e, i, o, u — both lowercase and uppercase).",
    sampleInput: 's = "Hello Aura"',
    sampleOutput: "5",
    constraints: ["0 <= s.length <= 1000"],
    tags: ["Strings", "Loops", "Beginner"],
    inputSpec: {
      type: "string",
      label: "Text string (e.g., Hello Aura)",
      placeholder: "Hello Aura",
      hint: "Enter a non-empty text string, e.g. Hello Aura",
    },
    functionName: { javascript: "countVowels", python: "count_vowels" },
    starterCode: {
      javascript: "function countVowels(s) {\n  // Count a, e, i, o, u (case-insensitive)\n  \n}",
      python: "def count_vowels(s):\n    # Count a, e, i, o, u (case-insensitive)\n    pass\n",
    },
    testCases: [
      { input: 's = "Hello Aura"', output: "5" },
      { input: 's = "sky"', output: "0" },
      { input: 's = "AEIOU"', output: "5" },
    ],
    debugHint: "Convert each character with `.toLowerCase()` (JS) or `.lower()` (Python) before checking `'aeiou'`.",
  },
  {
    _id: "fund_prime_check",
    title: "Check Prime Number",
    fundamental: "Strings & Digits",
    topic: "Number Theory",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given an integer n, return true if n is a prime number (n > 1 and divisible only by 1 and itself), else false.",
    sampleInput: "n = 11",
    sampleOutput: "true",
    constraints: ["-100 <= n <= 10000"],
    tags: ["Math", "Prime", "Beginner"],
    inputSpec: {
      type: "integer",
      label: "Integer n (e.g., 11)",
      placeholder: "11",
      hint: "Enter an integer like 2, 11, or 15",
    },
    functionName: { javascript: "isPrime", python: "is_prime" },
    starterCode: {
      javascript: "function isPrime(n) {\n  // Return true if n is prime, else false\n  \n}",
      python: "def is_prime(n):\n    # Return True if n is prime, else False\n    pass\n",
    },
    testCases: [
      { input: "n = 11", output: "true" },
      { input: "n = 1", output: "false" },
      { input: "n = 15", output: "false" },
    ],
    debugHint: "Numbers `<= 1` are NOT prime! Loop `i` from `2` while `i * i <= n` and check `n % i === 0`.",
  },
  {
    _id: "fund_sum_digits",
    title: "Sum of Digits",
    fundamental: "Strings & Digits",
    topic: "Digit Extraction",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given a non-negative integer n, return the sum of its digits (e.g., 1234 -> 1 + 2 + 3 + 4 = 10).",
    sampleInput: "n = 1234",
    sampleOutput: "10",
    constraints: ["0 <= n <= 10^9"],
    tags: ["Digits", "While Loop", "Beginner"],
    inputSpec: {
      type: "non_negative_int",
      label: "Non-negative integer (e.g., 1234)",
      placeholder: "1234",
      hint: "Enter a non-negative integer like 1234 or 905",
    },
    functionName: { javascript: "sumDigits", python: "sum_digits" },
    starterCode: {
      javascript: "function sumDigits(n) {\n  // Return sum of digits of n\n  \n}",
      python: "def sum_digits(n):\n    # Return sum of digits of n\n    pass\n",
    },
    testCases: [
      { input: "n = 1234", output: "10" },
      { input: "n = 905", output: "14" },
      { input: "n = 0", output: "0" },
    ],
    debugHint: "In JS, use `Math.floor(n / 10)` (not `n / 10`, which produces floats!). In Python, use `n // 10`.",
  },
  {
    _id: "fund_array_max",
    title: "Find Maximum in Array",
    fundamental: "Arrays & Lists Basics",
    topic: "Array Traversal",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given a non-empty array of numbers arr, find and return the largest element in the array.",
    sampleInput: "arr = [4, 19, 2, 33, 8]",
    sampleOutput: "33",
    constraints: ["1 <= arr.length <= 1000"],
    tags: ["Array", "Loop", "Beginner"],
    inputSpec: {
      type: "number_array",
      label: "Array of numbers (e.g., [4, 19, 2, 33, 8])",
      placeholder: "[4, 19, 2, 33, 8]",
      hint: "Enter a JSON array of numbers like [4, 19, 2, 33, 8]",
    },
    functionName: { javascript: "findMax", python: "find_max" },
    starterCode: {
      javascript: "function findMax(arr) {\n  // Return largest element in arr\n  \n}",
      python: "def find_max(arr):\n    # Return largest element in arr\n    pass\n",
    },
    testCases: [
      { input: "arr = [4, 19, 2, 33, 8]", output: "33" },
      { input: "arr = [-10, -3, -25]", output: "-3" },
      { input: "arr = [7]", output: "7" },
    ],
    debugHint: "Initialize `max = arr[0]` instead of `0`, otherwise arrays with negative numbers fail!",
  },
  {
    _id: "fund_array_even_count",
    title: "Count Even Numbers in Array",
    fundamental: "Arrays & Lists Basics",
    topic: "Array Filtering",
    difficulty: "Easy",
    category: "Fundamentals",
    description:
      "Given an array of integers arr, count how many elements are even numbers and return the count.",
    sampleInput: "arr = [1, 2, 4, 7, 10]",
    sampleOutput: "3",
    constraints: ["0 <= arr.length <= 1000"],
    tags: ["Array", "Counting", "Beginner"],
    inputSpec: {
      type: "number_array",
      label: "Array of integers (e.g., [1, 2, 4, 7, 10])",
      placeholder: "[1, 2, 4, 7, 10]",
      hint: "Enter a JSON array of integers like [1, 2, 4, 7, 10]",
    },
    functionName: { javascript: "countEvens", python: "count_evens" },
    starterCode: {
      javascript: "function countEvens(arr) {\n  // Count how many numbers in arr are even\n  \n}",
      python: "def count_evens(arr):\n    # Count how many numbers in arr are even\n    pass\n",
    },
    testCases: [
      { input: "arr = [1, 2, 4, 7, 10]", output: "3" },
      { input: "arr = [1, 3, 5]", output: "0" },
      { input: "arr = [0, -2, 8]", output: "3" },
    ],
    debugHint: "Increment `count` whenever `num % 2 === 0` (JS) or `num % 2 == 0` (Python).",
  },
]

export interface InputValidationResult {
  valid: boolean
  parsedArgs?: any[]
  normalizedInput?: string
  error?: string
  hint?: string
}

/**
 * Validates user-supplied custom input against the problem's InputSpec
 * before code execution so invalid inputs throw a clear debugger error.
 */
export function validateLabCustomInput(spec: InputSpec | undefined, rawInput: string): InputValidationResult {
  const trimmed = (rawInput || "").trim()
  if (!spec || !trimmed) {
    return { valid: true }
  }

  // Strip optional parameter prefix like `n = 5` or `arr = [1,2]`
  const stripVarNames = (s: string) =>
    s.replace(/\b[A-Za-z_]\w*\s*=\s*/g, "").trim()

  const clean = stripVarNames(trimmed)

  if (spec.type === "integer" || spec.type === "non_negative_int") {
    const num = Number(clean)
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      return {
        valid: false,
        error: `InputValidationError: Expected a whole integer, received "${trimmed}".`,
        hint: spec.hint,
      }
    }
    if (spec.type === "non_negative_int" && num < 0) {
      return {
        valid: false,
        error: `InputValidationError: Expected a non-negative integer (>= 0), received ${num}.`,
        hint: spec.hint,
      }
    }
    return { valid: true, parsedArgs: [num], normalizedInput: String(num) }
  }

  if (spec.type === "number") {
    const num = Number(clean)
    if (!Number.isFinite(num)) {
      return {
        valid: false,
        error: `InputValidationError: Expected a numeric value, received "${trimmed}".`,
        hint: spec.hint,
      }
    }
    return { valid: true, parsedArgs: [num], normalizedInput: String(num) }
  }

  if (spec.type === "number_pair" || spec.type === "number_triple") {
    const expectedCount = spec.type === "number_pair" ? 2 : 3
    const tokens = clean
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
    if (tokens.length !== expectedCount) {
      return {
        valid: false,
        error: `InputValidationError: Expected exactly ${expectedCount} numbers, got ${tokens.length} ("${trimmed}").`,
        hint: spec.hint,
      }
    }
    const nums = tokens.map(Number)
    if (nums.some((n) => !Number.isFinite(n))) {
      return {
        valid: false,
        error: `InputValidationError: All ${expectedCount} values must be valid numbers ("${trimmed}").`,
        hint: spec.hint,
      }
    }
    return { valid: true, parsedArgs: nums, normalizedInput: nums.join(", ") }
  }

  if (spec.type === "number_array") {
    try {
      const normalized = clean.startsWith("[") ? clean : `[${clean}]`
      const arr = JSON.parse(normalized)
      if (!Array.isArray(arr) || arr.length === 0 || arr.some((x) => typeof x !== "number" || !Number.isFinite(x))) {
        return {
          valid: false,
          error: `InputValidationError: Expected a non-empty array of numbers, received "${trimmed}".`,
          hint: spec.hint,
        }
      }
      return { valid: true, parsedArgs: [arr], normalizedInput: JSON.stringify(arr) }
    } catch {
      return {
        valid: false,
        error: `InputValidationError: Malformed array input "${trimmed}".`,
        hint: spec.hint,
      }
    }
  }

  if (spec.type === "string") {
    const unquoted =
      (clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))
        ? clean.slice(1, -1)
        : clean
    if (!unquoted) {
      return {
        valid: false,
        error: `InputValidationError: Expected a non-empty string input.`,
        hint: spec.hint,
      }
    }
    return { valid: true, parsedArgs: [unquoted], normalizedInput: JSON.stringify(unquoted) }
  }

  return { valid: true }
}
