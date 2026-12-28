package driver

import (
	"encoding/json"
	"strings"
)

// edit is one replacement in the arguments of a tool. The CLIs use different names.
type edit struct {
	OldString  *string `json:"old_string"`
	NewString  *string `json:"new_string"`
	OldString2 *string `json:"oldString"`
	NewString2 *string `json:"newString"`
	Target     *string `json:"TargetContent"`
	Replaced   *string `json:"ReplacementContent"`
}

func (e edit) diff() string {
	before, after := first(e.OldString, e.OldString2, e.Target), first(e.NewString, e.NewString2, e.Replaced)
	if before == nil || after == nil {
		return ""
	}
	return replaced(*before, *after)
}

// changesOf reads what a tool is going to write from its arguments. It is empty for a tool
// that changes no file, or that says so in a way that Kami does not know.
func changesOf(input json.RawMessage) []Change {
	var call struct {
		edit
		FilePath  string  `json:"file_path"`
		FilePath2 string  `json:"filePath"`
		Notebook  string  `json:"notebook_path"`
		Path      string  `json:"path"`
		Target    string  `json:"TargetFile"`
		Content   *string `json:"content"`
		Source    *string `json:"new_source"`
		Code      *string `json:"CodeContent"`
		Edits     []edit  `json:"edits"`
		Chunks    []edit  `json:"ReplacementChunks"`
	}
	if json.Unmarshal(input, &call) != nil {
		return nil
	}
	path := firstOf(call.FilePath, call.FilePath2, call.Notebook, call.Path, call.Target)
	if path == "" {
		return nil
	}
	var diffs []string
	for _, one := range append([]edit{call.edit}, append(call.Edits, call.Chunks...)...) {
		if diff := one.diff(); diff != "" {
			diffs = append(diffs, diff)
		}
	}
	if whole := first(call.Content, call.Source, call.Code); len(diffs) == 0 && whole != nil {
		diffs = append(diffs, marked("+", *whole))
	}
	if len(diffs) == 0 {
		return nil
	}
	return []Change{{Path: path, Diff: strings.Join(diffs, "\n@@\n")}}
}

func first(texts ...*string) *string {
	for _, text := range texts {
		if text != nil {
			return text
		}
	}
	return nil
}

// marked puts a sign before each line.
func marked(sign, text string) string {
	if text == "" {
		return ""
	}
	return sign + strings.ReplaceAll(strings.TrimSuffix(text, "\n"), "\n", "\n"+sign)
}

// replaced is the difference of two texts, whose first and last lines are often the same.
func replaced(before, after string) string {
	const around = 3
	old, new := strings.Split(strings.TrimSuffix(before, "\n"), "\n"), strings.Split(strings.TrimSuffix(after, "\n"), "\n")
	start := 0
	for start < min(len(old), len(new)) && old[start] == new[start] {
		start++
	}
	end := 0
	for end < min(len(old), len(new))-start && old[len(old)-1-end] == new[len(new)-1-end] {
		end++
	}
	var lines []string
	add := func(sign string, texts []string) {
		for _, text := range texts {
			lines = append(lines, sign+text)
		}
	}
	add(" ", old[max(0, start-around):start])
	add("-", old[start:len(old)-end])
	add("+", new[start:len(new)-end])
	add(" ", old[len(old)-end:min(len(old), len(old)-end+around)])
	return strings.Join(lines, "\n")
}
