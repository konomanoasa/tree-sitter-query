const namePattern = /[A-Za-z0-9_-][A-Za-z0-9_.-]*/;
const fieldNamePattern = /[A-Za-z0-9-][A-Za-z0-9_.-]*/;

const postfixed = ($, body) =>
  seq(
    field("body", body),
    repeat(
      choice(field("capture", $.capture), field("quantifier", $.quantifier)),
    ),
  );

const anchored = ($, member) => seq(optional($.anchor), member);

const beforeFirstChild = ($, member) =>
  seq(optional(alias($._child_anchor, $.anchor)), member);

const fieldConstraint = ($, target) =>
  seq(
    field(
      "name",
      choice(
        alias($._field_identifier, $.identifier),
        alias("MISSING", $.identifier),
      ),
    ),
    ":",
    field("pattern", target),
  );

const subtyped = ($, supertype) =>
  seq(
    field("supertype", supertype),
    token.immediate("/"),
    field(
      "subtype",
      choice(
        alias($._immediate_identifier, $.identifier),
        alias($._immediate_string, $.string),
      ),
    ),
  );

const call = ($, marker) =>
  seq(
    "(",
    choice("#", "."),
    field("name", alias($._immediate_identifier, $.identifier)),
    token.immediate(marker),
    repeat(field("argument", choice($.capture, $.string, $._name))),
    ")",
  );

export default grammar({
  name: "query",
  externals: ($) => [
    $._comment_marker,
    $.comment_text,
    $._empty_comment,
    $.string_content,
    $.escape_sequence,
    $._string_line_break,
    $._child_anchor,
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
    query: ($) => optional($._members),
    comment: ($) =>
      seq(
        alias($._comment_marker, ";"),
        choice($.comment_text, $._empty_comment),
      ),
    _members: ($) => seq($._member, optional($._members)),
    _member: ($) => choice($._matching_child_pattern, $._call_only_member),
    _call: ($) => choice($.predicate, $.directive),
    _call_only_member: ($) => choice($._call_only_child_pattern, $._call),

    pattern: ($) => postfixed($, choice($._delimited, $.string, $.wildcard)),
    _call_only_pattern: ($) =>
      postfixed(
        $,
        choice(
          alias($._call_only_group, $.group),
          alias($._call_only_alternation, $.alternation),
        ),
      ),
    _delimited: ($) => choice($.node_pattern, $.group, $.alternation),
    _matching_child_pattern: ($) => choice($.pattern, $.field_constraint),
    _call_only_child_pattern: ($) =>
      choice(
        alias($._call_only_pattern, $.pattern),
        alias($._call_only_field_constraint, $.field_constraint),
      ),

    node_pattern: ($) =>
      seq(
        "(",
        choice(
          field("node", alias($._untyped_missing_node, $.missing_node)),
          seq(
            field(
              "node",
              choice($.identifier, $.wildcard, $.supertype, $.missing_node),
            ),
            optional(
              choice(
                $._non_matching_children,
                seq($._children, optional($.anchor)),
              ),
            ),
          ),
        ),
        ")",
      ),
    _children: ($) =>
      choice(
        seq(
          optional($._non_matching_children),
          beforeFirstChild($, $._matching_child_pattern),
        ),
        seq($._children, choice(anchored($, $._member), $.negated_field)),
      ),
    _non_matching_children: ($) =>
      seq(
        optional($._non_matching_children),
        choice(beforeFirstChild($, $._call_only_member), $.negated_field),
      ),

    field_constraint: ($) => fieldConstraint($, $._matching_child_pattern),
    _call_only_field_constraint: ($) =>
      fieldConstraint($, $._call_only_child_pattern),
    negated_field: ($) => seq("!", field("name", $._name)),

    supertype: ($) =>
      subtyped($, choice($.identifier, alias($.wildcard, $.identifier))),
    _untyped_missing_node: () => "MISSING",
    missing_node: ($) =>
      seq(
        "MISSING",
        field(
          "type",
          choice($._name, $.string, alias($.missing_supertype, $.supertype)),
        ),
      ),
    missing_supertype: ($) => subtyped($, $._name),

    group: ($) => seq("(", $._group_members, ")"),
    _group_members: ($) =>
      choice(
        alias($._group_start_pattern, $.pattern),
        seq($._call_only_group_members, anchored($, $._matching_child_pattern)),
        seq($._group_members, anchored($, $._member)),
      ),
    _group_start_pattern: ($) => postfixed($, choice($._delimited, $.string)),
    _call_only_group: ($) => seq("(", $._call_only_group_members, ")"),
    _call_only_group_members: ($) =>
      choice(
        $._call_only_group_start,
        seq($._call_only_group_members, anchored($, $._call_only_member)),
      ),
    _call_only_group_start: ($) =>
      choice($._call, alias($._call_only_pattern, $.pattern)),

    alternation: ($) => seq("[", $._alternatives, "]"),
    _alternatives: ($) =>
      choice(
        seq(optional($._call_only_alternatives), $._matching_child_pattern),
        seq($._alternatives, $._member),
      ),
    _call_only_alternation: ($) => seq("[", $._call_only_alternatives, "]"),
    _call_only_alternatives: ($) =>
      seq(optional($._call_only_alternatives), $._call_only_member),

    quantifier: () => token(choice("+", "*", "?")),
    anchor: () => /\./,
    wildcard: () => "_",
    capture: ($) =>
      seq("@", field("name", alias($._immediate_identifier, $.identifier))),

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
    _immediate_string: ($) => seq(token.immediate('"'), $._string_tail),
    _string_tail: ($) =>
      seq(
        repeat(choice($.string_content, $.escape_sequence)),
        choice(token.immediate('"'), seq($._string_line_break, $._unmatchable)),
      ),
    _unmatchable: () => token(seq("\\", /[^\s\S]/)),
  },
});
