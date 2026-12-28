const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function parseLiteral(token: string): unknown {
  const trimmed = token.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  if (trimmed === "null") {
    return null;
  }
  const asNumber = Number(trimmed);
  if (!Number.isNaN(asNumber) && trimmed !== "") {
    return asNumber;
  }
  return trimmed;
}

function isStandaloneLiteral(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) {
    return false;
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.length >= 2;
  }
  if (trimmed === "true" || trimmed === "false" || trimmed === "null") {
    return true;
  }
  const asNumber = Number(trimmed);
  return !Number.isNaN(asNumber) && trimmed !== "";
}

function compareValues(left: unknown, right: unknown): boolean {
  if (typeof left === "number" && typeof right === "number") {
    return left === right;
  }
  return String(left ?? "") === String(right ?? "");
}

export function extractExpressionVariableNames(expression: string): string[] {
  const names = new Set<string>();
  const raw = expression.trim().replace(/^if\s+/i, "").trim();
  if (!raw) {
    return [];
  }
  if (isStandaloneLiteral(raw)) {
    return [];
  }
  const comparisonMatch = raw.match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(==|!=|>=|<=|>|<|=)\s*(.+)$/);
  if (comparisonMatch) {
    names.add(comparisonMatch[1]);
    return Array.from(names);
  }
  if (IDENTIFIER_PATTERN.test(raw)) {
    names.add(raw);
  }
  return Array.from(names);
}

export function validateExpressionSyntax(
  expression: string,
  options?: { allowLiteral?: boolean },
): { valid: boolean; error?: string } {
  const raw = expression.trim();
  if (!raw) {
    return { valid: true };
  }
  const cleaned = raw.replace(/^if\s+/i, "").trim();
  if (options?.allowLiteral && isStandaloneLiteral(cleaned)) {
    return { valid: true };
  }
  const comparisonMatch = cleaned.match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(==|!=|>=|<=|>|<|=)\s*(.+)$/);
  if (comparisonMatch) {
    return { valid: true };
  }
  if (IDENTIFIER_PATTERN.test(cleaned)) {
    return { valid: true };
  }
  return {
    valid: false,
    error: options?.allowLiteral
      ? "Use a literal, variable comparisons (e.g. status == \"ok\"), or a single variable name."
      : "Use variable comparisons (e.g. status == \"ok\") or a single variable name.",
  };
}

export function evaluateExpression(
  expression: string,
  context: Record<string, unknown>,
): { passed: boolean; value: unknown; reason: string } {
  const raw = expression.trim();
  if (!raw) {
    return { passed: true, value: true, reason: "empty expression" };
  }
  const cleaned = raw.replace(/^if\s+/i, "").trim();
  if (isStandaloneLiteral(cleaned)) {
    const value = parseLiteral(cleaned);
    return { passed: true, value, reason: `literal ${String(value)}` };
  }
  const comparisonMatch = cleaned.match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(==|!=|>=|<=|>|<|=)\s*(.+)$/);
  if (comparisonMatch) {
    const key = comparisonMatch[1];
    const operator = comparisonMatch[2];
    const expected = parseLiteral(comparisonMatch[3]);
    const actual = context[key];
    let passed = false;
    if (operator === "==" || operator === "=") {
      passed = compareValues(actual, expected);
    } else if (operator === "!=") {
      passed = !compareValues(actual, expected);
    } else {
      const actualNum = Number(actual);
      const expectedNum = Number(expected);
      if (Number.isNaN(actualNum) || Number.isNaN(expectedNum)) {
        return { passed: false, value: false, reason: `${key} requires numeric values for ${operator}` };
      }
      if (operator === ">") {
        passed = actualNum > expectedNum;
      } else if (operator === "<") {
        passed = actualNum < expectedNum;
      } else if (operator === ">=") {
        passed = actualNum >= expectedNum;
      } else if (operator === "<=") {
        passed = actualNum <= expectedNum;
      }
    }
    return {
      passed,
      value: passed,
      reason: `${key} (${String(actual ?? "undefined")}) ${operator} ${String(expected)}`,
    };
  }
  if (IDENTIFIER_PATTERN.test(cleaned)) {
    const value = context[cleaned];
    const passed = Boolean(value);
    return { passed, value, reason: `${cleaned} is ${passed ? "truthy" : "falsy"}` };
  }
  return { passed: false, value: false, reason: "invalid expression syntax" };
}

export function coerceVariableValue(variableType: string, raw: string): unknown {
  if (variableType === "boolean") {
    const lowered = raw.trim().toLowerCase();
    if (lowered === "true" || lowered === "1") {
      return true;
    }
    if (lowered === "false" || lowered === "0") {
      return false;
    }
    return Boolean(raw);
  }
  if (variableType === "number") {
    const num = Number(raw);
    return Number.isNaN(num) ? 0 : num;
  }
  return raw;
}
