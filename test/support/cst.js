import assert from "node:assert/strict";

export function parseTrees(stdout, path) {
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

function sourceEndPoint(source) {
  const bytes = Buffer.from(source);
  let row = 0;
  for (const byte of bytes) if (byte === 0x0a) row++;
  return `${row}:${bytes.length - bytes.lastIndexOf(0x0a) - 1}`;
}

function readRoot(cst, expectedEnd) {
  const root =
    /^[0-9]+:[0-9]+ +- +([0-9]+:[0-9]+) +(•?)([^ \n]+)(?: |\n|$)/.exec(cst);
  assert.ok(root, "parser produced no CST root");
  assert.equal(root[1], expectedEnd, "root must reach the edited source end");
  return { kind: root[3], hasError: root[2] === "•" };
}

export function parseCst(cst, source) {
  const { kind, hasError } = readRoot(cst, sourceEndPoint(source));
  assert.ok(kind === "query" || kind === "ERROR", cst);
  const issues = [];
  const issue =
    /^(\d+:\d+) +- +(\d+:\d+) +issue: syntax_issue\n\1 +- +\2 +(incomplete_syntax|invalid_syntax)\n\1 +- +\2 +([a-z_]+)/gm;
  for (const [, start, end, outcome, reason] of cst.matchAll(issue)) {
    issues.push({ start, end, outcome, reason });
  }
  return { cst, hasError, issues, valid: !hasError && issues.length === 0 };
}
