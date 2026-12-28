package driver

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestChangesOfReadsTheArgumentsOfEachCLI(t *testing.T) {
	for input, want := range map[string][]Change{
		`{"file_path":"a.js","old_string":"one\ntwo\nthree","new_string":"one\n2\nthree"}`:                      {{"a.js", " one\n-two\n+2\n three"}},
		`{"file_path":"a.js","edits":[{"old_string":"a","new_string":"b"},{"old_string":"c","new_string":""}]}`: {{"a.js", "-a\n+b\n@@\n-c\n+"}},
		`{"path":"b.md","content":"# Title\n\nText\n"}`:                                                         {{"b.md", "+# Title\n+\n+Text"}},
		`{"filePath":"b.md","oldString":"x\ny","newString":"x\ny\nz"}`:                                          {{"b.md", " x\n y\n+z"}},
		`{"TargetFile":"c.go","TargetContent":"a","ReplacementContent":"b"}`:                                    {{"c.go", "-a\n+b"}},
		`{"file_path":"a.js"}`: nil,
		`{"command":"ls"}`:     nil,
		`[1]`:                  nil,
	} {
		if got := changesOf(json.RawMessage(input)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %q", input, got)
		}
	}
}

func TestToolEventsSayWhichPartIsForShowing(t *testing.T) {
	hidden, text := secrets{"token-1"}, strings.Repeat("line\n", 200)+"token-1"
	event := hidden.hideIn(hidden.ofTool(Event{Changes: []Change{{"a", "+token-1"}}}, text, json.RawMessage(`{"other":"part"}`)))
	if got := event.Whole[:event.Shown]; got != strings.Repeat("line\n", 200)+"•••" || event.Changes[0].Diff != "+•••" {
		t.Fatalf("%q, %+v", got, event.Changes)
	}
	if short := hidden.ofTool(Event{}, "pwd", json.RawMessage(`{"a":"b"}`)); short.Shown != 0 || short.Whole == "" {
		t.Fatal(short)
	}
}

func TestCodexTellsWhatItChangedInEachFile(t *testing.T) {
	var item codexItem
	if err := json.Unmarshal([]byte(`{"type":"fileChange","changes":[{"path":"new.js","kind":{"type":"add"},"diff":"a\nb\n"},{"path":"old.js","kind":{"type":"update","move_path":null},"diff":"@@ -1 +1 @@\n-a\n+b\n"}]}`), &item); err != nil {
		t.Fatal(err)
	}
	tool, _ := item.tool()
	if want := []Change{{"new.js", "+a\n+b"}, {"old.js", "@@ -1 +1 @@\n-a\n+b\n"}}; !reflect.DeepEqual(tool.changes, want) {
		t.Fatalf("%q", tool.changes)
	}
}
