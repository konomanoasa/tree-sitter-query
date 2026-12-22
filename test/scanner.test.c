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

static void child_anchor_excludes_layout_and_comments_from_its_range(void) {
  const bool valid[TOKEN_COUNT] = {[CHILD_ANCHOR] = true};
  const char input[] = " .\t;first\r)\n;\r\n (b)";
  MockLexer mock = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == CHILD_ANCHOR);
  assert(mock.start == 1 && mock.end == 2 && mock.lexer.lookahead == '(');
}

static void child_anchor_is_not_supplied_before_a_closing_parenthesis(void) {
  const bool valid[TOKEN_COUNT] = {[CHILD_ANCHOR] = true};
  MockLexer direct = source(".)", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &direct.lexer, valid));
  const char input[] = ". ;first\r\n;second\n\v\f)";
  MockLexer mock = source(input, sizeof input - 1);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.lookahead == ')');
}

static void recovery_recognizes_comments_without_scanning_child_anchors(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [STRING_LINE_BREAK] = true,
    [CHILD_ANCHOR] = true,
    [ERROR_SENTINEL] = true
  };
  MockLexer lf = source("\n)", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &lf.lexer, valid));
  MockLexer comment = source("\n;x", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &comment.lexer, valid));
  assert(comment.lexer.result_symbol == COMMENT_MARKER);
  assert(comment.start == 1 && comment.end == 2 && comment.offset == 2);
  MockLexer dot = source(". (a)", 5);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &dot.lexer, valid));
  assert(dot.offset == 0);
}

int main(void) {
  comment_excludes_only_the_final_crlf();
  comment_leaves_nul_unconsumed();
  string_context_disables_comments_and_recognizes_lf();
  child_anchor_excludes_layout_and_comments_from_its_range();
  child_anchor_is_not_supplied_before_a_closing_parenthesis();
  recovery_recognizes_comments_without_scanning_child_anchors();
  return 0;
}
