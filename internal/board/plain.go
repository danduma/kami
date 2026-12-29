package board

import (
	"regexp"
	"strings"
)

var plainMarks = []struct {
	mark *regexp.Regexp
	text string
}{
	{regexp.MustCompile("(?m)^[ \t]*(```|~~~).*\n?"), ""},
	{regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`), "$1"},
	{regexp.MustCompile(`<((?:https?://|mailto:)[^>\s]+)>`), "$1"},
	{regexp.MustCompile(`(?i)<br\s*/?>`), "\n"},
	{regexp.MustCompile(`(?m)^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|={3,}[ \t]*)$`), ""},
	{regexp.MustCompile(`(?m)^[ \t]{0,3}(?:>[ \t]?)+`), ""},
	{regexp.MustCompile(`(?m)^[ \t]{0,3}#{1,6}[ \t]+`), ""},
	{regexp.MustCompile(`(?m)^([ \t]*)[-*+][ \t]+(?:\[[ xX]\][ \t]+)?`), "$1• "},
	{regexp.MustCompile(`\*\*(.+?)\*\*`), "$1"},
	{regexp.MustCompile(`\b__(.+?)__\b`), "$1"},
	{regexp.MustCompile(`~~(.+?)~~`), "$1"},
	{regexp.MustCompile("`([^`\n]+)`"), "$1"},
	{regexp.MustCompile(`(^|[^\w*\\])\*([^\s*](?:[^*\n]*[^\s*])?)\*`), "$1$2"},
	{regexp.MustCompile(`\b_([^\s_](?:[^_\n]*[^\s_])?)_\b`), "$1"},
	{regexp.MustCompile("\\\\([\\\\*_`~#|>\\[\\]()!+.-])"), "$1"},
	{regexp.MustCompile(`\n\s*\n`), "\n"},
}

var tableRule = regexp.MustCompile(`^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$`)

// plainText drops the marks of Markdown for a notification, which shows text as it is.
// `plainText` in frontend/src/chat/plainText.ts does the same for the clients.
func plainText(markdown string) string {
	text := plainTables(strings.ReplaceAll(markdown, "\r\n", "\n"))
	for _, one := range plainMarks {
		text = one.mark.ReplaceAllString(text, strings.ReplaceAll(strings.ReplaceAll(one.text, "$1", "${1}"), "$2", "${2}"))
	}
	return strings.TrimSpace(text)
}

// plainTables writes each row of a table as a line with dots between its cells.
func plainTables(text string) string {
	lines, out := strings.Split(text, "\n"), []string{}
	for at := 0; at < len(lines); at++ {
		if at+1 >= len(lines) || !strings.Contains(lines[at], "|") || !strings.Contains(lines[at+1], "|") || !tableRule.MatchString(lines[at+1]) {
			out = append(out, lines[at])
			continue
		}
		out = append(out, plainRow(lines[at]))
		for at++; at+1 < len(lines) && strings.Contains(lines[at+1], "|"); at++ {
			out = append(out, plainRow(lines[at+1]))
		}
	}
	return strings.Join(out, "\n")
}

func plainRow(line string) string {
	const escaped = "\x00"
	cells := []string{}
	for _, cell := range strings.Split(strings.ReplaceAll(line, `\|`, escaped), "|") {
		if cell = strings.TrimSpace(cell); cell != "" {
			cells = append(cells, strings.ReplaceAll(cell, escaped, "|"))
		}
	}
	return strings.Join(cells, " · ")
}
