#include "tree_sitter/parser.h"
#include "tokens.h"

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
  if (valid_symbols[STRING_LINE_BREAK] && !valid_symbols[ERROR_SENTINEL]) {
    if (lexer->lookahead != '\n') return false;
    lexer->advance(lexer, false);
    lexer->result_symbol = STRING_LINE_BREAK;
    return true;
  }
  while (
    lexer->lookahead == ' ' ||
    (lexer->lookahead >= '\t' && lexer->lookahead <= '\r')
  )
    lexer->advance(lexer, true);
  if (lexer->lookahead != ';') return false;
  lexer->result_symbol = COMMENT;
  do {
    const bool cr = lexer->lookahead == '\r';
    if (cr) lexer->mark_end(lexer);
    lexer->advance(lexer, false);
    if (cr && lexer->lookahead == '\n') return true;
  } while (lexer->lookahead != '\n' && lexer->lookahead != '\0');
  lexer->mark_end(lexer);
  return true;
}
