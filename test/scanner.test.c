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

static void capture_boundaries_do_not_consume_following_text(void) {
  const bool valid[TOKEN_COUNT] = {[END] = true, [CAPTURE_BOUNDARY] = true};
  MockLexer end = source("", 0);
  assert(tree_sitter_query_external_scanner_scan(NULL, &end.lexer, valid));
  assert(end.lexer.result_symbol == END && end.offset == 0);
  MockLexer boundary = source(" name", 5);
  assert(tree_sitter_query_external_scanner_scan(NULL, &boundary.lexer, valid));
  assert(
    boundary.lexer.result_symbol == CAPTURE_BOUNDARY && boundary.offset == 0
  );
  MockLexer name = source("_x", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &name.lexer, valid));
}

static void call_spacing_requires_a_following_name_or_marker(void) {
  const bool name[TOKEN_COUNT] = {[CALL_NAME_BOUNDARY] = true};
  MockLexer gap = source(" foo", 4);
  assert(tree_sitter_query_external_scanner_scan(NULL, &gap.lexer, name));
  assert(gap.lexer.result_symbol == UNEXPECTED_CALL_SPACING && gap.end == 1);
  const bool marker[TOKEN_COUNT] = {[MARKER_BOUNDARY] = true};
  MockLexer missing = source(" @x", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &missing.lexer, marker));
  assert(missing.lexer.result_symbol == MARKER_BOUNDARY && missing.end == 0);
  MockLexer present = source("?", 1);
  assert(
    !tree_sitter_query_external_scanner_scan(NULL, &present.lexer, marker)
  );
}

static void field_names_look_past_comments_without_extending_the_name(void) {
  const bool valid[TOKEN_COUNT] = {[DETACHED_IDENTIFIER] = true};
  const char input[] = "name ;c\n: (_)";
  MockLexer field = source(input, sizeof input - 1);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &field.lexer, valid));
  MockLexer detached = source("na.me )", 7);
  assert(tree_sitter_query_external_scanner_scan(NULL, &detached.lexer, valid));
  assert(
    detached.lexer.result_symbol == DETACHED_IDENTIFIER && detached.end == 5
  );
}

static void field_boundaries_follow_layout_and_leave_closing_tokens(void) {
  const bool valid[TOKEN_COUNT] = {[FIELD_BOUNDARY] = true, [END] = true};
  MockLexer close = source("  ]", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &close.lexer, valid));
  assert(close.lexer.result_symbol == FIELD_BOUNDARY);
  assert(close.start == 2 && close.offset == 2);
  MockLexer end = source("  ", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &end.lexer, valid));
  assert(end.lexer.result_symbol == END && end.start == 2);
}

static void comment_excludes_only_the_final_crlf(void) {
  const char input[] = " ;ax\r\r\n";
  MockLexer mock = source(input, sizeof input - 1);
  const bool valid[TOKEN_COUNT] = {[COMMENT_TEXT] = true, [COMMENT_END] = true};
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_TEXT);
  assert(mock.start == 0 && mock.end == 5 && mock.offset == 6);
  mock = source("\r\n", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_END && mock.end == 0);
}

static void comment_leaves_nul_unconsumed(void) {
  MockLexer mock = source("a\0b", 3);
  const bool valid[TOKEN_COUNT] = {[COMMENT_TEXT] = true, [COMMENT_END] = true};
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_TEXT);
  assert(mock.end == 1 && mock.offset == 1);
}

static void string_context_disables_comments_and_recognizes_lf(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [STRING_CONTENT] = true,
    [UNESCAPED_LINE_FEED] = true
  };
  MockLexer text = source(" ;", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &text.lexer, valid));
  assert(text.lexer.result_symbol == STRING_CONTENT && text.end == 2);
  MockLexer lf = source("\n", 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &lf.lexer, valid));
  assert(lf.lexer.result_symbol == UNESCAPED_LINE_FEED && lf.offset == 1);
}

static void postfix_lookahead_leaves_comments_outside_the_boundary(void) {
  const bool valid[TOKEN_COUNT] = {
    [PATTERN_END] = true,
    [POSTFIX_START] = true
  };
  const char input[] = " ;x\n ;y\r\n @x";
  MockLexer postfix = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &postfix.lexer, valid));
  assert(postfix.lexer.result_symbol == POSTFIX_START && postfix.end == 0);
  MockLexer next = source(";x\n(b)", 6);
  assert(tree_sitter_query_external_scanner_scan(NULL, &next.lexer, valid));
  assert(next.lexer.result_symbol == PATTERN_END && next.end == 0);
}

static void child_anchor_excludes_layout_and_comments_from_its_range(void) {
  const bool valid[TOKEN_COUNT] = {
    [CHILD_ANCHOR] = true,
    [MISPLACED_ANCHOR] = true,
    [TRAILING_ANCHOR] = true,
    [UNFINISHED_ANCHOR] = true
  };
  const char input[] = " .\t;first\r)\n;\r\n (b)";
  MockLexer mock = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == CHILD_ANCHOR);
  assert(mock.start == 1 && mock.end == 2 && mock.lexer.lookahead == '(');
  const char malformed[] = ". ;\xff)\n (b)";
  mock = source(malformed, sizeof malformed - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.end == 1 && mock.lexer.lookahead == '(');
}

static void trailing_anchor_depends_on_closure_and_preceding_children(void) {
  const bool valid[TOKEN_COUNT] = {
    [CHILD_ANCHOR] = true,
    [MISPLACED_ANCHOR] = true,
    [TRAILING_ANCHOR] = true,
    [UNFINISHED_ANCHOR] = true
  };
  MockLexer direct = source(".)", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &direct.lexer, valid));
  assert(direct.lexer.result_symbol == TRAILING_ANCHOR && direct.end == 1);
  MockLexer open = source(". ", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &open.lexer, valid));
  assert(open.lexer.result_symbol == UNFINISHED_ANCHOR && open.end == 1);
  const char input[] = ". ;first\r\n;second\n\v\f)";
  MockLexer mock = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == TRAILING_ANCHOR && mock.end == 1);
  assert(mock.lexer.lookahead == ')');
  const bool siblings[TOKEN_COUNT] = {
    [SIBLING_ANCHOR] = true,
    [MISPLACED_ANCHOR] = true
  };
  mock = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, siblings));
  assert(mock.lexer.result_symbol == SIBLING_ANCHOR && mock.end == 1);
}

static void recovery_recognizes_comments_without_scanning_child_anchors(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [STRING_CONTENT] = true,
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
  capture_boundaries_do_not_consume_following_text();
  call_spacing_requires_a_following_name_or_marker();
  field_names_look_past_comments_without_extending_the_name();
  field_boundaries_follow_layout_and_leave_closing_tokens();
  comment_excludes_only_the_final_crlf();
  comment_leaves_nul_unconsumed();
  string_context_disables_comments_and_recognizes_lf();
  postfix_lookahead_leaves_comments_outside_the_boundary();
  child_anchor_excludes_layout_and_comments_from_its_range();
  trailing_anchor_depends_on_closure_and_preceding_children();
  recovery_recognizes_comments_without_scanning_child_anchors();
  return 0;
}
