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
  for (;;) {
    lexer->mark_end(lexer);
    int32_t c = lexer->lookahead;
    if (c >= 0 && (c < 0xd800 || c > 0xdfff)) break;
    if (take_scalar(lexer)) break;
  }
  return emit(lexer, INVALID_ENCODING);
}

static bool scan_text(TSLexer *lexer, bool comment) {
  bool content = false;
  enum Token body = comment ? COMMENT_TEXT : STRING_CONTENT;
  for (;;) {
    int32_t c = lexer->lookahead;
    if (
      lexer->eof(lexer) ||
      c == '\n' ||
      (comment ? c == 0 : c == '"' || c == '\\')
    ) {
      lexer->mark_end(lexer);
      if (content) return emit(lexer, body);
      if (comment) return emit(lexer, COMMENT_END);
      if (lexer->eof(lexer)) return emit(lexer, END);
      if (c == '"') return false;
      lexer->advance(lexer, false);
      lexer->mark_end(lexer);
      if (c == '\n') return emit(lexer, UNESCAPED_LINE_FEED);
      if (lexer->eof(lexer)) return emit(lexer, UNFINISHED_ESCAPE);
      if (!take_scalar(lexer)) return emit(lexer, ESCAPE_PREFIX);
      lexer->mark_end(lexer);
      return emit(lexer, ESCAPE_SEQUENCE);
    }
    if ((comment && c == '\r') || c < 0 || (c >= 0xd800 && c <= 0xdfff))
      lexer->mark_end(lexer);
    if (!take_scalar(lexer)) {
      if (content) return emit(lexer, body);
      return scan_encoding_error(lexer);
    }
    if (comment && c == '\r' && lexer->lookahead == '\n')
      return emit(lexer, content ? COMMENT_TEXT : COMMENT_END);
    content = true;
  }
}

static bool invalid_character(int32_t c) {
  if (is_name_start(c) || is_layout(c)) return false;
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

static bool scan_invalid(TSLexer *lexer) {
  if (!take_scalar(lexer)) return scan_encoding_error(lexer);
  lexer->mark_end(lexer);
  while (!lexer->eof(lexer) && invalid_character(lexer->lookahead)) {
    if (!take_scalar(lexer)) break;
    lexer->mark_end(lexer);
  }
  return emit(lexer, INVALID_CHARACTER);
}

static bool scan_call(TSLexer *lexer, bool name) {
  if (lexer->eof(lexer)) return emit(lexer, END);
  if (invalid_character(lexer->lookahead)) return scan_invalid(lexer);
  bool gap = is_layout(lexer->lookahead);
  lexer->mark_end(lexer);
  while (is_layout(lexer->lookahead)) lexer->advance(lexer, false);
  int32_t c = lexer->lookahead;
  if (name ? is_name_start(c) : c == '?' || c == '!') {
    if (!gap) return false;
    lexer->mark_end(lexer);
    return emit(lexer, UNEXPECTED_CALL_SPACING);
  }
  return emit(lexer, name ? CALL_NAME_BOUNDARY : MARKER_BOUNDARY);
}

static void skip_trivia(TSLexer *lexer) {
  for (;;) {
    while (is_layout(lexer->lookahead)) lexer->advance(lexer, false);
    if (lexer->lookahead != ';') break;
    while (lexer->lookahead != '\n' && lexer->lookahead != '\0')
      lexer->advance(lexer, false);
  }
}

static bool scan_name(TSLexer *lexer, bool after_missing) {
  lexer->mark_end(lexer);
  do {
    lexer->advance(lexer, false);
  } while (is_name_start(lexer->lookahead) || lexer->lookahead == '.');
  if (!after_missing) lexer->mark_end(lexer);
  skip_trivia(lexer);
  if (after_missing)
    return lexer->lookahead == ':' && emit(lexer, TYPE_BOUNDARY);
  return lexer->lookahead != ':' &&
    !lexer->eof(lexer) &&
    emit(lexer, DETACHED_IDENTIFIER);
}

static bool scan_anchor(TSLexer *lexer, const bool *valid) {
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  skip_trivia(lexer);
  int32_t c = lexer->lookahead;
  bool delimited = c == '(' || c == '[' || c == '"';
  if (valid[NODE_BOUNDARY] && !delimited) return false;
  if (valid[CHILD_ANCHOR] || valid[SIBLING_ANCHOR]) {
    bool trailing = c == ')' || c == ']' || lexer->eof(lexer);
    if (trailing && valid[CHILD_ANCHOR])
      return emit(
        lexer,
        lexer->eof(lexer) ? UNFINISHED_ANCHOR : TRAILING_ANCHOR
      );
    if (trailing || delimited || is_name_start(c))
      return emit(lexer, valid[CHILD_ANCHOR] ? CHILD_ANCHOR : SIBLING_ANCHOR);
  }
  return emit(lexer, MISPLACED_ANCHOR);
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
  const bool *valid_symbols
) {
  (void)payload;
  if (!valid_symbols[ERROR_SENTINEL]) {
    if (valid_symbols[PATTERN_END]) {
      lexer->mark_end(lexer);
      skip_trivia(lexer);
      int32_t c = lexer->lookahead;
      bool postfix = c == '@' || c == '?' || c == '+' || c == '*';
      return emit(lexer, postfix ? POSTFIX_START : PATTERN_END);
    }
    if (valid_symbols[COMMENT_END]) return scan_text(lexer, true);
    if (valid_symbols[STRING_CONTENT]) return scan_text(lexer, false);
    if (valid_symbols[CALL_NAME_BOUNDARY] || valid_symbols[MARKER_BOUNDARY])
      return scan_call(lexer, valid_symbols[CALL_NAME_BOUNDARY]);
    if (valid_symbols[CAPTURE_BOUNDARY] || valid_symbols[SUBTYPE_BOUNDARY]) {
      if (lexer->eof(lexer)) return emit(lexer, END);
      if (invalid_character(lexer->lookahead)) return scan_invalid(lexer);
      if (
        is_name_start(lexer->lookahead) ||
        (valid_symbols[SUBTYPE_BOUNDARY] && lexer->lookahead == '"')
      )
        return false;
      return emit(
        lexer,
        valid_symbols[CAPTURE_BOUNDARY] ? CAPTURE_BOUNDARY : SUBTYPE_BOUNDARY
      );
    }
  }
  while (is_layout(lexer->lookahead)) lexer->advance(lexer, true);
  if (!valid_symbols[ERROR_SENTINEL]) {
    if (lexer->eof(lexer)) return valid_symbols[END] && emit(lexer, END);
    int32_t c = lexer->lookahead;
    if (c != ';') {
      bool close = c == ')' || c == ']';
      if (valid_symbols[EMPTY_BOUNDARY] && close)
        return emit(lexer, EMPTY_BOUNDARY);
      if (valid_symbols[SUPERTYPE_BOUNDARY] && c == '/')
        return emit(lexer, SUPERTYPE_BOUNDARY);
      if (
        is_name_start(c) &&
        c != '_' &&
        (valid_symbols[TYPE_BOUNDARY] || valid_symbols[DETACHED_IDENTIFIER])
      )
        return scan_name(lexer, valid_symbols[TYPE_BOUNDARY]);
      if (
        valid_symbols[FIELD_BOUNDARY] &&
        c != '(' &&
        c != '[' &&
        c != '"' &&
        !is_name_start(c)
      )
        return emit(lexer, FIELD_BOUNDARY);
      if (valid_symbols[INVALID_CHARACTER] && invalid_character(c))
        return scan_invalid(lexer);
      if (valid_symbols[NEGATION_BOUNDARY] && !is_name_start(c))
        return emit(lexer, NEGATION_BOUNDARY);
      if (
        valid_symbols[TYPE_BOUNDARY] && !is_name_start(c) && c != '"' && !close
      )
        return emit(lexer, TYPE_BOUNDARY);
      if (
        valid_symbols[NODE_BOUNDARY] &&
        !is_name_start(c) &&
        c != '(' &&
        c != '[' &&
        c != '"' &&
        c != '#' &&
        c != '.' &&
        !close
      )
        return emit(lexer, NODE_BOUNDARY);
      if (valid_symbols[PAREN_BOUNDARY] && c == ']')
        return emit(lexer, PAREN_BOUNDARY);
      if (valid_symbols[BRACKET_BOUNDARY] && c == ')')
        return emit(lexer, BRACKET_BOUNDARY);
    }
    if (c == '.' && valid_symbols[MISPLACED_ANCHOR])
      return scan_anchor(lexer, valid_symbols);
  }
  if (!valid_symbols[COMMENT_MARKER] || lexer->lookahead != ';') return false;
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  return emit(lexer, COMMENT_MARKER);
}
