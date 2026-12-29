import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, parse } from "./support/parser.js";

test("query: comments, strings and escapes reject malformed input and preserve U+FFFD", () => {
  const parser = createParser();
  for (const [before, after] of [
    [";a", "b\n(_)"],
    ["(a . ;x", ")\n (b))"],
    ['"a', 'b"'],
    ['"\\', '"'],
  ]) {
    const bytes = Buffer.concat([
      Buffer.from(before),
      Buffer.from([0xff]),
      Buffer.from(after),
    ]);
    const start = Buffer.byteLength(before);
    assert.deepEqual(parse(bytes).issues, [
      {
        start: `0:${start}`,
        end: `0:${start + 1}`,
        outcome: "invalid_syntax",
        reason: "invalid_encoding",
      },
    ]);
    const source = `${before}\uFFFD${after}`;
    assert.equal(parse(source).valid, true);
    for (const unit of ["\uD800", "\uDC00"]) {
      const root = parser.parse(`${before}${unit}${after}`).rootNode;
      const failures = root.descendantsOfType("invalid_encoding");
      assert.deepEqual(
        failures.map((node) => [node.startIndex, node.endIndex]),
        [[before.length, before.length + 1]],
      );
      assert.equal(root.hasError, false);
    }
    const pair = `${before}😀${after}`;
    const root = parser.parse(pair, null, {
      bufferSize: before.length + 2,
    }).rootNode;
    assert.equal(root.hasError, false);
    assert.equal(root.descendantsOfType("syntax_issue").length, 0);
    assert.equal(root.toString(), parser.parse(pair).rootNode.toString());
  }
});

test("query: adjacent decoding failures share a range within each owner", () => {
  for (const [before, after] of [
    ["", "(_)"],
    [";", ""],
    ['"', '"'],
  ]) {
    const result = parse(
      Buffer.concat([
        Buffer.from(before),
        Buffer.from([0xfe, 0xfe]),
        Buffer.from(after),
      ]),
    );
    assert.equal(result.hasError, false);
    assert.deepEqual(result.issues, [
      {
        start: `0:${before.length}`,
        end: `0:${before.length + 2}`,
        outcome: "invalid_syntax",
        reason: "invalid_encoding",
      },
    ]);
  }
});

test("query: comments continue after NUL before text, EOF or a newline", () => {
  for (const { source, end } of [
    { source: ";a\0(b)", end: 6 },
    { source: ";a\0", end: 3 },
    { source: ";\0\n(_)", end: 2 },
  ]) {
    const { cst, issues } = parse(source);
    const nul = source.indexOf("\0");
    assert.deepEqual(
      issues,
      [
        {
          start: `0:${nul}`,
          end: `0:${nul + 1}`,
          outcome: "invalid_syntax",
          reason: "invalid_character",
        },
      ],
      cst,
    );
    assert.match(cst, new RegExp(`^0:0 - 0:${end} +comment$`, "m"));
  }
});
