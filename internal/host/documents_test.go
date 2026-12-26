package host

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"kami/enginebridge"
	"kami/harness/agent"
	sessionformat "kami/harness/session"
	"kami/internal/documents"
	"kami/internal/engineadapters/cliagent"
	"kami/internal/sessionmeta"
)

func TestDocumentsOfEarlierChatsAreCollectedOnce(t *testing.T) {
	root, store := t.TempDir(), openDocuments(t)
	own, channel := uuid.NewString(), uuid.NewString()
	for id, owner := range map[string]string{own: "personal", channel: "channel"} {
		folder := filepath.Join(root, id)
		if err := os.MkdirAll(folder, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(folder, "report.md"), []byte("done"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := (&sessionmeta.Store{Root: sessionmeta.Directory(root)}).Write(sessionmeta.Record{SessionID: id, OwnerScope: owner}); err != nil {
			t.Fatal(err)
		}
		journal, err := (sessionformat.FileStore{Root: sessionLogRoot(root), ProjectCWD: folder, Claim: (&sessionformat.ProcessClaims{}).Acquire}).Create(t.Context(),
			sessionformat.Header{Type: "session", Version: sessionformat.Version, ID: id, CreatedAt: 1, CWD: folder})
		if err != nil {
			t.Fatal(err)
		}
		data, _ := json.Marshal(sessionformat.PresentedFiles{Turn: 1, CallID: "call", Files: []sessionformat.PresentedFile{{Path: filepath.Join(folder, "report.md")}}})
		if err := journal.Append(t.Context(), []sessionformat.Event{{Type: "deliverables/presented", Seq: 0, Time: 5000, Data: data}}); err != nil {
			t.Fatal(err)
		}
		if err := journal.Close(); err != nil {
			t.Fatal(err)
		}
	}
	if err := collectDocuments(t.Context(), root, store); err != nil {
		t.Fatal(err)
	}
	if recent := store.Recent(); len(recent) != 1 || recent[0].Chat != own || !store.Collected() {
		t.Fatalf("got %+v", recent)
	}
}

func TestDocumentsOfCommandLineAgents(t *testing.T) {
	folder, temporary := t.TempDir(), t.TempDir()
	for _, dir := range []string{folder, temporary} {
		if err := os.WriteFile(filepath.Join(dir, "report.md"), []byte("done"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var chats []string
	source := &cliToolSource{presented: func(chat, _ string, _ []sessionformat.PresentedFile) { chats = append(chats, chat) }}
	for _, task := range []cliagent.ToolSession{
		{Options: enginebridge.SessionOptions{Workspace: folder}, FilesDir: temporary},
		{Options: enginebridge.SessionOptions{Workspace: temporary}, FilesDir: temporary}, // The job of an app.
	} {
		available, _, err := source.tools(t.Context(), task)
		if err != nil {
			t.Fatal(err)
		}
		present := toolNamed(t, available, "present")
		if _, err := present.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"report.md"}]}`)); err != nil {
			t.Fatal(err)
		}
	}
	if len(chats) != 1 {
		t.Fatalf("remembered %d deliveries, want 1", len(chats))
	}
}

func openDocuments(t *testing.T) *documents.Store {
	t.Helper()
	store, err := documents.Open(filepath.Join(t.TempDir(), "documents.json"))
	if err != nil {
		t.Fatal(err)
	}
	return store
}

func toolNamed(t *testing.T, available []agent.Tool, name string) agent.Tool {
	t.Helper()
	for _, tool := range available {
		if tool.Spec().Name == name {
			return tool
		}
	}
	t.Fatalf("no tool %s", name)
	return nil
}
