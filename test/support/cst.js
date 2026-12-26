import assert from "node:assert/strict";

function parseTrees(stdout, path) {
  const parsed = [];
  let lines = [];
  for (const line of stdout.split("\n")) {
    if (
      line.startsWith(path) &&
      /^[ \t]+Parse:[ \t]/.test(line.slice(path.length))
    ) {
      parsed.push(lines.join("\n"));
      lines = [];
    } else if (!/^[ \t]*Edit:[ \t]/.test(line)) {
      lines.push(line);
    }
  }
  return parsed;
}

function parseCst(cst, source) {
  const rootRange =
    /^[0-9]+:[0-9]+ +- +([0-9]+):([0-9]+) +(•?)(query|ERROR)( |\n|$)/.exec(cst);
  assert.ok(rootRange, cst);
  const bytes = Buffer.from(source);
  const newlineByte = 0x0a;
  let row = 0;
  for (const byte of bytes) if (byte === newlineByte) row += 1;
  assert.deepEqual(
    rootRange.slice(1, 3).map(Number),
    [row, bytes.length - bytes.lastIndexOf(newlineByte) - 1],
    "root must reach the edited source end",
  );
  const issues = [];
  const issue =
    /^(\d+:\d+) +- +(\d+:\d+) +issue: syntax_issue\n\1 +- +\2 +(incomplete_syntax|invalid_syntax)\n\1 +- +\2 +([a-z_]+)/gm;
  for (const [, start, end, outcome, reason] of cst.matchAll(issue)) {
    issues.push({ start, end, outcome, reason });
  }
  const hasError = rootRange[3] === "•";
  return { cst, hasError, issues, valid: !hasError && issues.length === 0 };
}

export { parseCst, parseTrees };
