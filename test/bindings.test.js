import assert from "node:assert/strict";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-query";
import Parser from "tree-sitter";

test("Node.js language parses query patterns and exposes node metadata", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  assert.equal(parser.getLanguage(), language);
  const source = "; hello\n(identifier) @name\n";
  const root = parser.parse(source).rootNode;
  assert.equal(root.type, "query");
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  assert.ok(
    language.nodeTypeInfo.some((node) => node.type === "query" && node.named),
  );
});

test("Node.js packaged highlights capture query comments", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  const root = parser.parse("; hello\n").rootNode;
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query.captures(root).map(({ name, node }) => [name, node.text]),
    [
      ["comment", ";"],
      ["comment", " hello"],
    ],
  );
});
