import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEdits,
  assertEditRoundTrip,
  assertIncrementalEqualsFresh,
  parse,
} from "./support/parser.js";

const encodingEdits = [
  {
    name: "comment text before CRLF",
    initial: ";\r\n(_)",
    edit: { byte: 1, deleteBytes: 0, insert: " ;日" },
    expected: "; ;日\r\n(_)",
    valid: true,
  },
  {
    name: "UTF-8 string",
    initial: '(#custom? "日\\"本")',
    edit: {
      byte: 11,
      deleteBytes: 3,
      insert: "語",
    },
    expected: '(#custom? "語\\"本")',
    valid: true,
  },
  {
    name: "BOM",
    initial: "(node)\n",
    edit: {
      byte: 0,
      deleteBytes: 0,
      insert: "﻿",
    },
    expected: "﻿(node)\n",
    valid: true,
  },
];

test("query: closing and filling a field updates co-located issues in order", () => {
  const initial = "(call name:";
  const field = {
    start: "0:11",
    end: "0:11",
    outcome: "incomplete_syntax",
    reason: "missing_field_pattern",
  };
  const missing = [field, { ...field, reason: "missing_closing_parenthesis" }];
  const invalid = [{ ...field, outcome: "invalid_syntax" }];
  const edits = [];
  for (const { edit, expected, issues } of [
    {
      edit: { byte: 11, deleteBytes: 0, insert: ")" },
      expected: "(call name:)",
      issues: invalid,
    },
    {
      edit: { byte: 11, deleteBytes: 0, insert: " (_)" },
      expected: "(call name: (_))",
      issues: [],
    },
    {
      edit: { byte: 11, deleteBytes: 4, insert: "" },
      expected: "(call name:)",
      issues: invalid,
    },
    {
      edit: { byte: 11, deleteBytes: 1, insert: "" },
      expected: initial,
      issues: missing,
    },
  ]) {
    edits.push(edit);
    assert.equal(applyEdits(initial, edits).toString(), expected);
    const incremental = parse(initial, edits);
    assert.deepEqual(incremental.issues, issues, expected);
    assert.deepEqual(incremental, parse(expected), expected);
  }
});

test("query: edits after comments attach postfixes to the preceding pattern", () => {
  for (const gap of [";x\n", " ;x\n ;y\r\n "]) {
    const initial = `(a)${gap}(b)`;
    const byte = Buffer.byteLength(initial) - 3;
    for (const insert of ["+", "@x "]) {
      assertEditRoundTrip({
        initial,
        edit: { byte, deleteBytes: 0, insert },
        expected: `(a)${gap}${insert}(b)`,
        valid: true,
      });
    }
  }
});

test("query: changing a comment terminator exposes and hides the next postfix", () => {
  assertEditRoundTrip({
    initial: "(a);x ;y\n@x (b)",
    edit: { byte: 8, deleteBytes: 1, insert: "" },
    expected: "(a);x ;y@x (b)",
    valid: true,
  });
});

test("query: pending anchor changes outcome and keeps the next pattern", () => {
  const initial = "(node .";
  const edits = [];
  for (const [insert, expected, reasons] of [
    [") (next)", "(node .) (next)", ["invalid_trailing_anchor"]],
    [" (x)", "(node . (x)) (next)", []],
    ["", "(node .) (next)", ["invalid_trailing_anchor"]],
  ]) {
    edits.push({ byte: 7, deleteBytes: insert ? 0 : 4, insert });
    assert.equal(applyEdits(initial, edits).toString(), expected);
    const parsed = parse(initial, edits);
    assert.deepEqual(parsed, parse(expected));
    assert.deepEqual(
      parsed.issues.map((issue) => issue.reason),
      reasons,
    );
    assert.match(parsed.cst, /node: identifier `next`/);
  }
});

for (const entry of encodingEdits) {
  test(`query: edits and restores ${entry.name}`, () => {
    assertEditRoundTrip(entry);
  });
}

test("query: fixed-seed generated histories match fresh parses and restore valid source structure", () => {
  const inputs = [
    "(node . (#check?) field: (_) @x !absent .)",
    "[(a)+ (b)]? @all",
    '((node) (#custom? @x "日\\t本"))',
    '; text\r\n(MISSING ";")',
    "(MISSING _ field: (_)) (_/MISSING) (MISSING type/subtype)",
    "outer: inner: (node)+ @x [left: (_) right: _]",
    "((#first?) . body: (node . (#check?) . (child)) . (#last!))",
    "(node __ @x [(#check?) field: ((child)?)] ((#other!)) .)",
  ];
  const insertions = [
    "",
    "(",
    ")",
    "[",
    "]",
    '"',
    "\\",
    ";",
    "#",
    "\n",
    "\r\n",
    "@x",
    "?",
    ".",
    "語",
    " ",
  ];
  const seed = 0x61c8d942;
  const historiesPerInput = 2;
  const editsBeforeRestore = 2;
  const maxDeletedCharacters = 2;
  const lcgMultiplier = 1_664_525;
  const lcgIncrement = 1_013_904_223;
  let state = seed;
  const next = (maximum) => {
    state = (Math.imul(state, lcgMultiplier) + lcgIncrement) >>> 0;
    return state % maximum;
  };
  for (const initial of inputs) {
    assert.equal(parse(initial).valid, true);
    for (let history = 0; history < historiesPerInput; history++) {
      let source = initial;
      const edits = [];
      const undo = [];
      for (let step = 0; step < editsBeforeRestore; step++) {
        const boundaries = [0];
        let offset = 0;
        for (const character of source) {
          offset += Buffer.byteLength(character);
          boundaries.push(offset);
        }
        const index = next(boundaries.length);
        const byte = boundaries[index];
        const end =
          boundaries[
            Math.min(
              index + next(maxDeletedCharacters + 1),
              boundaries.length - 1,
            )
          ];
        const insert = insertions[next(insertions.length)];
        undo.unshift({
          byte,
          deleteBytes: Buffer.byteLength(insert),
          insert: Buffer.from(source).subarray(byte, end).toString(),
        });
        const edit = { byte, deleteBytes: end - byte, insert };
        source = applyEdits(source, [edit]).toString();
        edits.push(edit);
        assertIncrementalEqualsFresh(initial, edits, source);
      }
      for (const edit of undo) {
        source = applyEdits(source, [edit]).toString();
        edits.push(edit);
        assertIncrementalEqualsFresh(initial, edits, source);
      }
      assert.equal(source, initial, `history ${history}`);
    }
  }
});
