package mcpclient

import (
	"context"
	"encoding/json"
	"slices"
	"testing"
)

func TestOnlyCallsThatWereMadeAreReported(t *testing.T) {
	p := newPages(t)
	m := openManager(t, ManagerOptions{})
	apply(t, m, p.settings(""))
	var called []string
	note := func(_ context.Context, server string, tool ToolDefinition, args json.RawMessage) {
		called = append(called, server+" "+tool.RawName+" "+string(args))
	}
	name, args := PublicToolName("pages", "create.page"), json.RawMessage(`{"title":"Trip"}`)
	held := m.NewGuardedScope(func(context.Context, string, ToolDefinition, json.RawMessage) error { return waits{} }).OnCalled(note)
	defer held.Close()
	if _, err := findTool(t, held, name).Execute(t.Context(), args); err != nil || len(called) != 0 {
		t.Fatal(called, err)
	}
	free := m.NewGuardedScope(nil).OnCalled(note)
	defer free.Close()
	if _, err := findTool(t, free, name).Execute(t.Context(), args); err != nil || !slices.Equal(called, []string{`pages create.page {"title":"Trip"}`}) {
		t.Fatal(called, err)
	}
}
