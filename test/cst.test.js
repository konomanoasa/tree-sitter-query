import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-query";
import Parser from "tree-sitter";
import { root } from "../scripts/tree-sitter.js";
import { parseCst, parseTrees } from "./support/cst.js";
import { parse } from "./support/parser.js";

function parseCorpus(text) {
  const sections = text.split("==================\n");
  assert.equal(sections.shift(), "", "corpus must begin with a header");
  assert.equal(sections.length % 2, 0, "corpus headers must be paired");
  const cases = [];
  for (let index = 0; index < sections.length; index += 2) {
    const [name, ...attributes] = sections[index].trimEnd().split("\n");
    assert.ok(name, "corpus case must have a name");
    for (const attribute of attributes) {
      assert.ok(
        attribute === ":cst" || attribute === ":error",
        `unsupported corpus attribute: ${attribute}`,
      );
    }
    const body = sections[index + 1];
    const end = body.lastIndexOf("\n---\n");
    assert.notEqual(end, -1, `${name}: missing output separator`);
    const source = body.slice(0, end);
    assert.ok(
      !source.endsWith("\r"),
      `${name}: a trailing CR would be stripped by the corpus reader`,
    );
    cases.push({ name, source });
  }
  return cases;
}

const corpusDirectory = join(root, "test/corpus");
for (const file of readdirSync(corpusDirectory).sort()) {
  assert.ok(file.endsWith(".txt"), `unexpected corpus entry: ${file}`);
  const entries = parseCorpus(
    readFileSync(join(corpusDirectory, file), "utf8"),
  );
  for (const { name, source } of entries) {
    test(`query: corpus source coverage and fresh determinism: ${file}: ${name}`, () => {
      assert.equal(parse(source).hasError, false, source);
    });
  }
}

test("query: corpus inputs retain BOM NUL CRLF and surrounding whitespace", () => {
  const text = [
    "==================\nEmpty\n==================\n\n---\n(query)\n\n",
    "==================\nLayout\n:cst\n==================\n",
    "\uFEFF \t\r\n---\n(node)\n\n\n---\nignored output\n\n",
    "==================\nNUL\n:error\n==================\n",
    "\n(node)\0(other)\n---\n",
  ].join("");
  assert.deepEqual(parseCorpus(text), [
    { name: "Empty", source: "" },
    { name: "Layout", source: "\uFEFF \t\r\n---\n(node)\n\n" },
    { name: "NUL", source: "\n(node)\0(other)" },
  ]);
});

test("query: corpus input reader rejects unsupported conditions and framing", () => {
  for (const text of [
    "not a corpus file",
    "==================\nUnclosed header\n",
    "==================\nSkipped\n:skip\n==================\n(node)\n---\n",
    "==================\nNo separator\n==================\n(node)\n",
    "==================\nTrailing CR\n==================\n(node)\r\n---\n",
  ]) {
    assert.throws(() => parseCorpus(text), { code: "ERR_ASSERTION" }, text);
  }
});

test("query: layout uses C locale whitespace outside strings and comments", () => {
  for (const [whitespace, valid] of [
    [" ", true],
    ["\t", true],
    ["\n", true],
    ["\v", true],
    ["\f", true],
    ["\r", true],
    ["\u0085", false],
    ["\u00a0", false],
    ["\u1680", false],
    ["\u2000", false],
    ["\u200a", false],
    ["\u200b", false],
    ["\u2028", false],
    ["\u2029", false],
    ["\u202f", false],
    ["\u205f", false],
    ["\u3000", false],
  ]) {
    const source = `(node)${whitespace}(other)`;
    const result = parse(source);
    assert.equal(result.valid, valid, JSON.stringify(source));
  }
});

test("query: alternation metadata separates issues from regular members", () => {
  const nodeTypes = JSON.parse(
    readFileSync(join(root, "src", "node-types.json"), "utf8"),
  );
  const alternation = nodeTypes.find((node) => node.type === "alternation");
  assert.deepEqual(alternation.fields.issue, {
    multiple: true,
    required: false,
    types: [{ type: "syntax_issue", named: true }],
  });
  assert.deepEqual(alternation.children, {
    multiple: true,
    required: false,
    types: [
      { type: "call", named: true },
      { type: "directive", named: true },
      { type: "field_constraint", named: true },
      { type: "pattern", named: true },
      { type: "predicate", named: true },
    ],
  });
});

test("query: field lookups return direct children but not the fields of nested nodes", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  for (const { source, type, fields } of [
    {
      source: "[]",
      type: "pattern",
      fields: { body: "[]", issue: null },
    },
    {
      source: '(node/"\n")',
      type: "supertype",
      fields: { subtype: '"\n"', issue: null },
    },
    {
      source: "(#eq @x)",
      type: "call",
      fields: { name: "eq", issue: "", argument: "@x" },
    },
    {
      source: "(MISSING field: (_))",
      type: "missing_node",
      fields: { type: null, issue: "" },
    },
    {
      source: "((identifier) @)",
      type: "capture",
      fields: { issue: "", name: null },
    },
    {
      source: "((identifier) @x)",
      type: "capture",
      fields: { issue: null, name: "x" },
    },
    {
      source: "(MISSING expression/name)",
      type: "missing_node",
      fields: { type: "expression/name", supertype: null, subtype: null },
    },
    {
      source: "(MISSING expression/name)",
      type: "supertype",
      fields: { supertype: "expression", subtype: "name" },
    },
    {
      source: "((node)+ é @name)",
      type: "group",
      fields: { body: null, quantifier: null, issue: null, capture: null },
    },
    {
      source: "((node)+ é @name)",
      type: "pattern",
      fields: { body: "((node)+ é @name)", issue: null },
    },
    {
      source: "(node é/name)",
      type: "node_pattern",
      fields: { node: "node é/name", issue: null, subtype: null },
    },
  ]) {
    const [node] = parser.parse(source).rootNode.descendantsOfType(type);
    for (const [field, expected] of Object.entries(fields)) {
      assert.equal(
        node.childForFieldName(field)?.text ?? null,
        expected,
        `${source}: ${type}.${field}`,
      );
    }
  }
});

test("query: CST output separates repeated parses without consuming source display lines", () => {
  const output = [
    "0:0 - 1:0 query",
    "0:0 - 0:6   string `a日`",
    "input.scm Parse: 1 ms",
    "0:0 - 1:0 •ERROR",
    "input.scm is source text",
    "input.scm Parse: 2 ms",
    " Edit: 0.01 ms",
  ].join("\n");
  assert.deepEqual(parseTrees(output, "input.scm"), [
    "0:0 - 1:0 query\n0:0 - 0:6   string `a日`",
    "0:0 - 1:0 •ERROR\ninput.scm is source text",
  ]);
});

test("query: root completeness uses UTF-8 bytes and retains hidden recovery markers", () => {
  for (const { source, cst, hasError } of [
    { source: "", cst: "0:0 - 0:0 query", hasError: false },
    { source: '"日"', cst: "0:0 - 0:5 query", hasError: false },
    { source: '(a)\r\n"日', cst: "0:0 - 1:4 •query", hasError: true },
    { source: ")\n", cst: "0:0 - 1:0 •ERROR", hasError: true },
  ]) {
    assert.deepEqual(parseCst(cst, source), {
      cst,
      hasError,
      issues: [],
      valid: !hasError,
    });
  }
  for (const cst of ["", "0:0 - 0:3 query", "0:0 - 0:4 query"]) {
    assert.throws(() => parseCst(cst, '"日"'), { code: "ERR_ASSERTION" }, cst);
  }
});
