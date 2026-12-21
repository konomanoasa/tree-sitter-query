#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <tree_sitter/api.h>
#include <tree_sitter/tree-sitter-query.h>

int main(int argc, char **argv) {
  assert(argc == 2);
  const char source[] = "; hello\n(identifier) @name\n";
  const TSLanguage *language = tree_sitter_query();
  TSParser *parser = ts_parser_new();
  assert(ts_parser_set_language(parser, language));
  TSTree *tree =
    ts_parser_parse_string(parser, NULL, source, sizeof(source) - 1);
  assert(tree);
  TSNode root = ts_tree_root_node(tree);
  assert(strcmp(ts_node_type(root), "query") == 0);
  assert(!ts_node_has_error(root));
  assert(ts_node_start_byte(root) == 0);
  assert(ts_node_end_byte(root) == sizeof(source) - 1);

  uint32_t offset;
  TSQueryError error;
  TSQuery *query =
    ts_query_new(language, argv[1], (uint32_t)strlen(argv[1]), &offset, &error);
  assert(query);
  TSQueryCursor *cursor = ts_query_cursor_new();
  ts_query_cursor_exec(cursor, query, root);
  TSQueryMatch match;
  uint32_t index;
  unsigned comments = 0;
  const uint32_t boundaries[] = {0, 1, 7};
  while (ts_query_cursor_next_capture(cursor, &match, &index)) {
    TSQueryCapture capture = match.captures[index];
    uint32_t length;
    const char *name =
      ts_query_capture_name_for_id(query, capture.index, &length);
    if (length != 7 || memcmp(name, "comment", length) != 0) continue;
    assert(comments < 2);
    assert(ts_node_start_byte(capture.node) == boundaries[comments]);
    assert(ts_node_end_byte(capture.node) == boundaries[comments + 1]);
    ++comments;
  }
  assert(comments == 2);

  ts_query_cursor_delete(cursor);
  ts_query_delete(query);
  ts_tree_delete(tree);
  ts_parser_delete(parser);
  puts("Parsed a query and captured its comment.");
  return 0;
}
