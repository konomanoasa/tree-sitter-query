#include <assert.h>
#include <string.h>

#include "../src/tree_sitter/parser.h"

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

#include "../src/scanner.c"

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
  const bool name[TOKEN_COUNT] = {
    [CALL_NAME_BOUNDARY] = true,
    [UNEXPECTED_CALL_SPACING] = true
  };
  MockLexer mock = source(" foo", 4);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, name));
  assert(mock.lexer.result_symbol == UNEXPECTED_CALL_SPACING && mock.end == 1);
  mock = source(" (b)", 4);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, name));
  assert(mock.lexer.result_symbol == CALL_NAME_BOUNDARY && mock.end == 0);
  const bool marker[TOKEN_COUNT] = {
    [MARKER_BOUNDARY] = true,
    [RESUMPTION] = true
  };
  mock = source(" @x", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, marker));
  assert(mock.lexer.result_symbol == MARKER_BOUNDARY && mock.end == 0);
  mock = source(" $ ?", 4);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, marker));
  assert(mock.lexer.result_symbol == RESUMPTION && mock.end == 0);
  mock = source("?", 1);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, marker));
}

static void space_at_the_end_keeps_only_an_unnamed_marker_pending(void) {
  const bool named[TOKEN_COUNT] = {[MARKER_BOUNDARY] = true, [END] = true};
  MockLexer mock = source(" ", 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, named));
  assert(mock.lexer.result_symbol == MARKER_BOUNDARY && mock.end == 0);
  const bool unnamed[TOKEN_COUNT] = {
    [UNNAMED_MARKER_BOUNDARY] = true,
    [END] = true
  };
  mock = source(" ", 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, unnamed));
  assert(mock.lexer.result_symbol == END && mock.end == 0);
}

static void invalid_text_after_a_name_depends_on_a_following_slash(void) {
  const bool node[TOKEN_COUNT] =
    {[NAME_BREAK] = true, [SUPERTYPE_BREAK] = true, [DESIGNATOR_END] = true};
  const struct {
    const char *input;
    size_t start;
    enum Token token;
  } cases[] = {
    {"$a$ ;c\n/b", 0, SUPERTYPE_BREAK},
    {"$a b", 0, NAME_BREAK},
    {" $/b", 1, SUPERTYPE_BREAK},
    {" $ b", 1, DESIGNATOR_END},
  };
  for (size_t i = 0; i < sizeof cases / sizeof *cases; ++i) {
    MockLexer mock = source(cases[i].input, strlen(cases[i].input));
    assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, node));
    assert(mock.lexer.result_symbol == cases[i].token);
    assert(mock.start == cases[i].start && mock.end == cases[i].start);
  }
  const bool reused[TOKEN_COUNT] = {[DESIGNATOR_END] = true};
  MockLexer mock = source(" $ /b", 5);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, reused));
  assert(mock.lexer.result_symbol == DESIGNATOR_END);
  assert(mock.end == 1 && mock.lexer.lookahead == '/');
}

static void names_end_where_neither_a_name_nor_invalid_text_continues(void) {
  const bool valid[TOKEN_COUNT] = {
    [NAME_END] = true,
    [INVALID_CHARACTER] = true
  };
  MockLexer mock = source("$$b", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == INVALID_CHARACTER && mock.end == 2);
  mock = source(".b", 2);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  mock = source("/b", 2);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == NAME_END && mock.end == 0);
}

static void elements_after_invalid_text_resume_only_an_awaited_place(void) {
  const bool node[TOKEN_COUNT] = {[NODE_BOUNDARY] = true, [RESUMPTION] = true};
  const bool capture[TOKEN_COUNT] = {
    [CAPTURE_BOUNDARY] = true,
    [RESUMPTION] = true
  };
  const bool stray[TOKEN_COUNT] = {
    [STRAY_BOUNDARY] = true,
    [RESUMPTION] = true
  };
  const struct {
    const bool *valid;
    const char *input;
    enum Token token;
  } cases[] = {
    {node, " ;c\n a)", RESUMPTION},
    {node, " a :", NODE_BOUNDARY},
    {node, " (a)", NODE_BOUNDARY},
    {node, ".a?", RESUMPTION},
    {node, ". (a)", NODE_BOUNDARY},
    {capture, ".a", RESUMPTION},
    {capture, " a", CAPTURE_BOUNDARY},
    {stray, " ;c\n: (b)", RESUMPTION},
    {stray, " $ : (b)", STRAY_BOUNDARY},
    {stray, ".a", STRAY_BOUNDARY},
  };
  for (size_t i = 0; i < sizeof cases / sizeof *cases; ++i) {
    MockLexer mock = source(cases[i].input, strlen(cases[i].input));
    assert(
      tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, cases[i].valid)
    );
    assert(mock.lexer.result_symbol == cases[i].token && mock.end == 0);
  }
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

static void boundaries_before_names_depend_on_the_field_separator(void) {
  const bool node[TOKEN_COUNT] = {[NODE_BOUNDARY] = true};
  const bool target[TOKEN_COUNT] = {[FIELD_BOUNDARY] = true};
  const char constraint[] = " name ;c\n: (_)";
  MockLexer mock = source(constraint, sizeof constraint - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, node));
  assert(mock.lexer.result_symbol == NODE_BOUNDARY);
  assert(mock.start == 1 && mock.end == 1);
  mock = source(constraint, sizeof constraint - 1);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, target));
  mock = source(" name )", 7);
  assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, node));
  mock = source(" name )", 7);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, target));
  assert(mock.lexer.result_symbol == FIELD_BOUNDARY);
  assert(mock.start == 1 && mock.end == 1);
}

static void missing_types_are_required_only_before_dependent_elements(void) {
  const bool valid[TOKEN_COUNT] = {[TYPE_BOUNDARY] = true, [TYPE_END] = true};
  const struct {
    const char *input;
    enum Token token;
  } cases[] = {
    {". (b)", TYPE_BOUNDARY},
    {"+ ;c\n(b)", TYPE_BOUNDARY},
    {"@x.y _", TYPE_BOUNDARY},
    {"@. )", TYPE_BOUNDARY},
    {"# a: (b)", TYPE_BOUNDARY},
    {"+ $ : (b)", TYPE_BOUNDARY},
    {"+ ;(b)\n)", TYPE_END},
    {"@x.y)", TYPE_END},
    {"# a )", TYPE_END},
    {"+ a", TYPE_END},
    {"", TYPE_END},
  };
  for (size_t i = 0; i < sizeof cases / sizeof *cases; ++i) {
    MockLexer mock = source(cases[i].input, strlen(cases[i].input));
    assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
    assert(mock.lexer.result_symbol == cases[i].token && mock.end == 0);
  }
}

static void type_ends_do_not_need_a_valid_type_boundary(void) {
  const bool valid[TOKEN_COUNT] = {[COMMENT_MARKER] = true, [TYPE_END] = true};
  const char *const inputs[] = {"", ")", "+ )", "+ a"};
  for (size_t i = 0; i < sizeof inputs / sizeof *inputs; ++i) {
    MockLexer mock = source(inputs[i], strlen(inputs[i]));
    assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
    assert(mock.lexer.result_symbol == TYPE_END && mock.end == 0);
  }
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

static void comment_text_ends_before_nul_and_continues_after_it(void) {
  MockLexer mock = source("a\0\0b", 4);
  const bool valid[TOKEN_COUNT] = {[COMMENT_TEXT] = true, [COMMENT_END] = true};
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == COMMENT_TEXT);
  assert(mock.end == 1 && mock.offset == 1);
  mock = source("\0\0b", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == INVALID_CHARACTER && mock.end == 2);
}

static void undecodable_input_is_read_up_to_the_scalar_after_it(void) {
  const bool valid[TOKEN_COUNT] = {[COMMENT_TEXT] = true, [COMMENT_END] = true};
  MockLexer mock = source("\xff\xff\nb", 4);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == INVALID_ENCODING);
  assert(mock.end == 2 && mock.offset == 3);
  mock = source("\xff", 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == INVALID_ENCODING && mock.end == 1);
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
  MockLexer lf = source("\n\n;", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &lf.lexer, valid));
  assert(lf.lexer.result_symbol == UNESCAPED_LINE_FEED && lf.offset == 2);
}

static void postfix_lookahead_leaves_comments_outside_the_boundary(void) {
  const bool valid[TOKEN_COUNT] = {
    [ELEMENT_END] = true,
    [POSTFIX_START] = true
  };
  const char input[] = " ;x\n ;y\r\n @x";
  MockLexer postfix = source(input, sizeof input - 1);
  assert(tree_sitter_query_external_scanner_scan(NULL, &postfix.lexer, valid));
  assert(postfix.lexer.result_symbol == POSTFIX_START && postfix.end == 0);
  MockLexer next = source(";x\n(b)", 6);
  assert(tree_sitter_query_external_scanner_scan(NULL, &next.lexer, valid));
  assert(next.lexer.result_symbol == ELEMENT_END && next.end == 0);
}

static void elements_end_without_reading_what_follows(void) {
  const bool valid[TOKEN_COUNT] = {
    [COMMENT_MARKER] = true,
    [ELEMENT_END] = true
  };
  MockLexer mock = source(" @x", 3);
  assert(tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == ELEMENT_END && mock.offset == 0);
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

static void error_recovery_scans_no_token(void) {
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; ++i) valid[i] = true;
  const char *const inputs[] = {"\n;x", ". (a)", "$ a", "\"", ""};
  for (size_t i = 0; i < sizeof inputs / sizeof *inputs; ++i) {
    MockLexer mock = source(inputs[i], strlen(inputs[i]));
    assert(!tree_sitter_query_external_scanner_scan(NULL, &mock.lexer, valid));
    assert(mock.offset == 0);
  }
}

int main(void) {
  capture_boundaries_do_not_consume_following_text();
  call_spacing_requires_a_following_name_or_marker();
  space_at_the_end_keeps_only_an_unnamed_marker_pending();
  invalid_text_after_a_name_depends_on_a_following_slash();
  names_end_where_neither_a_name_nor_invalid_text_continues();
  elements_after_invalid_text_resume_only_an_awaited_place();
  field_names_look_past_comments_without_extending_the_name();
  boundaries_before_names_depend_on_the_field_separator();
  missing_types_are_required_only_before_dependent_elements();
  type_ends_do_not_need_a_valid_type_boundary();
  field_boundaries_follow_layout_and_leave_closing_tokens();
  comment_excludes_only_the_final_crlf();
  comment_text_ends_before_nul_and_continues_after_it();
  undecodable_input_is_read_up_to_the_scalar_after_it();
  string_context_disables_comments_and_recognizes_lf();
  postfix_lookahead_leaves_comments_outside_the_boundary();
  elements_end_without_reading_what_follows();
  child_anchor_excludes_layout_and_comments_from_its_range();
  trailing_anchor_depends_on_closure_and_preceding_children();
  error_recovery_scans_no_token();
  return 0;
}
