import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("query: completes recovery for long sequences of invalid trailing anchors", () => {
  const parser = createParser();
  const check = (source, count) => {
    const root = parser.parse(source).rootNode;
    assert.equal(root.endIndex, source.length);
    assert.equal(root.hasError, false);
    assert.equal(root.descendantsOfType("syntax_issue").length, count);
    assert.equal(root.descendantsOfType("anchor").length, count);
  };
  for (const unit of [
    "(node .)\n",
    "((a) .)\n",
    "(a/b .)\n",
    "(node [(a) .])\n",
  ]) {
    const repetitionCount = 6_000;
    check(unit.repeat(repetitionCount), repetitionCount);
  }
  const childCount = 10_000;
  check(`(parent\n${"(node .)\n".repeat(childCount)})\n`, childCount);
});
