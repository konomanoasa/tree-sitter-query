import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-query";
import Parser from "tree-sitter";
import { root } from "../scripts/tree-sitter.js";
import { assertEditRoundTrip, parse } from "./support/parser.js";

test("query: comments, strings and escapes reject malformed input and preserve U+FFFD", () => {
  const parser = new Parser();
  parser.setLanguage(language);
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

test("query: names use C locale characters in every identifier context", () => {
  for (const [name, valid] of [
    ["A0_z.x-", true],
    ["0name", true],
    ["-name", true],
    ["é", false],
    ["aé", false],
    ["日", false],
    ["١", false],
    ["𐐀", false],
    ["e\u0301", false],
    ["😀", false],
  ]) {
    for (const source of [
      `(${name})`,
      `${name}: (_)`,
      `(node !${name})`,
      `(_) @${name}`,
      `(#${name}?)`,
      `(#${name}!)`,
      `(.${name}?)`,
      `(.${name}!)`,
      `(#custom? ${name})`,
      `(node/${name})`,
      `(MISSING ${name})`,
    ]) {
      const result = parse(source);
      assert.equal(result.valid, valid, `${source}\n${result.cst}`);
    }
  }
});

test("query: comment spans retain a final CR unless it starts CRLF", () => {
  for (const [source, end] of [
    [";a\r", 3],
    [";a\r\n", 2],
    [";a\r\r\n", 3],
  ]) {
    const { cst, hasError } = parse(source);
    assert.equal(hasError, false, cst);
    assert.match(cst, new RegExp(`^0:0 - 0:${end} +comment$`, "m"));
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

test("query: completes recovery for long sequences of invalid trailing anchors", () => {
  const parser = new Parser();
  parser.setLanguage(language);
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

test("query: trailing anchors require a matching child in the same node pattern", () => {
  for (const calls of [
    "((#check?))",
    "[(#check?)]",
    "(((#check? @unresolved)))",
    '((#check? "text" _name))',
    "((#check?))? @x",
    "[[(#check?)] ((#other!))]",
    "field: inner: ((#check?))",
  ]) {
    for (const [source, valid] of [
      [`(node ${calls})`, true],
      [`(node . ${calls})`, true],
      [`(node ${calls} .)`, false],
      [`(other) (node ${calls} .)`, false],
      [`(node ${calls} .) (other)`, false],
      [`(node (child)? ${calls} .)`, true],
      [`(node ${calls} (child)* .)`, true],
    ]) {
      const result = parse(source);
      assert.equal(result.valid, valid, `${source}\n${result.cst}`);
    }
  }
});

test("query: anchors retain child patterns across calls, comments and field constraints", () => {
  const patterns = [
    "_",
    "(child)",
    '"token"',
    "[(child) _]",
    "((a) (b))",
    "field: (_)",
    "((#check?) (child)?)",
    "[(#check?) field: _*]",
    "field: ([((#check?)) inner: ((child)*)])",
  ];
  const annotations = [
    "",
    "(#check? @unresolved)",
    "(#set! key value)",
    "; note\n",
  ];
  for (const child of patterns) {
    for (const annotation of annotations) {
      for (const source of [
        `(parent ${annotation} . ${annotation} ${child} ${annotation} . ${annotation})`,
        `(parent ${child} ${annotation} . ${annotation} ${child})`,
      ]) {
        const result = parse(source);
        assert.equal(result.valid, true, `${source}\n${result.cst}`);
      }
    }
  }
});

test("query: parses the shipped highlight query as query source", () => {
  const result = parse(
    readFileSync(join(root, "queries/highlights.scm"), "utf8"),
  );
  assert.equal(result.valid, true, result.cst);
});

const syntaxEdits = [
  {
    name: "predicate marker with an existing argument",
    initial: "(#eq? @x)",
    edit: { byte: 4, deleteBytes: 1, insert: "" },
    expected: "(#eq @x)",
    valid: false,
  },
  {
    name: "directive marker",
    initial: "(#eq!)",
    edit: { byte: 4, deleteBytes: 1, insert: "" },
    expected: "(#eq)",
    valid: false,
  },
  {
    name: "argument capture name before a closing parenthesis",
    initial: "(#eq? @x)",
    edit: { byte: 7, deleteBytes: 1, insert: "" },
    expected: "(#eq? @)",
    valid: false,
  },
  {
    name: "predicate prefix changes from hash to dot",
    initial: "(node . (#check?))",
    edit: { byte: 9, deleteBytes: 1, insert: "." },
    expected: "(node . (.check?))",
    valid: true,
  },
  {
    name: "directive prefix changes from hash to dot",
    initial: "(#set! injection.language query)",
    edit: { byte: 1, deleteBytes: 1, insert: "." },
    expected: "(.set! injection.language query)",
    valid: true,
  },
  {
    name: "node name",
    initial: "(node)",
    edit: {
      byte: 1,
      deleteBytes: 4,
      insert: "_",
    },
    expected: "(_)",
    valid: true,
  },
  {
    name: "top-level field chain",
    initial: "field: (node) @x",
    edit: {
      byte: 7,
      deleteBytes: 0,
      insert: "inner: ",
    },
    expected: "field: inner: (node) @x",
    valid: true,
  },
  {
    name: "group field constraint",
    initial: "((node) (child))",
    edit: {
      byte: 8,
      deleteBytes: 0,
      insert: "field: ",
    },
    expected: "((node) field: (child))",
    valid: true,
  },
  {
    name: "alternant field constraint",
    initial: "[(node) (child)]",
    edit: {
      byte: 8,
      deleteBytes: 0,
      insert: "field: ",
    },
    expected: "[(node) field: (child)]",
    valid: true,
  },
  {
    name: "final CR becomes the start of CRLF after a comment",
    initial: ";a\r",
    edit: { byte: 3, deleteBytes: 0, insert: "\n(_)" },
    expected: ";a\r\n(_)",
    valid: true,
  },
  {
    name: "carriage return inside a comment",
    initial: ";a b\n(_)",
    edit: {
      byte: 2,
      deleteBytes: 1,
      insert: "\r",
    },
    expected: ";a\rb\n(_)",
    valid: true,
  },
  {
    name: "string content",
    initial: '((node) (#custom? "text"))',
    edit: {
      byte: 22,
      deleteBytes: 1,
      insert: "",
    },
    expected: '((node) (#custom? "tex"))',
    valid: true,
  },

  {
    name: "ASCII capture name replaced by a non-ASCII name",
    initial: "(node) @name",
    edit: { byte: 8, deleteBytes: 4, insert: "é" },
    expected: "(node) @é",
    valid: false,
  },
  {
    name: "newline separating a comment from a string containing NUL",
    initial: ';a\n(#custom? "a\0b")',
    edit: { byte: 2, deleteBytes: 1, insert: "" },
    expected: ';a(#custom? "a\0b")',
    valid: false,
  },
  {
    name: "newline before comment-like string content and NUL",
    initial: '";x\0"',
    edit: { byte: 1, deleteBytes: 0, insert: "\n" },
    expected: '"\n;x\0"',
    valid: false,
  },
  {
    name: "newline before comment-like predicate argument and NUL",
    initial: '(#custom? ";x\0")',
    edit: { byte: 11, deleteBytes: 0, insert: "\n" },
    expected: '(#custom? "\n;x\0")',
    valid: false,
  },
  {
    name: "newline before comment-like directive argument and NUL",
    initial: '(#custom! ";x\0")',
    edit: { byte: 11, deleteBytes: 0, insert: "\n" },
    expected: '(#custom! "\n;x\0")',
    valid: false,
  },
  {
    name: "newline before comment-like subtype and NUL",
    initial: '(node/";x\0")',
    edit: { byte: 7, deleteBytes: 0, insert: "\n" },
    expected: '(node/"\n;x\0")',
    valid: false,
  },
  {
    name: "escape before a string newline and comment-like content",
    initial: '"\\\n;x\0"',
    edit: { byte: 1, deleteBytes: 1, insert: "" },
    expected: '"\n;x\0"',
    valid: false,
  },
  {
    name: "node delimiter",
    initial: "(node)",
    edit: {
      byte: 5,
      deleteBytes: 1,
      insert: "",
    },
    expected: "(node",
    valid: false,
  },
  {
    name: "adjacent bare wildcards",
    initial: "_ _ @second",
    edit: {
      byte: 1,
      deleteBytes: 1,
      insert: "",
    },
    expected: "__ @second",
    valid: true,
  },
  {
    name: "bare wildcard beside a field",
    initial: "_ field: (x)",
    edit: {
      byte: 1,
      deleteBytes: 1,
      insert: "",
    },
    expected: "_field: (x)",
    valid: true,
  },
  {
    name: "wildcard inserted before a field name",
    initial: "field: (x)",
    edit: {
      byte: 0,
      deleteBytes: 0,
      insert: "_",
    },
    expected: "_field: (x)",
    valid: true,
  },
  {
    name: "leading underscore in a node name",
    initial: "(x)",
    edit: {
      byte: 1,
      deleteBytes: 0,
      insert: "_",
    },
    expected: "(_x)",
    valid: true,
  },
  {
    name: "wildcard cannot become a field name",
    initial: "(node _ (_))",
    edit: {
      byte: 7,
      deleteBytes: 0,
      insert: ":",
    },
    expected: "(node _: (_))",
    valid: false,
  },
  {
    name: "anchor before a call",
    initial: "(node (#check?))",
    edit: {
      byte: 6,
      deleteBytes: 0,
      insert: ". ",
    },
    expected: "(node . (#check?))",
    valid: true,
  },
  {
    name: "first child after an anchor and a comment",
    initial: "(a . ;)\n (b))",
    edit: { byte: 9, deleteBytes: 3, insert: "" },
    expected: "(a . ;)\n )",
    valid: false,
  },
  {
    name: "leading anchor becomes a sibling anchor before a comment",
    initial: "(a . ;)\n (b))",
    edit: { byte: 3, deleteBytes: 0, insert: "(c) " },
    expected: "(a (c) . ;)\n (b))",
    valid: true,
  },
  {
    name: "call between anchors",
    initial: "(node . (#check?) . (child))",
    edit: {
      byte: 8,
      deleteBytes: 9,
      insert: "",
    },
    expected: "(node .  . (child))",
    valid: false,
  },
  {
    name: "last matching child in a group before a trailing anchor",
    initial: "(node ((#check?) (child)) .)",
    edit: {
      byte: 17,
      deleteBytes: 7,
      insert: "",
    },
    expected: "(node ((#check?) ) .)",
    valid: false,
  },
  {
    name: "last matching child in an alternation before a trailing anchor",
    initial: "(node [(#check?) (child)] .)",
    edit: {
      byte: 17,
      deleteBytes: 7,
      insert: "",
    },
    expected: "(node [(#check?) ] .)",
    valid: false,
  },
  {
    name: "missing node type cannot become a field name",
    initial: "(MISSING field (_))",
    edit: {
      byte: 14,
      deleteBytes: 0,
      insert: ":",
    },
    expected: "(MISSING field: (_))",
    valid: false,
  },
  {
    name: "wildcard becomes a supertype name",
    initial: "(_)",
    edit: {
      byte: 2,
      deleteBytes: 0,
      insert: "/node",
    },
    expected: "(_/node)",
    valid: true,
  },
  {
    name: "missing marker cannot become a supertype name",
    initial: "(MISSING)",
    edit: {
      byte: 8,
      deleteBytes: 0,
      insert: "/node",
    },
    expected: "(MISSING/node)",
    valid: false,
  },
  {
    name: "missing node supertype",
    initial: "(MISSING type)",
    edit: {
      byte: 13,
      deleteBytes: 0,
      insert: "/subtype",
    },
    expected: "(MISSING type/subtype)",
    valid: true,
  },
  {
    name: "missing type before a child",
    initial: "(MISSING node (_))",
    edit: {
      byte: 9,
      deleteBytes: 5,
      insert: "",
    },
    expected: "(MISSING (_))",
    valid: false,
  },
  {
    name: "capture name",
    initial: "(node) @capture",
    edit: {
      byte: 8,
      deleteBytes: 7,
      insert: "",
    },
    expected: "(node) @",
    valid: false,
  },
  {
    name: "alternation delimiter",
    initial: "[(node)] @set",
    edit: {
      byte: 0,
      deleteBytes: 1,
      insert: "(",
    },
    expected: "((node)] @set",
    valid: false,
  },
  {
    name: "comment prefix",
    initial: "; text\r\n(node)",
    edit: {
      byte: 0,
      deleteBytes: 1,
      insert: "",
    },
    expected: " text\r\n(node)",
    valid: false,
  },
  {
    name: "anchored child",
    initial: "(node . (_) !absent)",
    edit: {
      byte: 8,
      deleteBytes: 3,
      insert: "",
    },
    expected: "(node .  !absent)",
    valid: false,
  },
  {
    name: "anchored sibling",
    initial: "((_) . (_) (#check?))",
    edit: {
      byte: 7,
      deleteBytes: 3,
      insert: "",
    },
    expected: "((_) .  (#check?))",
    valid: true,
  },
  {
    name: "escape boundary",
    initial: '"a\\\\b"',
    edit: {
      byte: 2,
      deleteBytes: 1,
      insert: "",
    },
    expected: '"a\\b"',
    valid: true,
  },
  {
    name: "call delimiter",
    initial: '((node) (#custom? "text"))',
    edit: {
      byte: 24,
      deleteBytes: 1,
      insert: "",
    },
    expected: '((node) (#custom? "text")',
    valid: false,
  },
];

for (const entry of syntaxEdits) {
  test(`query: edits and restores ${entry.name}`, () => {
    assertEditRoundTrip(entry);
  });
}
