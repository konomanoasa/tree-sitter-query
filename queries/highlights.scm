(node_pattern
  node: (identifier) @type)

(supertype
  (identifier) @type)

(missing_node
  type: (identifier) @type)

(string_content) @string

(escape_sequence) @string.escape

(string
  "\\" @string.escape)

[
  ";"
  (comment_text)
] @comment

(_
  [
    "("
    ")"
    "["
    "]"
  ] @punctuation.bracket)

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

(_
  argument: (capture
    name: (identifier) @variable))

(_
  [
    "#"
    "."
  ] @punctuation.special)

(_
  [
    "#"
    "."
  ]
  name: (identifier) @function.call)

(predicate
  "?" @punctuation.special)

(directive
  "!" @punctuation.special)

(_
  argument: (identifier) @string)
