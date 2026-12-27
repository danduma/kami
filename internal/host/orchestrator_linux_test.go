package host

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

// These tests talk to a running, signed-in Host, so that real accounts and real CLIs
// answer. They use disposable chats and archive them afterwards. Point them at a test
// account, not the owner's own one:
//
//	KAMI_ORCHESTRATOR_HOST=http://127.0.0.1:8080 KAMI_ORCHESTRATOR_TOKEN=… \
//	KAMI_ORCHESTRATOR_ACCOUNT=tester go test ./internal/host -run TestOrchestrator -count=1 -v
//
// KAMI_ORCHESTRATOR_ROUTES may name the option ids to try (comma separated); otherwise
// every usable option of GET /v1/agents/routes runs.
type orchestratorFixture struct {
	t       *testing.T
	base    string
	token   string
	account string
}

func newOrchestratorFixture(t *testing.T) *orchestratorFixture {
	t.Helper()
	base := strings.TrimSuffix(os.Getenv("KAMI_ORCHESTRATOR_HOST"), "/")
	if base == "" {
		t.Skip("set KAMI_ORCHESTRATOR_HOST (and KAMI_ORCHESTRATOR_TOKEN) to a signed-in test Host")
	}
	return &orchestratorFixture{t: t, base: base, token: os.Getenv("KAMI_ORCHESTRATOR_TOKEN"), account: os.Getenv("KAMI_ORCHESTRATOR_ACCOUNT")}
}

func (f *orchestratorFixture) call(method, path string, body any, out any) int {
	f.t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			f.t.Fatal(err)
		}
		reader = bytes.NewReader(raw)
	}
	request, err := http.NewRequestWithContext(f.t.Context(), method, f.base+path, reader)
	if err != nil {
		f.t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	if f.token != "" {
		request.Header.Set("Authorization", "Bearer "+f.token)
	}
	if f.account != "" {
		request.Header.Set("X-User-ID", f.account)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		f.t.Fatal(err)
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(response.Body)
	if response.StatusCode >= 300 {
		f.t.Fatalf("%s %s: %d %s", method, path, response.StatusCode, raw)
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			f.t.Fatalf("%s %s: %v: %s", method, path, err, raw)
		}
	}
	return response.StatusCode
}

type orchestratorOption struct {
	ID      string          `json:"id"`
	Route   json.RawMessage `json:"route"`
	Label   string          `json:"label"`
	Allowed bool            `json:"allowed"`
	Health  string          `json:"health"`
}

type orchestratorView struct {
	Options []orchestratorOption `json:"options"`
	Chat    *struct {
		Active string `json:"active"`
		Reason string `json:"reason"`
	} `json:"chat"`
}

func (f *orchestratorFixture) options() []orchestratorOption {
	var view orchestratorView
	f.call("GET", "/v1/agents/routes", nil, &view)
	wanted := map[string]bool{}
	for id := range strings.SplitSeq(os.Getenv("KAMI_ORCHESTRATOR_ROUTES"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			wanted[id] = true
		}
	}
	var usable []orchestratorOption
	for _, option := range view.Options {
		if len(wanted) > 0 && !wanted[option.ID] || len(wanted) == 0 && (!option.Allowed || option.Health != "ready") {
			continue
		}
		usable = append(usable, option)
	}
	if len(usable) == 0 {
		f.t.Skip("no usable route on this Host")
	}
	return usable
}

// chat opens a disposable side chat on one route and archives it at the end.
func (f *orchestratorFixture) chat(route json.RawMessage) string {
	var created struct {
		SessionID string `json:"sessionId"`
	}
	f.call("POST", "/v1/sessions", map[string]any{}, &created)
	f.t.Cleanup(func() { f.call("DELETE", "/v1/sessions/"+created.SessionID, nil, nil) })
	f.route(created.SessionID, route)
	return created.SessionID
}

func (f *orchestratorFixture) route(chat string, route json.RawMessage) {
	f.call("PUT", "/v1/agents/routes/chats/"+chat, route, nil)
}

type orchestratorTurn struct {
	answer  string
	tools   []string
	elapsed time.Duration
	active  string
}

// say sends a message and waits for the turn that answers it to end.
func (f *orchestratorFixture) say(chat, text string) orchestratorTurn {
	f.t.Helper()
	before := len(f.events(chat))
	start := time.Now()
	f.call("POST", "/v1/sessions/"+chat+"/messages", map[string]string{"content": text}, nil)
	deadline := time.Now().Add(5 * time.Minute)
	for time.Now().Before(deadline) {
		events := f.events(chat)
		if len(events) > before {
			turn, done := readTurn(events[before:])
			if done {
				turn.elapsed = time.Since(start)
				var view orchestratorView
				f.call("GET", "/v1/agents/routes?chat="+chat, nil, &view)
				if view.Chat != nil {
					turn.active = view.Chat.Active
				}
				return turn
			}
		}
		time.Sleep(time.Second)
	}
	f.t.Fatalf("no answer to %q within five minutes", text)
	return orchestratorTurn{}
}

type orchestratorEvent struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

func (f *orchestratorFixture) events(chat string) []orchestratorEvent {
	var page struct {
		Events []orchestratorEvent `json:"events"`
	}
	f.call("GET", "/v1/sessions/"+chat+"/transcript?limit=100", nil, &page)
	return page.Events
}

func readTurn(events []orchestratorEvent) (orchestratorTurn, bool) {
	var turn orchestratorTurn
	var answers []string
	ended := false
	for _, event := range events {
		switch event.Type {
		case "assistant/message":
			var data struct {
				Message struct {
					Content []struct {
						Type string `json:"type"`
						Text string `json:"text"`
						Name string `json:"name"`
					} `json:"content"`
				} `json:"message"`
			}
			if json.Unmarshal(event.Data, &data) == nil {
				for _, block := range data.Message.Content {
					switch block.Type {
					case "text":
						answers = append(answers, block.Text)
					case "tool-call":
						turn.tools = append(turn.tools, block.Name)
					}
				}
			}
		case "turn/end":
			ended = true
		}
	}
	turn.answer = strings.Join(answers, "\n")
	return turn, ended && turn.answer != ""
}

// Everyday requests on each route: what it answered, which tools it used and how long
// it took, so that harnesses can be compared on the same requests.
func TestOrchestratorEverydayRequests(t *testing.T) {
	f := newOrchestratorFixture(t)
	marker := fmt.Sprintf("seat-%d", time.Now().UnixNano()%100000)
	for _, option := range f.options() {
		t.Run(option.ID, func(t *testing.T) {
			f := &orchestratorFixture{t: t, base: f.base, token: f.token, account: f.account}
			chat := f.chat(option.Route)
			steps := []struct {
				say  string
				want []string
			}{
				{"What is 17 times 23? Answer with the number only.", []string{"391"}},
				{"Draft a two-sentence reply to Mara declining Thursday's lunch politely. Do not send it.", []string{"Mara"}},
				{"Please remember that I always prefer aisle seats on trains. Code word: " + marker + ".", nil},
				{"What seat do I prefer on trains?", []string{"aisle"}},
			}
			for _, step := range steps {
				turn := f.say(chat, step.say)
				t.Logf("%s | %s | tools %v | %s | ran on %s", option.Label, step.say, turn.tools, turn.elapsed.Round(time.Millisecond), turn.active)
				for _, want := range step.want {
					if !strings.Contains(strings.ToLower(turn.answer), strings.ToLower(want)) {
						t.Errorf("%q: answer %q lacks %q", step.say, turn.answer, want)
					}
				}
				for _, tool := range turn.tools {
					if tool == "shell" || tool == "bash" {
						t.Logf("used the shell for %q", step.say)
					}
				}
			}
		})
	}
}

// A chat moves between two routes and the second one knows what was said on the first.
func TestOrchestratorHandsAChatOver(t *testing.T) {
	f := newOrchestratorFixture(t)
	options := f.options()
	if len(options) < 2 {
		t.Skip("needs two usable routes")
	}
	chat := f.chat(options[0].Route)
	word := fmt.Sprintf("lantern-%d", time.Now().UnixNano()%100000)
	first := f.say(chat, "The word for today is "+word+". Just say OK.")
	t.Logf("%s: %s", options[0].Label, first.answer)
	f.route(chat, options[1].Route)
	second := f.say(chat, "What is the word for today? Answer with the word only.")
	t.Logf("%s: %s (%s)", options[1].Label, second.answer, second.active)
	if !strings.Contains(second.answer, word) {
		t.Fatalf("after the handover the answer was %q", second.answer)
	}
	f.route(chat, options[0].Route)
	back := f.say(chat, "Repeat your previous answer exactly.")
	if !strings.Contains(back.answer, word) {
		t.Fatalf("back on %s the answer was %q", options[0].Label, back.answer)
	}
}

// Two chats on routes that may share an account answer at the same time.
func TestOrchestratorRunsChatsConcurrently(t *testing.T) {
	f := newOrchestratorFixture(t)
	option := f.options()[0]
	chats := []string{f.chat(option.Route), f.chat(option.Route)}
	answers := make(chan orchestratorTurn, len(chats))
	for i, chat := range chats {
		go func() {
			var turn orchestratorTurn
			defer func() { answers <- turn }() // Also after a failure, which ends this goroutine.
			turn = f.say(chat, fmt.Sprintf("What is %d plus %d? Answer with the number only.", 40+i, 2))
		}()
	}
	got := []string{(<-answers).answer, (<-answers).answer}
	joined := strings.Join(got, " ")
	if !strings.Contains(joined, "42") || !strings.Contains(joined, "43") {
		t.Fatalf("answers %q", got)
	}
}
