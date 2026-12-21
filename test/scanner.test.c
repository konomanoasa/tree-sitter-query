#include "../src/scanner.c"
#include <assert.h>

typedef struct {
  TSLexer lexer;
  const char *input;
  size_t length, start, offset, end;
} MockLexer;

static bool mock_eof(const TSLexer *lexer) {
  const MockLexer *mock = (const MockLexer *)lexer;
  return mock->offset == mock->length;
}

static void mock_advance(TSLexer *lexer, bool skip) {
  MockLexer *mock = (MockLexer *)lexer;
  assert(!mock_eof(lexer));
  ++mock->offset;
  if (skip) mock->start = mock->offset;
  lexer->lookahead = mock->input[mock->offset];
}

static void mock_mark_end(TSLexer *lexer) {
  MockLexer *mock = (MockLexer *)lexer;
  mock->end = mock->offset;
}

static MockLexer source(const char *input, size_t length) {
  return (MockLexer){
    .lexer =
      {.lookahead = input[0],
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof},
    .input = input,
    .length = length,
  };
}

static void comment_excludes_only_the_final_crlf(void) {
  const char input[] = " ;ax\r\r\n";
  MockLexer mock = source(input, sizeof input - 1);
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_TEXT] = true,
    [EMPTY_COMMENT] = true
  };
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_TEXT);
  assert(mock.start == 0 && mock.end == 5 && mock.offset == 6);
  mock = source("\r\n", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == EMPTY_COMMENT && mock.end == 0);
}

static void comment_leaves_nul_unconsumed(void) {
  MockLexer mock = source("a\0b", 3);
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_TEXT] = true,
    [EMPTY_COMMENT] = true
  };
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_TEXT);
  assert(mock.end == 1 && mock.offset == 1);
}

static void string_context_disables_comments_and_recognizes_lf(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [STRING_LINE_BREAK] = true
  };
  MockLexer text = source(" ;", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &text.lexer, valid));
  assert(text.offset == 0);
  MockLexer lf = source("\n", 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &lf.lexer, valid));
  assert(lf.lexer.result_symbol == STRING_LINE_BREAK && lf.offset == 1);
}

static void recovery_skips_lf_and_recognizes_comments(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [STRING_LINE_BREAK] = true,
    [ERROR_SENTINEL] = true
  };
  MockLexer lf = source("\n)", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &lf.lexer, valid));
  MockLexer comment = source("\n;x", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &comment.lexer, valid));
  assert(comment.lexer.result_symbol == COMMENT_MARKER);
  assert(comment.start == 1 && comment.end == 2 && comment.offset == 2);
}

int main(void) {
  comment_excludes_only_the_final_crlf();
  comment_leaves_nul_unconsumed();
  string_context_disables_comments_and_recognizes_lf();
  recovery_skips_lf_and_recognizes_comments();
  return 0;
}
