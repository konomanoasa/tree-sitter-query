const issue = ($, reason) =>
  field("issue", alias($[`_${reason}_issue`], $.syntax_issue));

const missing = (rule, boundary, reason = rule) => ({
  [`_${rule}_issue`]: ($) => {
    const incomplete = alias($[`_${rule}_incomplete`], $.incomplete_syntax);
    return boundary
      ? choice(incomplete, alias($[`_${rule}_invalid`], $.invalid_syntax))
      : incomplete;
  },
  [`_${rule}_incomplete`]: ($) => alias($._end, $[reason]),
  ...(boundary && {
    [`_${rule}_invalid`]: ($) => alias(boundary($), $[reason]),
  }),
});

const problem = (reason, body, outcome = "invalid_syntax") => ({
  [`_${reason}_issue`]: ($) =>
    seq(alias($[`_${reason}_outcome`], $[outcome]), $._element_end),
  [`_${reason}_outcome`]: body,
});

const namePart = ($) => alias($._name_part, $.identifier);

const named = ($, name, first) =>
  seq(field(name, first), optional($[`_${name}_rest`]));

const rest = ($, part) =>
  seq($._name_break, repeat1(choice($._invalid_text, part)), $._name_end);

const required = ($, element, missing, boundary) =>
  choice(
    missing,
    seq(
      optional($._invalid_prefix),
      choice(element, seq($._invalid_text, boundary)),
    ),
  );

const postfixed = ($, body) =>
  seq(field("body", body), repeat($._postfix), $._element_end);

const misplaced = (reason, body) => ({
  ...problem(reason, ($) => $[reason]),
  [reason]: body,
});

const punctuation = ($) =>
  choice(issue($, "unexpected_symbol"), issue($, "misplaced_quantifier"));

const misplacedMember = ($) =>
  choice(
    punctuation($),
    issue($, "misplaced_capture"),
    issue($, "detached_identifier"),
  );

const memberIssue = ($) => choice($._stray_text, misplacedMember($));

const misplacedConstraint = ($) =>
  choice(issue($, "misplaced_negated_field"), issue($, "misplaced_anchor"));

const typed = ($, name, element, missing, boundary) =>
  choice(
    required(
      $,
      element,
      choice(missing, field(name, alias($.unnamed_supertype, $.supertype))),
      boundary,
    ),
    seq(
      $._invalid_prefix,
      field(name, alias($.damaged_supertype, $.supertype)),
    ),
  );

const supertyped = ($, name) =>
  seq(field("supertype", name), optional($._supertype_rest), $._subtype);

const marked = ($, marker) =>
  seq(
    choice($._call_head, $._unnamed_call_head),
    optional(seq($._resumption, $._marker_gap)),
    token.immediate(marker),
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
    $._name_break,
    $._name_end,
    $._supertype_break,
    $._designator_end,
    $._resumption,
    $._stray_boundary,
    $._subtype_boundary,
    $._call_name_boundary,
    $._marker_boundary,
    $._unnamed_marker_boundary,
    $.unexpected_call_spacing,
    $._empty_boundary,
    $._node_boundary,
    $._type_boundary,
    $._type_end,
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
    $._element_end,
    $._field_boundary,
    $._negation_boundary,
    $._capture_boundary,
    $._error_sentinel,
  ],
  extras: ($) => [/[ \t\r\n\v\f]/, $.comment],
  inline: ($) => [
    $._member,
    $._delimited,
    $._matching_child_pattern,
    $._close_paren,
    $._close_bracket,
    $._string_tail,
  ],
  rules: {
    query: ($) =>
      repeat(
        choice(
          $._member,
          misplacedConstraint($),
          issue($, "unmatched_closing_delimiter"),
        ),
      ),
    comment: ($) =>
      seq(
        alias($._comment_marker, ";"),
        repeat(choice($.comment_text, $._invalid_text)),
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
        $._node_designator,
        optional($._non_matching_children),
        optional(seq($._matching_child_pattern, optional($._children))),
        $._close_paren,
      ),
    _node_designator: ($) =>
      seq(
        typed(
          $,
          "node",
          choice(
            seq(
              field("node", $.identifier),
              optional(choice($._node_damage, $._node_rest)),
            ),
            seq(field("node", $.wildcard), optional($._node_damage)),
            seq(field("node", alias($.wildcard, $.identifier)), $._node_rest),
            field("node", choice($.supertype, $.missing_node)),
            seq(
              field("node", alias($.untyped_missing_node, $.missing_node)),
              $._type_end,
            ),
          ),
          issue($, "missing_node_name"),
          $._node_boundary,
        ),
        optional($._designator_end),
      ),
    _children: ($) =>
      repeat1(
        choice(
          $._member,
          $.negated_field,
          alias($._sibling_anchor, $.anchor),
          issue($, "misplaced_anchor"),
        ),
      ),
    _non_matching_children: ($) =>
      repeat1(choice($._call_only_member, $.negated_field, $._interior_anchor)),
    _interior_anchor: ($) =>
      choice(
        alias($._child_anchor, $.anchor),
        issue($, "misplaced_anchor"),
        issue($, "invalid_trailing_anchor"),
      ),

    field_constraint: ($) =>
      seq(
        $._field_head,
        optional($._invalid_prefix),
        field("pattern", $._matching_child_pattern),
      ),
    call_only_field_constraint: ($) =>
      choice(
        seq($._field_name, issue($, "missing_field_separator")),
        seq(
          $._field_head,
          required(
            $,
            choice(
              field("pattern", $._call_only_child_pattern),
              issue($, "invalid_field_target"),
            ),
            issue($, "missing_field_pattern"),
            $._field_boundary,
          ),
        ),
      ),
    _field_head: ($) =>
      seq(choice($._field_name, seq($._invalid_text, $._resumption)), ":"),
    _field_name: ($) =>
      seq(
        field(
          "name",
          choice(
            alias($._field_identifier, $.identifier),
            alias("MISSING", $.identifier),
          ),
        ),
        repeat(choice($._invalid_text, field("name", namePart($)))),
      ),
    negated_field: ($) =>
      seq(
        "!",
        required(
          $,
          named($, "name", $._awaited_name),
          issue($, "missing_negated_field_name"),
          $._negation_boundary,
        ),
      ),

    supertype: ($) =>
      supertyped($, choice($.identifier, alias($.wildcard, $.identifier))),
    missing_supertype: ($) => supertyped($, $._awaited_name),
    unnamed_supertype: ($) =>
      seq(issue($, "missing_supertype_name"), $._subtype),
    damaged_supertype: ($) => seq($._supertype_boundary, $._subtype),
    _subtype: ($) =>
      seq(
        choice(
          token.immediate(prec(2, "/")),
          issue($, "detached_supertype_separator"),
        ),
        required(
          $,
          choice(
            named($, "subtype", namePart($)),
            field("subtype", alias($.immediate_string, $.string)),
          ),
          issue($, "missing_subtype"),
          $._subtype_boundary,
        ),
      ),
    untyped_missing_node: () => "MISSING",
    missing_node: ($) =>
      seq(
        "MISSING",
        typed(
          $,
          "type",
          choice(
            named($, "type", $._awaited_name),
            field(
              "type",
              choice($.string, alias($.missing_supertype, $.supertype)),
            ),
          ),
          issue($, "missing_node_type"),
          $._type_boundary,
        ),
      ),

    group: ($) =>
      seq(
        "(",
        choice(alias($.group_start_pattern, $.pattern), $._group_lead),
        optional($._group_members),
        $._close_paren,
      ),
    _group_lead: ($) =>
      choice(
        seq($._misplaced_lead, $.pattern),
        seq(
          $._call_only_group_start,
          optional($._call_only_group_members),
          $._matching_child_pattern,
        ),
      ),
    _misplaced_lead: ($) =>
      seq(issue($, "misplaced_anchor"), repeat($._invalid_text)),
    _group_members: ($) =>
      repeat1(
        choice(
          $._member,
          $._interior_anchor,
          issue($, "misplaced_negated_field"),
        ),
      ),
    group_start_pattern: ($) => postfixed($, choice($._delimited, $.string)),
    call_only_group: ($) =>
      seq(
        "(",
        $._call_only_group_start,
        optional($._call_only_group_members),
        $._close_paren,
      ),
    _call_only_group_members: ($) =>
      repeat1(
        choice(
          $._call_only_member,
          $._interior_anchor,
          issue($, "misplaced_negated_field"),
        ),
      ),
    _call_only_group_start: ($) =>
      seq(
        optional($._misplaced_lead),
        choice($._call, alias($.call_only_pattern, $.pattern)),
      ),

    alternation: ($) =>
      seq(
        "[",
        choice($._matching_child_pattern, $._alternation_lead),
        optional($._alternatives),
        $._close_bracket,
      ),
    _alternation_lead: ($) =>
      seq(
        choice(
          $._misplaced_alternatives,
          seq(
            optional($._misplaced_alternatives),
            $._call_only_alternatives_start,
            optional($._call_only_alternatives),
          ),
        ),
        $._matching_child_pattern,
      ),
    _alternatives: ($) => repeat1(choice($._member, misplacedConstraint($))),
    call_only_alternation: ($) =>
      seq(
        "[",
        optional($._misplaced_alternatives),
        choice(
          seq(
            $._call_only_alternatives_start,
            optional($._call_only_alternatives),
          ),
          issue($, "missing_alternative"),
        ),
        $._close_bracket,
      ),
    _call_only_alternatives: ($) =>
      repeat1(choice($._call_only_member, misplacedConstraint($))),
    _call_only_alternatives_start: ($) =>
      choice($._call_only_child_pattern, $._call, $._stray_text),
    _misplaced_alternatives: ($) =>
      repeat1(choice(misplacedMember($), misplacedConstraint($))),

    _postfix: ($) =>
      seq(
        $._postfix_start,
        repeat($._invalid_text),
        choice(field("capture", $.capture), field("quantifier", $.quantifier)),
      ),
    quantifier: () => token(choice("+", "*", "?")),
    wildcard: () => "_",
    capture: ($) =>
      seq(
        "@",
        required(
          $,
          named($, "name", namePart($)),
          issue($, "missing_capture_name"),
          $._capture_boundary,
        ),
      ),
    _invalid_text: ($) =>
      choice(issue($, "invalid_encoding"), issue($, "invalid_character")),
    _invalid_prefix: ($) => repeat1(seq($._invalid_text, $._resumption)),
    _stray_text: ($) => seq($._invalid_text, $._stray_boundary),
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
      seq(
        alias($._detached_identifier, $.identifier),
        optional(rest($, namePart($))),
      ),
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
    ...missing(
      "missing_unnamed_call_marker",
      ($) => $._unnamed_marker_boundary,
      "missing_call_marker",
    ),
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

    _call_open: ($) => seq("(", optional($._invalid_prefix), choice("#", ".")),
    _call_gap: ($) =>
      repeat1(
        choice(
          issue($, "unexpected_call_spacing"),
          seq($._invalid_text, $._resumption),
        ),
      ),
    _call_head: ($) =>
      seq($._call_open, optional($._call_gap), named($, "name", namePart($))),
    _unnamed_call_head: ($) =>
      seq(
        $._call_open,
        choice(
          issue($, "missing_call_name"),
          seq(optional($._call_gap), $._invalid_text, $._call_name_boundary),
        ),
      ),
    _marker_gap: ($) =>
      repeat1(choice(issue($, "unexpected_call_spacing"), $._invalid_text)),
    _argument: ($) =>
      choice(
        named($, "argument", $._name),
        field("argument", choice($.capture, $.string)),
        $._invalid_text,
        punctuation($),
        issue($, "invalid_argument"),
        issue($, "unexpected_argument_symbol"),
      ),

    _call_tail: ($) => seq(repeat($._argument), $._close_paren),
    call: ($) => seq($._unmarked_head, $._call_tail),
    predicate: ($) => seq($._predicate_head, $._call_tail),
    directive: ($) => seq($._directive_head, $._call_tail),
    _unmarked_head: ($) =>
      choice(
        seq($._call_head, issue($, "missing_call_marker")),
        seq($._unnamed_call_head, issue($, "missing_unnamed_call_marker")),
      ),
    _predicate_head: ($) => marked($, "?"),
    _directive_head: ($) => marked($, "!"),

    identifier: () => /[A-Za-z0-9_-][A-Za-z0-9_.-]*/,
    _field_identifier: () => /[A-Za-z0-9-][A-Za-z0-9_.-]*/,
    _name_part: () => token.immediate(/[A-Za-z0-9_.-]+/),
    _node_damage: ($) =>
      seq($._name_break, repeat1($._invalid_text), $._name_end),
    _node_rest: ($) =>
      seq(
        $._name_break,
        repeat1($._invalid_text),
        field("node", namePart($)),
        repeat(choice($._invalid_text, field("node", namePart($)))),
        $._name_end,
      ),
    _type_rest: ($) => rest($, field("type", namePart($))),
    _subtype_rest: ($) => rest($, field("subtype", namePart($))),
    _name_rest: ($) => rest($, field("name", namePart($))),
    _argument_rest: ($) => rest($, field("argument", namePart($))),
    _supertype_rest: ($) =>
      seq(
        $._supertype_break,
        repeat1(choice($._invalid_text, field("supertype", namePart($)))),
      ),
    _name: ($) =>
      choice(
        $.identifier,
        alias($.wildcard, $.identifier),
        alias("MISSING", $.identifier),
      ),
    _awaited_name: ($) => choice($._name, namePart($)),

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
