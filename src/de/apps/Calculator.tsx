import { createSignal } from "solid-js";

/** Safe arithmetic evaluator: tokenize, then shunting-yard. No eval(). */
export function evaluateExpression(input: string): number {
  const tokens: Array<number | string> = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === " " || ch === ",") {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < input.length && /[0-9.]/.test(input[j]!)) j += 1;
      const text = input.slice(i, j);
      const value = Number(text);
      if (!Number.isFinite(value)) throw new Error(`bad number ${text}`);
      tokens.push(value);
      i = j;
      continue;
    }
    if ("+-*/()%".includes(ch)) {
      tokens.push(ch === "x" ? "*" : ch);
      i += 1;
      continue;
    }
    if (ch === "x") {
      tokens.push("*");
      i += 1;
      continue;
    }
    throw new Error(`unexpected character ${ch}`);
  }
  if (tokens.length === 0) throw new Error("empty expression");

  const precedence: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 3 };
  const output: Array<number | string> = [];
  const operators: string[] = [];
  let expectOperand = true;
  for (const token of tokens) {
    if (typeof token === "number") {
      output.push(token);
      expectOperand = false;
      continue;
    }
    if (token === "(") {
      operators.push(token);
      expectOperand = true;
      continue;
    }
    if (token === ")") {
      let found = false;
      while (operators.length > 0) {
        const top = operators.pop()!;
        if (top === "(") {
          found = true;
          break;
        }
        output.push(top);
      }
      if (!found) throw new Error("mismatched parentheses");
      expectOperand = false;
      continue;
    }
    if (token === "%") {
      output.push("%");
      continue;
    }
    if (expectOperand && token === "-") {
      output.push(0);
    }
    while (operators.length > 0) {
      const top = operators[operators.length - 1]!;
      if (top === "(" || precedence[top]! < precedence[token]!) break;
      output.push(operators.pop()!);
    }
    operators.push(token);
    expectOperand = true;
  }
  while (operators.length > 0) {
    const top = operators.pop()!;
    if (top === "(") throw new Error("mismatched parentheses");
    output.push(top);
  }

  const stack: number[] = [];
  for (const token of output) {
    if (typeof token === "number") {
      stack.push(token);
      continue;
    }
    if (token === "%") {
      const a = stack.pop();
      if (a === undefined) throw new Error("bad expression");
      stack.push(a / 100);
      continue;
    }
    const b = stack.pop();
    const a = stack.pop();
    if (a === undefined || b === undefined) throw new Error("bad expression");
    if (token === "+") stack.push(a + b);
    else if (token === "-") stack.push(a - b);
    else if (token === "*") stack.push(a * b);
    else if (token === "/") {
      if (b === 0) throw new Error("division by zero");
      stack.push(a / b);
    }
  }
  if (stack.length !== 1) throw new Error("bad expression");
  return stack[0]!;
}

const KEYS = [
  "C", "(", ")", "/",
  "7", "8", "9", "*",
  "4", "5", "6", "-",
  "1", "2", "3", "+",
  "0", ".", "%", "=",
];

export function CalculatorApp() {
  const [expr, setExpr] = createSignal("");
  const [result, setResult] = createSignal<string | null>(null);
  const [failed, setFailed] = createSignal(false);

  const press = (key: string): void => {
    setFailed(false);
    if (key === "C") {
      setExpr("");
      setResult(null);
      return;
    }
    if (key === "=") {
      try {
        const value = evaluateExpression(expr());
        setResult(String(Number(value.toPrecision(12))));
      } catch {
        setFailed(true);
        setResult("Error");
      }
      return;
    }
    setResult(null);
    setExpr((previous) => previous + key);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const key = event.key;
    if (/^[0-9.+\-*/()%]$/.test(key)) {
      event.preventDefault();
      press(key);
    } else if (key === "x") {
      press("*");
    } else if (key === "Enter" || key === "=") {
      event.preventDefault();
      press("=");
    } else if (key === "Backspace") {
      event.preventDefault();
      setExpr((previous) => previous.slice(0, -1));
      setResult(null);
    } else if (key === "Escape") {
      press("C");
    }
  };

  return (
    <div
      class="flex h-full flex-col bg-[#0b0e16] p-3 outline-none"
      tabindex="0"
      aria-label="Calculator"
      onKeyDown={onKeyDown}
    >
      <div class="flex min-h-[64px] flex-col items-end justify-end px-2 pb-2">
        <div class="min-h-[18px] text-[12px] text-white/40">{expr() || " "}</div>
        <div
          class={`font-display text-[34px] leading-tight ${failed() ? "text-[#ff7b72]" : "text-white"}`}
        >
          {result() ?? expr() ?? "0"}
        </div>
      </div>
      <div class="grid flex-1 grid-cols-4 gap-1.5">
        {KEYS.map((key) => (
          <button
            type="button"
            class={`rounded-lg text-[15px] transition-colors ${
              key === "="
                ? "font-semibold text-black hover:brightness-110"
                : key === "C"
                  ? "bg-white/[0.07] text-[#ff9d8a] hover:bg-white/[0.12]"
                  : ["+", "-", "*", "/", "(", ")", "%"].includes(key)
                    ? "bg-white/[0.07] text-white/80 hover:bg-white/[0.12]"
                    : "bg-white/[0.04] text-white hover:bg-white/[0.10]"
            }`}
            style={key === "=" ? { background: "var(--pluto-accent, #c6c6c6)" } : undefined}
            onClick={() => press(key)}
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  );
}
