package speech

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestChoiceIsExplicitAndSurvivesRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "speech.json")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if s.Settings().Source != Auto {
		t.Fatal("new installations must choose by themselves")
	}
	// Without a ChatGPT sign-in or a model, there is only the device. A key for an outside
	// service does not make it part of the automatic choice.
	if err := s.Transcribe(context.Background(), Audio{}, func(Update) error { t.Fatal("unexpected result"); return nil }); err != ErrDevice {
		t.Fatalf("unselected: %v", err)
	}
	if err := s.Save(Settings{Source: "outside", APIKey: "test-key"}); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	got := reopened.Settings()
	if got.Source != "outside" || !got.HasAPIKey || got.APIKey != "" {
		t.Fatalf("public settings: %+v", got)
	}
	if err := reopened.Save(Settings{Source: "local", LocalURL: "http://127.0.0.1:8178/inference"}); err != nil {
		t.Fatal(err)
	}
	if err := reopened.Save(Settings{Source: "outside"}); err != nil {
		t.Fatal(err)
	}
	if !reopened.Settings().HasAPIKey {
		t.Fatal("switching providers lost the Host key")
	}
	bytes, _ := os.ReadFile(path)
	if !strings.Contains(string(bytes), "test-key") {
		t.Fatal("key must stay on Host")
	}
}

func TestLocalCannotBeAnOutsideService(t *testing.T) {
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"))
	if err := s.Save(Settings{Source: "local", LocalURL: "https://example.com/inference"}); err == nil {
		t.Fatal("outside URL labeled local")
	}
	if s.Settings().Source != Auto {
		t.Fatal("failed save changed selection")
	}
}

func TestHTTPSettingsAndUnselectedAudio(t *testing.T) {
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"))
	h := s.Handler()
	call := func(method, path, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		return w
	}
	if w := call("POST", Path+"/transcribe", "no recording"); w.Code != http.StatusConflict {
		t.Fatalf("unselected audio: %d %s", w.Code, w.Body)
	}
	w := call("PUT", Path+"/settings", `{"source":"outside","apiKey":"secret"}`)
	if w.Code != 200 || strings.Contains(w.Body.String(), "secret") {
		t.Fatalf("save: %d %s", w.Code, w.Body)
	}
	var got Settings
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || !got.HasAPIKey {
		t.Fatalf("view: %+v %v", got, err)
	}
	if w := call("GET", Path+"/settings", ""); w.Code != 200 || strings.Contains(w.Body.String(), "secret") {
		t.Fatalf("get: %d %s", w.Code, w.Body)
	}
	if w := call("PUT", Path+"/settings", `{"source":"device"}`); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if w := call("POST", Path+"/transcribe", ""); w.Code != 409 {
		t.Fatal(w.Code)
	}
}

func TestSwitchToDeviceDoesNotRequireWorkingLocalConfiguration(t *testing.T) {
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"))
	if err := s.Save(Settings{Source: "device", LocalURL: "unfinished edit"}); err != nil {
		t.Fatalf("device fallback blocked by unused local URL: %v", err)
	}
}

// Each Host is a container, so whisper.cpp on the owner's computer is reached by Docker's name for it.
func TestLocalReachesTheComputerRunningTheHost(t *testing.T) {
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"))
	const computer = "http://host.docker.internal:8178/inference"
	if got := s.Settings().LocalURL; got != computer {
		t.Fatalf("default: %s", got)
	}
	if err := s.Save(Settings{Source: "local", LocalURL: computer}); err != nil {
		t.Fatal(err)
	}
	for _, outside := range []string{"http://host.docker.internal.example.com/inference", "http://192.0.2.1/inference", "http://example.com/inference"} {
		if err := s.Save(Settings{Source: "local", LocalURL: outside}); err == nil {
			t.Errorf("accepted %s as local", outside)
		}
	}
}

func TestAutomaticChoiceAndExplicitOnes(t *testing.T) {
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"))
	signedIn := false
	s.SignedIn = func() bool { return signedIn }
	if got := s.source(ChatGPT); got != Device {
		t.Errorf("without a sign-in: %s", got)
	}
	signedIn = true
	for asked, want := range map[string]string{"": ChatGPT, ChatGPT: ChatGPT, Outside: ChatGPT, "parakeet-v3": ChatGPT} {
		if got := s.source(asked); got != want {
			t.Errorf("asked for %q: %s", asked, got)
		}
	}
	if err := s.Save(Settings{Source: Local}); err != nil {
		t.Fatal(err)
	}
	if got := s.source(ChatGPT); got != Local {
		t.Errorf("a device overruled the owner: %s", got)
	}
	if err := s.Save(Settings{Source: "no-such-model"}); err == nil {
		t.Error("saved an unknown model")
	}
}

type slow struct{}

func (slow) Transcribe(_ context.Context, _ Audio, emit func(Update) error) error {
	time.Sleep(60 * time.Millisecond)
	return emit(Update{Text: "heard", Final: true})
}

// Without a sign of life, a client could not tell a slow model from a lost connection.
func TestTheClientHearsThatItsRecordingIsWorkedOn(t *testing.T) {
	before := alive
	alive = 10 * time.Millisecond
	defer func() { alive = before }()
	s, _ := Open(filepath.Join(t.TempDir(), "speech.json"), func(Settings) Provider { return slow{} })
	s.SignedIn = func() bool { return true }
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest("POST", Path+"/transcribe", strings.NewReader("RIFF0000WAVE"+strings.Repeat("0", 40))))
	lines := strings.Split(strings.TrimSuffix(w.Body.String(), "\n"), "\n")
	if len(lines) < 4 || lines[0] != "" || lines[len(lines)-1] != `{"text":"heard","final":true}` {
		t.Errorf("answer: %q", w.Body)
	}
}
