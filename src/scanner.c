#include "tree_sitter/parser.h"
#include "tokens.h"

static bool is_layout(int32_t c) {
  return c == ' ' || (c >= '\t' && c <= '\r');
}

static bool take_scalar(TSLexer *lexer) {
  int32_t first = lexer->lookahead;
  if (first < 0) return false;
  lexer->advance(lexer, false);
  if (first < 0xd800 || first > 0xdfff) return true;
  int32_t low = lexer->lookahead;
  if (first > 0xdbff || low < 0xdc00 || low > 0xdfff) return false;
  lexer->advance(lexer, false);
  return true;
}

static bool scan_child_anchor(TSLexer *lexer) {
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  for (;;) {
    while (is_layout(lexer->lookahead)) lexer->advance(lexer, false);
    if (lexer->lookahead != ';') break;
    while (lexer->lookahead != '\n' && lexer->lookahead != '\0')
      if (!take_scalar(lexer)) return false;
  }
  if (lexer->lookahead == ')') return false;
  lexer->result_symbol = CHILD_ANCHOR;
  return true;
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
  if (valid_symbols[EMPTY_COMMENT] && !valid_symbols[ERROR_SENTINEL]) {
    lexer->result_symbol = EMPTY_COMMENT;
    while (lexer->lookahead != '\n' && lexer->lookahead != '\0') {
      const bool cr = lexer->lookahead == '\r';
      if (cr) lexer->mark_end(lexer);
      if (!take_scalar(lexer)) return false;
      if (cr && lexer->lookahead == '\n') return true;
      lexer->result_symbol = COMMENT_TEXT;
    }
    lexer->mark_end(lexer);
    return true;
  }
  if (valid_symbols[STRING_LINE_BREAK] && !valid_symbols[ERROR_SENTINEL]) {
    if (lexer->lookahead == '\n') {
      lexer->advance(lexer, false);
      lexer->result_symbol = STRING_LINE_BREAK;
      return true;
    }
    if (lexer->lookahead == '\\' && valid_symbols[ESCAPE_SEQUENCE]) {
      lexer->advance(lexer, false);
      if (lexer->eof(lexer) || !take_scalar(lexer)) return false;
      lexer->result_symbol = ESCAPE_SEQUENCE;
      return true;
    }
    if (!valid_symbols[STRING_CONTENT]) return false;
    bool consumed = false;
    while (
      !lexer->eof(lexer) &&
      lexer->lookahead != '"' &&
      lexer->lookahead != '\\' &&
      lexer->lookahead != '\n'
    ) {
      if (!take_scalar(lexer)) return false;
      consumed = true;
    }
    lexer->result_symbol = STRING_CONTENT;
    return consumed;
  }
  while (is_layout(lexer->lookahead)) lexer->advance(lexer, true);
  if (
    lexer->lookahead == '.' &&
    valid_symbols[CHILD_ANCHOR] &&
    !valid_symbols[ERROR_SENTINEL]
  )
    return scan_child_anchor(lexer);
  if (!valid_symbols[COMMENT_MARKER] || lexer->lookahead != ';') return false;
  lexer->result_symbol = COMMENT_MARKER;
  lexer->advance(lexer, false);
  lexer->mark_end(lexer);
  return true;
}
