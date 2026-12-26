(node_pattern
  node: (identifier) @type)

(supertype
  (identifier) @type)

(missing_node
  type: (identifier) @type)

(string_content) @string

(escape_sequence) @string.escape

[
  ";"
  (comment_text)
] @comment

[
  (node_pattern
    [
      "("
      ")"
    ] @punctuation.bracket)
  (group
    [
      "("
      ")"
    ] @punctuation.bracket)
  (alternation
    [
      "["
      "]"
    ] @punctuation.bracket)
  (predicate
    [
      "("
      ")"
    ] @punctuation.bracket)
  (directive
    [
      "("
      ")"
    ] @punctuation.bracket)
]

(string
  "\"" @punctuation.delimiter)

(field_constraint
  ":" @punctuation.delimiter)

(supertype
  "/" @punctuation.delimiter)

(capture
  "@" @punctuation.special)

(wildcard) @character.special

[
  (quantifier)
  (anchor)
] @operator

(missing_node
  "MISSING" @keyword)

(field_constraint
  name: (identifier) @property)

(negated_field
  "!" @operator)

(negated_field
  name: (identifier) @property)

(pattern
  capture: (capture
    name: (identifier) @variable))

(predicate
  argument: (capture
    name: (identifier) @variable))

(directive
  argument: (capture
    name: (identifier) @variable))

(predicate
  [
    "#"
    "."
  ] @punctuation.special
  name: (identifier) @function.call
  "?" @punctuation.special)

(directive
  [
    "#"
    "."
  ] @punctuation.special
  name: (identifier) @function.call
  "!" @punctuation.special)

(predicate
  argument: (identifier) @string)

(directive
  argument: (identifier) @string)
