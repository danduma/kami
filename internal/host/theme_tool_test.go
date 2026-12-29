package host

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"kami/harness/agentpreset"
	"kami/internal/themes"
)

func TestThemeToolMakesAThemeAndGivesItToAChatAndATopic(t *testing.T) {
	root, service := topicFixture(t)
	workspace := t.TempDir()
	drawn := image.NewRGBA(image.Rect(0, 0, 40, 40))
	draw.Draw(drawn, drawn.Bounds(), image.NewUniform(color.RGBA{40, 120, 230, 255}), image.Point{}, draw.Src)
	var picture bytes.Buffer
	if err := png.Encode(&picture, drawn); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspace, "sea.png"), picture.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	travel, err := service.Create(t.Context(), "Travel plans")
	if err != nil {
		t.Fatal(err)
	}
	chat := uuid.NewString()
	if err := service.MoveChat(t.Context(), chat, travel.Slug); err != nil {
		t.Fatal(err)
	}
	store := themes.New(filepath.Join(root, "workspaces", "themes"), filepath.Join(root, "chat-themes.json"))
	tools := themeTools(themeTool{store: store, topics: service, chat: chat, workspace: workspace}, agentpreset.Selection{})
	if len(tools) != 1 || len(themeTools(themeTool{store: store}, agentpreset.Selection{DenyNames: []string{"chat_theme"}})) != 0 {
		t.Fatal("the selection of tools is not followed")
	}
	call := func(args string) string {
		t.Helper()
		if err := tools[0].Validate(json.RawMessage(args)); err != nil {
			t.Fatal(err)
		}
		text, err := tools[0].Execute(t.Context(), json.RawMessage(args))
		if err != nil {
			t.Fatal(err)
		}
		return text
	}
	if text := call(`{"action":"save","name":"Open sea","picture":"sea.png"}`); !strings.Contains(text, "open-sea") || !strings.Contains(text, "#2878e6") {
		t.Fatal(text)
	}
	call(`{"action":"use","theme":"open-sea","topic":"` + travel.Slug + `"}`)
	if text := call(`{"action":"list"}`); !strings.Contains(text, `"fromItsTopic":{"theme":"open-sea"}`) || !strings.Contains(text, `"theme":"health"`) {
		t.Fatal(text)
	}
	call(`{"action":"use","color":"#2b93a0"}`)
	view, err := store.View()
	if err != nil || view.Chats[travel.SessionID].Theme != "open-sea" || view.Chats[chat] != (themes.Choice{Color: "#2b93a0"}) {
		t.Fatalf("%+v %v", view.Chats, err)
	}
	for _, args := range []string{`{}`, `{"action":"delete","theme":"open-sea"}`, `{"action":"use"}`, `{"action":"save","name":"A"}`, `{"action":"list","extra":1}`} {
		if tools[0].Validate(json.RawMessage(args)) == nil {
			t.Errorf("%s was accepted", args)
		}
	}
	if _, err := tools[0].Execute(t.Context(), json.RawMessage(`{"action":"use","theme":"gone"}`)); err == nil {
		t.Error("a theme that is not there was chosen")
	}
}
