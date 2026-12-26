const namePattern = /[A-Za-z0-9_-][A-Za-z0-9_.-]*/;
const fieldNamePattern = /[A-Za-z0-9-][A-Za-z0-9_.-]*/;

const issue = ($, reason) =>
  field("issue", alias($[`_${reason}_issue`], $.syntax_issue));

const missing = (reason, boundary) => ({
  [`_${reason}_issue`]: ($) => {
    const incomplete = alias($[`_${reason}_incomplete`], $.incomplete_syntax);
    return boundary
      ? choice(incomplete, alias($[`_${reason}_invalid`], $.invalid_syntax))
      : incomplete;
  },
  [`_${reason}_incomplete`]: ($) => alias($._end, $[reason]),
  ...(boundary && {
    [`_${reason}_invalid`]: ($) => alias(boundary($), $[reason]),
  }),
});

const problem = (reason, body, outcome = "invalid_syntax") => ({
  [`_${reason}_issue`]: ($) => alias($[`_${reason}_outcome`], $[outcome]),
  [`_${reason}_outcome`]: body,
});

const invalidText = ($) =>
  choice(issue($, "invalid_encoding"), issue($, "invalid_character"));

const postfixed = ($, body) =>
  seq(
    field("body", body),
    repeat(
      seq(
        $._postfix_start,
        choice(field("capture", $.capture), field("quantifier", $.quantifier)),
      ),
    ),
    $._pattern_end,
  );

const fieldName = ($) =>
  field(
    "name",
    choice(
      alias($._field_identifier, $.identifier),
      alias("MISSING", $.identifier),
    ),
  );

const misplaced = (reason, body) => ({
  ...problem(reason, ($) => $[reason]),
  [reason]: body,
});

const punctuation = ($) =>
  choice(issue($, "unexpected_symbol"), issue($, "misplaced_quantifier"));

const memberIssue = ($) =>
  choice(
    invalidText($),
    punctuation($),
    issue($, "misplaced_capture"),
    issue($, "detached_identifier"),
  );

const subtyped = ($, supertype) =>
  seq(
    choice(field("supertype", supertype), issue($, "missing_supertype_name")),
    choice(
      token.immediate(prec(2, "/")),
      issue($, "detached_supertype_separator"),
    ),
    choice(
      field(
        "subtype",
        choice(
          alias($._immediate_identifier, $.identifier),
          alias($.immediate_string, $.string),
        ),
      ),
      issue($, "missing_subtype"),
      invalidText($),
    ),
  );

const call = ($, marker) =>
  seq(
    $._call_head,
    marker
      ? seq(
          optional(issue($, "unexpected_call_spacing")),
          token.immediate(marker),
        )
      : issue($, "missing_call_marker"),
    repeat($._argument),
    $._close_paren,
  );

export default grammar({
  name: "query",
  externals: ($) => [
    $._comment_marker,
    $.comment_text,
    $._comment_end,
    $.string_content,
    $.escape_sequence,
    $.unescaped_line_feed,
    $.unfinished_escape,
    $._escape_prefix,
    $.invalid_character,
    $.invalid_encoding,
    $._subtype_boundary,
    $._call_name_boundary,
    $._marker_boundary,
    $.unexpected_call_spacing,
    $._empty_boundary,
    $._node_boundary,
    $._type_boundary,
    $._supertype_boundary,
    $._detached_identifier,
    $._misplaced_anchor,
    $._trailing_anchor,
    $._unfinished_anchor,
    $._sibling_anchor,
    $._paren_boundary,
    $._bracket_boundary,
    $._child_anchor,
    $._end,
    $._postfix_start,
    $._pattern_end,
    $._field_boundary,
    $._negation_boundary,
    $._capture_boundary,
    $._error_sentinel,
  ],
  extras: ($) => [/[ \t\r\n\v\f]/, $.comment],
  inline: ($) => [
    $._member,
    $._call,
    $._call_only_member,
    $._delimited,
    $._matching_child_pattern,
    $._call_only_group_start,
    $._name,
  ],
  rules: {
    query: ($) =>
      repeat(
        choice(
          $._member,
          issue($, "misplaced_negated_field"),
          issue($, "unmatched_closing_delimiter"),
          issue($, "misplaced_anchor"),
        ),
      ),
    comment: ($) =>
      seq(
        alias($._comment_marker, ";"),
        repeat(choice($.comment_text, issue($, "invalid_encoding"))),
        $._comment_end,
      ),
    _close_paren: ($) => choice(")", issue($, "missing_closing_parenthesis")),
    _close_bracket: ($) => choice("]", issue($, "missing_closing_bracket")),
    _member: ($) => choice($._matching_child_pattern, $._call_only_member),
    _call: ($) => choice($.predicate, $.directive, $.call),
    _call_only_member: ($) =>
      choice($._call_only_child_pattern, $._call, memberIssue($)),

    pattern: ($) => postfixed($, choice($._delimited, $.string, $.wildcard)),
    call_only_pattern: ($) =>
      postfixed(
        $,
        choice(
          $.parenthesized_expression,
          alias($.call_only_group, $.group),
          alias($.call_only_alternation, $.alternation),
        ),
      ),
    _delimited: ($) => choice($.node_pattern, $.group, $.alternation),
    _matching_child_pattern: ($) => choice($.pattern, $.field_constraint),
    _call_only_child_pattern: ($) =>
      choice(
        alias($.call_only_pattern, $.pattern),
        alias($.call_only_field_constraint, $.field_constraint),
      ),

    parenthesized_expression: ($) =>
      seq("(", issue($, "missing_parenthesized_content"), $._close_paren),
    node_pattern: ($) =>
      seq(
        "(",
        choice(
          field("node", alias($._untyped_missing_node, $.missing_node)),
          seq(
            $._node_designator,
            optional(choice($._non_matching_children, $._children)),
          ),
        ),
        $._close_paren,
      ),
    _node_designator: ($) =>
      choice(
        field(
          "node",
          choice($.identifier, $.wildcard, $.supertype, $.missing_node),
        ),
        invalidText($),
        issue($, "missing_node_name"),
      ),
    _children: ($) =>
      choice(
        seq(optional($._non_matching_children), $._matching_child_pattern),
        seq(
          $._children,
          choice(
            $._member,
            $.negated_field,
            alias($._sibling_anchor, $.anchor),
            issue($, "misplaced_anchor"),
          ),
        ),
      ),
    _non_matching_children: ($) =>
      seq(
        optional($._non_matching_children),
        choice($._call_only_member, $.negated_field, $._interior_anchor),
      ),
    _interior_anchor: ($) =>
      choice(
        alias($._child_anchor, $.anchor),
        issue($, "misplaced_anchor"),
        issue($, "invalid_trailing_anchor"),
      ),

    field_constraint: ($) =>
      seq(fieldName($), ":", field("pattern", $._matching_child_pattern)),
    call_only_field_constraint: ($) =>
      seq(
        fieldName($),
        choice(
          issue($, "missing_field_separator"),
          seq(
            ":",
            choice(
              field("pattern", $._call_only_child_pattern),
              issue($, "missing_field_pattern"),
              issue($, "invalid_field_target"),
              issue($, "detached_identifier"),
            ),
          ),
        ),
      ),
    negated_field: ($) =>
      seq(
        "!",
        choice(
          field("name", $._name),
          issue($, "missing_negated_field_name"),
          invalidText($),
        ),
      ),

    supertype: ($) =>
      subtyped($, choice($.identifier, alias($.wildcard, $.identifier))),
    _untyped_missing_node: () => "MISSING",
    missing_node: ($) =>
      seq(
        "MISSING",
        choice(
          field(
            "type",
            choice($._name, $.string, alias($.missing_supertype, $.supertype)),
          ),
          issue($, "missing_node_type"),
          invalidText($),
        ),
      ),
    missing_supertype: ($) => subtyped($, $._name),

    group: ($) => seq("(", $._group_members, $._close_paren),
    _group_members: ($) =>
      choice(
        alias($._group_start_pattern, $.pattern),
        seq($._call_only_group_members, $._matching_child_pattern),
        seq(
          $._group_members,
          choice(
            $._member,
            $._interior_anchor,
            issue($, "misplaced_negated_field"),
          ),
        ),
      ),
    _group_start_pattern: ($) => postfixed($, choice($._delimited, $.string)),
    call_only_group: ($) =>
      seq("(", $._call_only_group_members, $._close_paren),
    _call_only_group_members: ($) =>
      choice(
        $._call_only_group_start,
        seq(
          $._call_only_group_members,
          choice(
            $._call_only_member,
            $._interior_anchor,
            issue($, "misplaced_negated_field"),
          ),
        ),
      ),
    _call_only_group_start: ($) =>
      choice(
        $._call,
        alias($.call_only_pattern, $.pattern),
        issue($, "misplaced_anchor"),
      ),

    alternation: ($) => seq("[", $._alternatives, $._close_bracket),
    _alternatives: ($) =>
      choice(
        seq(optional($._call_only_alternatives), $._matching_child_pattern),
        seq(
          $._alternatives,
          choice(
            $._member,
            issue($, "misplaced_negated_field"),
            issue($, "misplaced_anchor"),
          ),
        ),
      ),
    call_only_alternation: ($) =>
      seq(
        "[",
        choice($._call_only_alternatives, issue($, "missing_alternative")),
        $._close_bracket,
      ),
    _call_only_alternatives: ($) =>
      seq(
        optional($._call_only_alternatives),
        choice(
          $._call_only_member,
          issue($, "misplaced_negated_field"),
          issue($, "misplaced_anchor"),
        ),
      ),

    quantifier: () => token(choice("+", "*", "?")),
    wildcard: () => "_",
    capture: ($) =>
      seq(
        "@",
        choice(
          field("name", alias($._immediate_identifier, $.identifier)),
          issue($, "missing_capture_name"),
          invalidText($),
        ),
      ),
    ...problem("invalid_character", ($) => $.invalid_character),
    ...problem("invalid_encoding", ($) => $.invalid_encoding),
    ...problem("unescaped_line_feed", ($) => $.unescaped_line_feed),
    ...problem(
      "unfinished_escape",
      ($) => $.unfinished_escape,
      "incomplete_syntax",
    ),
    ...missing("missing_closing_quote"),
    ...missing("missing_subtype", ($) => $._subtype_boundary),
    ...missing("missing_capture_name", ($) => $._capture_boundary),
    ...missing("missing_negated_field_name", ($) => $._negation_boundary),
    ...missing("missing_field_pattern", ($) => $._field_boundary),
    ...missing("missing_closing_parenthesis", ($) => $._paren_boundary),
    ...missing("missing_closing_bracket", ($) => $._bracket_boundary),
    ...missing("missing_field_separator"),
    ...problem("missing_supertype_name", ($) =>
      alias($._supertype_boundary, $.missing_supertype_name),
    ),
    ...problem(
      "detached_supertype_separator",
      ($) => $.detached_supertype_separator,
    ),
    detached_supertype_separator: () => token(prec(1, "/")),
    ...misplaced("detached_identifier", ($) =>
      alias($._detached_identifier, $.identifier),
    ),
    ...misplaced("misplaced_anchor", ($) =>
      alias($._misplaced_anchor, $.anchor),
    ),
    _invalid_trailing_anchor_issue: ($) =>
      choice(
        alias($._trailing_anchor_invalid, $.invalid_syntax),
        alias($._trailing_anchor_incomplete, $.incomplete_syntax),
      ),
    _trailing_anchor_invalid: ($) => $.invalid_trailing_anchor,
    invalid_trailing_anchor: ($) => alias($._trailing_anchor, $.anchor),
    _trailing_anchor_incomplete: ($) =>
      alias($.unfinished_anchor, $.invalid_trailing_anchor),
    unfinished_anchor: ($) => alias($._unfinished_anchor, $.anchor),
    ...missing("missing_parenthesized_content", ($) => $._empty_boundary),
    ...missing("missing_alternative", ($) => $._empty_boundary),
    ...missing("missing_call_name", ($) => $._call_name_boundary),
    ...missing("missing_call_marker", ($) => $._marker_boundary),
    ...problem("missing_node_name", ($) =>
      alias($._node_boundary, $.missing_node_name),
    ),
    ...problem("missing_node_type", ($) =>
      alias($._type_boundary, $.missing_node_type),
    ),
    ...problem("unexpected_call_spacing", ($) => $.unexpected_call_spacing),
    ...problem("unexpected_symbol", ($) => $.unexpected_symbol),
    unexpected_symbol: () => token(choice(":", "/", "#")),
    ...problem("unexpected_argument_symbol", ($) =>
      alias($._argument_symbol, $.unexpected_symbol),
    ),
    _argument_symbol: () => token(choice("!", ".")),
    ...problem(
      "unmatched_closing_delimiter",
      ($) => $.unmatched_closing_delimiter,
    ),
    unmatched_closing_delimiter: () => token(choice(")", "]")),
    ...misplaced("misplaced_negated_field", ($) => $.negated_field),
    ...misplaced("misplaced_quantifier", ($) => $.quantifier),
    ...misplaced("misplaced_capture", ($) => $.capture),
    ...misplaced("invalid_argument", ($) =>
      choice(
        $._delimited,
        $._call,
        $.parenthesized_expression,
        alias($.call_only_group, $.group),
        alias($.call_only_alternation, $.alternation),
      ),
    ),
    ...misplaced("invalid_field_target", ($) => $._call),

    _call_head: ($) =>
      seq("(", choice("#", "."), $._call_name, repeat(invalidText($))),
    _call_name: ($) =>
      choice(
        seq(
          optional(issue($, "unexpected_call_spacing")),
          field("name", alias($._immediate_identifier, $.identifier)),
        ),
        issue($, "missing_call_name"),
        invalidText($),
      ),
    _argument: ($) =>
      choice(
        field("argument", choice($.capture, $.string, $._name)),
        invalidText($),
        punctuation($),
        issue($, "invalid_argument"),
        issue($, "unexpected_argument_symbol"),
      ),

    call: ($) => call($),

    predicate: ($) => call($, "?"),
    directive: ($) => call($, "!"),

    identifier: () => namePattern,
    _field_identifier: () => fieldNamePattern,
    _immediate_identifier: () => token.immediate(namePattern),
    _name: ($) =>
      choice(
        $.identifier,
        alias($.wildcard, $.identifier),
        alias("MISSING", $.identifier),
      ),

    string: ($) => seq('"', $._string_tail),
    immediate_string: ($) => seq(token.immediate('"'), $._string_tail),
    _string_tail: ($) =>
      seq(
        repeat(
          choice(
            $.string_content,
            $.escape_sequence,
            alias($._escape_prefix, "\\"),
            issue($, "unescaped_line_feed"),
            issue($, "unfinished_escape"),
            issue($, "invalid_encoding"),
          ),
        ),
        choice(token.immediate('"'), issue($, "missing_closing_quote")),
      ),
  },
});
