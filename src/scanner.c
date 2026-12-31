#include "tree_sitter/parser.h"
#include "tokens.h"

static bool is_layout(int32_t c) {
  return c == ' ' || (c >= '\t' && c <= '\r');
}

static bool is_name_start(int32_t c) {
  return (c >= 'A' && c <= 'Z') ||
    (c >= 'a' && c <= 'z') ||
    (c >= '0' && c <= '9') ||
    c == '_' ||
    c == '-';
}

static bool is_name_char(int32_t c) {
  return is_name_start(c) || c == '.';
}

static bool is_delimiter(int32_t c) {
  return c == '(' || c == '[' || c == '"';
}

static bool is_invalid(const TSLexer *lexer) {
  int32_t c = lexer->lookahead;
  if (is_name_start(c) || is_layout(c) || lexer->eof(lexer)) return false;
  switch (c) {
    case '(':
    case ')':
    case '[':
    case ']':
    case '"':
    case ';':
    case '#':
    case '.':
    case '@':
    case ':':
    case '/':
    case '!':
    case '+':
    case '*':
    case '?':
      return false;
    default:
      return true;
  }
}

static bool take_scalar(TSLexer *lexer) {
  int32_t first = lexer->lookahead;
  lexer->advance(lexer, false);
  if (first < 0) return false;
  if (first < 0xd800 || first > 0xdfff) return true;
  int32_t low = lexer->lookahead;
  if (first > 0xdbff || low < 0xdc00 || low > 0xdfff) return false;
  lexer->advance(lexer, false);
  return true;
}

static bool emit(TSLexer *lexer, enum Token token) {
  lexer->result_symbol = token;
  return true;
}

static bool scan_encoding_error(TSLexer *lexer) {
  do {
    lexer->mark_end(lexer);
  } while (!lexer->eof(lexer) && !take_scalar(lexer));
  return emit(lexer, INVALID_ENCODING);
}

static bool scan_comment_end(TSLexer *lexer) {
  if (lexer->eof(lexer) || lexer->lookahead == '\n')
    return emit(lexer, COMMENT_END);
  while (lexer->lookahead == 0 && !lexer->eof(lexer))
    lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  return emit(lexer, INVALID_CHARACTER);
}

static bool scan_string_symbol(TSLexer *lexer) {
  if (lexer->eof(lexer)) return emit(lexer, END);
  if (lexer->lookahead == '"') return false;
  if (lexer->lookahead == '\n') {
    while (lexer->lookahead == '\n') lexer->advance(lexer, false);
    lexer->mark_end(lexer);
    return emit(lexer, UNESCAPED_LINE_FEED);
  }
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  if (lexer->eof(lexer)) return emit(lexer, UNFINISHED_ESCAPE);
  if (!take_scalar(lexer)) return emit(lexer, ESCAPE_PREFIX);
  lexer->mark_end(lexer);
  return emit(lexer, ESCAPE_SEQUENCE);
}

static bool scan_text(TSLexer *lexer, bool comment) {
  enum Token text = comment ? COMMENT_TEXT : STRING_CONTENT;
  for (bool content = false;; content = true) {
    int32_t c = lexer->lookahead;
    if (
      lexer->eof(lexer) ||
      c == '\n' ||
      (comment ? c == 0 : c == '"' || c == '\\')
    ) {
      lexer->mark_end(lexer);
      if (content) return emit(lexer, text);
      return comment ? scan_comment_end(lexer) : scan_string_symbol(lexer);
    }
    if ((comment && c == '\r') || c < 0 || (c >= 0xd800 && c <= 0xdfff))
      lexer->mark_end(lexer);
    if (!take_scalar(lexer))
      return content ? emit(lexer, text) : scan_encoding_error(lexer);
    if (comment && c == '\r' && lexer->lookahead == '\n')
      return emit(lexer, content ? COMMENT_TEXT : COMMENT_END);
  }
}

static bool scan_invalid(TSLexer *lexer) {
  if (!take_scalar(lexer)) return scan_encoding_error(lexer);
  do {
    lexer->mark_end(lexer);
  } while (is_invalid(lexer) && take_scalar(lexer));
  return emit(lexer, INVALID_CHARACTER);
}

static void skip_word(TSLexer *lexer) {
  while (is_name_char(lexer->lookahead) || is_invalid(lexer))
    take_scalar(lexer);
}

static void skip_layout(TSLexer *lexer) {
  while (is_layout(lexer->lookahead)) lexer->advance(lexer, false);
}

static bool skip_trivia(TSLexer *lexer, bool invalid) {
  for (bool skipped = false;;) {
    skip_layout(lexer);
    if (lexer->lookahead == ';') {
      while (lexer->lookahead != '\n' && !lexer->eof(lexer))
        lexer->advance(lexer, false);
    } else if (invalid && is_invalid(lexer)) {
      take_scalar(lexer);
      skipped = true;
    } else {
      return skipped;
    }
  }
}

static bool names_field(TSLexer *lexer, bool node) {
  if (lexer->lookahead == '_') return false;
  skip_word(lexer);
  skip_trivia(lexer, !node);
  return lexer->lookahead == ':' || (!node && lexer->eof(lexer));
}

static bool element_follows(TSLexer *lexer, const bool *valid) {
  if (valid[STRAY_BOUNDARY]) {
    skip_trivia(lexer, false);
    return lexer->lookahead == ':';
  }
  bool node = valid[NODE_BOUNDARY];
  bool type = valid[TYPE_BOUNDARY];
  bool field = valid[FIELD_BOUNDARY];
  if (lexer->lookahead == '.' && !node && !field) return true;
  if (valid[CALL_NAME_BOUNDARY]) skip_layout(lexer);
  else if (!valid[CAPTURE_BOUNDARY] && !valid[SUBTYPE_BOUNDARY])
    skip_trivia(lexer, false);
  if (is_invalid(lexer)) return true;
  int32_t c = lexer->lookahead;
  if (c == '"') return type || field || valid[SUBTYPE_BOUNDARY];
  if (c == '/') return node || type;
  if (c == '#') return node;
  if (c == '.') {
    lexer->advance(lexer, false);
    skip_trivia(lexer, true);
    return node && !is_delimiter(lexer->lookahead);
  }
  if (field)
    return is_delimiter(c) ||
      c == '_' ||
      (is_name_start(c) && names_field(lexer, false));
  return is_name_start(c) && !((node || type) && names_field(lexer, true));
}

static bool scan_resumption(TSLexer *lexer, const bool *valid) {
  static const enum Token boundaries[] = {
    STRAY_BOUNDARY,
    SUBTYPE_BOUNDARY,
    CALL_NAME_BOUNDARY,
    NODE_BOUNDARY,
    TYPE_BOUNDARY,
    FIELD_BOUNDARY,
    NEGATION_BOUNDARY,
    CAPTURE_BOUNDARY,
  };
  lexer->mark_end(lexer);
  if (element_follows(lexer, valid)) return emit(lexer, RESUMPTION);
  for (size_t i = 0; i < sizeof boundaries / sizeof *boundaries; i++)
    if (valid[boundaries[i]]) return emit(lexer, boundaries[i]);
  return false;
}

static bool scan_break(TSLexer *lexer, const bool *valid, bool adjacent) {
  lexer->mark_end(lexer);
  if (valid[DESIGNATOR_END]) {
    if (adjacent) skip_word(lexer);
    skip_trivia(lexer, true);
    if (lexer->lookahead == '/' && valid[SUPERTYPE_BREAK])
      return emit(lexer, SUPERTYPE_BREAK);
  }
  return emit(lexer, adjacent ? NAME_BREAK : DESIGNATOR_END);
}

static bool scan_call_gap(TSLexer *lexer, bool name) {
  if (is_invalid(lexer)) return scan_invalid(lexer);
  bool gap = is_layout(lexer->lookahead);
  lexer->mark_end(lexer);
  skip_layout(lexer);
  if (name && !is_name_start(lexer->lookahead) && !is_invalid(lexer))
    return emit(lexer, lexer->eof(lexer) && !gap ? END : CALL_NAME_BOUNDARY);
  lexer->mark_end(lexer);
  return gap && emit(lexer, UNEXPECTED_CALL_SPACING);
}

static bool scan_marker(TSLexer *lexer, bool named) {
  bool gap = false;
  lexer->mark_end(lexer);
  while (is_layout(lexer->lookahead) || is_invalid(lexer)) {
    gap = true;
    take_scalar(lexer);
  }
  if (lexer->lookahead == '?' || lexer->lookahead == '!')
    return gap && emit(lexer, RESUMPTION);
  if (lexer->eof(lexer) && !(gap && named)) return emit(lexer, END);
  return emit(lexer, named ? MARKER_BOUNDARY : UNNAMED_MARKER_BOUNDARY);
}

static bool scan_name_end(TSLexer *lexer) {
  if (is_invalid(lexer)) return scan_invalid(lexer);
  lexer->mark_end(lexer);
  return !is_name_char(lexer->lookahead) && emit(lexer, NAME_END);
}

static bool scan_postfix(TSLexer *lexer) {
  lexer->mark_end(lexer);
  skip_trivia(lexer, true);
  int32_t c = lexer->lookahead;
  bool postfix = c == '@' || c == '+' || c == '*' || c == '?';
  return emit(lexer, postfix ? POSTFIX_START : ELEMENT_END);
}

static bool scan_adjoining_name(TSLexer *lexer, bool subtype) {
  if (lexer->eof(lexer)) return emit(lexer, END);
  if (is_invalid(lexer)) return scan_invalid(lexer);
  int32_t c = lexer->lookahead;
  if (is_name_start(c) || (subtype && c == '"')) return false;
  return emit(lexer, subtype ? SUBTYPE_BOUNDARY : CAPTURE_BOUNDARY);
}

static bool scan_name(TSLexer *lexer, const bool *valid) {
  lexer->mark_end(lexer);
  if (valid[NODE_BOUNDARY] || valid[TYPE_BOUNDARY]) {
    if (!names_field(lexer, true)) return false;
    return emit(lexer, valid[NODE_BOUNDARY] ? NODE_BOUNDARY : TYPE_BOUNDARY);
  }
  while (is_name_char(lexer->lookahead)) lexer->advance(lexer, false);
  if (valid[DETACHED_IDENTIFIER]) lexer->mark_end(lexer);
  if (names_field(lexer, false)) return false;
  return emit(
    lexer,
    valid[FIELD_BOUNDARY] ? FIELD_BOUNDARY : DETACHED_IDENTIFIER
  );
}

static bool scan_anchor(TSLexer *lexer, const bool *valid) {
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  skip_trivia(lexer, valid[NODE_BOUNDARY]);
  int32_t c = lexer->lookahead;
  if (valid[NODE_BOUNDARY] && !is_delimiter(c)) return false;
  if (valid[CHILD_ANCHOR] || valid[SIBLING_ANCHOR]) {
    bool trailing = c == ')' || c == ']' || lexer->eof(lexer);
    if (trailing && valid[CHILD_ANCHOR])
      return emit(
        lexer,
        lexer->eof(lexer) ? UNFINISHED_ANCHOR : TRAILING_ANCHOR
      );
    if (c != '!' && c != '.')
      return emit(lexer, valid[CHILD_ANCHOR] ? CHILD_ANCHOR : SIBLING_ANCHOR);
  }
  return emit(lexer, MISPLACED_ANCHOR);
}

static bool scan_type(TSLexer *lexer) {
  if (is_name_start(lexer->lookahead) || lexer->lookahead == '"') return false;
  lexer->mark_end(lexer);
  for (bool invalid = false;; invalid = skip_trivia(lexer, true)) {
    int32_t c = lexer->lookahead;
    if (c == ')' || c == ']' || lexer->eof(lexer)) return emit(lexer, TYPE_END);
    if (
      is_delimiter(c) ||
      c == '_' ||
      c == '!' ||
      c == '.' ||
      (c == ':' && invalid)
    )
      return emit(lexer, TYPE_BOUNDARY);
    if (is_name_start(c)) {
      if (names_field(lexer, false))
        return emit(lexer, lexer->eof(lexer) ? TYPE_END : TYPE_BOUNDARY);
    } else {
      lexer->advance(lexer, false);
      if (c == '@' && (is_name_start(lexer->lookahead) || is_invalid(lexer)))
        skip_word(lexer);
    }
  }
}

static bool scan_boundary(TSLexer *lexer, const bool *valid) {
  int32_t c = lexer->lookahead;
  bool close = c == ')' || c == ']';
  bool name = is_name_start(c);
  bool pattern = name || is_delimiter(c);
  const struct {
    enum Token token;
    bool here;
  } boundaries[] = {
    {EMPTY_BOUNDARY, close},
    {SUPERTYPE_BOUNDARY, c == '/'},
    {FIELD_BOUNDARY, !pattern},
    {NEGATION_BOUNDARY, !name},
    {NODE_BOUNDARY, !pattern && !close && c != '#' && c != '.'},
    {PAREN_BOUNDARY, c == ']'},
    {BRACKET_BOUNDARY, c == ')'},
  };
  for (size_t i = 0; i < sizeof boundaries / sizeof *boundaries; i++)
    if (boundaries[i].here && valid[boundaries[i].token])
      return emit(lexer, boundaries[i].token);
  return false;
}

void *tree_sitter_query_external_scanner_create(void) {
  return NULL;
}

void tree_sitter_query_external_scanner_destroy(void *payload) {
  (void)payload;
}

unsigned
tree_sitter_query_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}

void tree_sitter_query_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  (void)payload;
  (void)buffer;
  (void)length;
}

bool tree_sitter_query_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  (void)payload;
  if (valid[ERROR_SENTINEL]) return false;
  if (valid[NAME_BREAK] && is_invalid(lexer))
    return scan_break(lexer, valid, true);
  if (valid[NAME_END]) return scan_name_end(lexer);
  if (valid[MARKER_BOUNDARY] || valid[UNNAMED_MARKER_BOUNDARY])
    return scan_marker(lexer, valid[MARKER_BOUNDARY]);
  if (valid[RESUMPTION]) return scan_resumption(lexer, valid);
  if (valid[UNEXPECTED_CALL_SPACING])
    return scan_call_gap(lexer, valid[CALL_NAME_BOUNDARY]);
  if (valid[POSTFIX_START]) return scan_postfix(lexer);
  if (valid[ELEMENT_END]) return emit(lexer, ELEMENT_END);
  if (valid[COMMENT_END]) return scan_text(lexer, true);
  if (valid[STRING_CONTENT]) return scan_text(lexer, false);
  if (valid[CAPTURE_BOUNDARY] || valid[SUBTYPE_BOUNDARY])
    return scan_adjoining_name(lexer, valid[SUBTYPE_BOUNDARY]);
  while (is_layout(lexer->lookahead)) lexer->advance(lexer, true);
  if (lexer->eof(lexer) && !valid[TYPE_END])
    return valid[END] && emit(lexer, END);
  int32_t c = lexer->lookahead;
  if (c == ';') {
    lexer->advance(lexer, false);
    return valid[COMMENT_MARKER] && emit(lexer, COMMENT_MARKER);
  }
  if (is_invalid(lexer)) {
    if (valid[DESIGNATOR_END]) return scan_break(lexer, valid, false);
    if (valid[INVALID_CHARACTER]) return scan_invalid(lexer);
  }
  if (
    is_name_start(c) &&
    c != '_' &&
    (valid[NODE_BOUNDARY] ||
      valid[TYPE_BOUNDARY] ||
      valid[FIELD_BOUNDARY] ||
      valid[DETACHED_IDENTIFIER])
  )
    return scan_name(lexer, valid);
  if (scan_boundary(lexer, valid)) return true;
  if (valid[TYPE_END]) return scan_type(lexer);
  return c == '.' && valid[MISPLACED_ANCHOR] && scan_anchor(lexer, valid);
}
