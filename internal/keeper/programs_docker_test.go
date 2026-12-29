package keeper

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"kami/harness/clock"
	"kami/internal/keeper/protocol"
	"kami/internal/programs"
)

// The whole life of a program on a real Docker, with the smallest one that Kami offers: it is
// installed, filled, copied, stopped, brought to a version that does not work and back, given
// its older data again, and removed without a trace.
func TestDockerAProgramBesideKami(t *testing.T) {
	engine := realEngine(t)
	keeperImage := os.Getenv("KEEPER_TEST_IMAGE") // has this code's keeper
	if keeperImage == "" {
		t.Skip("set KEEPER_TEST_IMAGE to an image with this version of keeper")
	}
	ctx := t.Context()
	project := "kami-programs-test-" + uuid.NewString()[:8]
	folder := t.TempDir()
	store, err := OpenStore(folder)
	if err != nil {
		t.Fatal(err)
	}
	shelf, err := openShelf(folder)
	if err != nil {
		t.Fatal(err)
	}
	at := &installation{engine: engine, project: project, image: keeperImage, folder: folder}
	s := &Service{Keeper: &Keeper{store: store, place: at, now: clock.Now}, at: at, shelf: shelf}

	const account = "ana"
	p := protocol.Program{ID: "listmonk", Name: "listmonk", Version: "6.2.0", Memory: 384 << 20, Disk: 400 << 20,
		Door: protocol.Door{Part: "app", Port: 9000, Path: "/health"},
		Parts: []protocol.Part{
			{Name: "db", Image: "docker.io/library/postgres@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325", Memory: 256 << 20,
				Env: map[string]string{"POSTGRES_USER": "listmonk", "POSTGRES_PASSWORD": "a-test", "POSTGRES_DB": "listmonk"}, Volumes: map[string]string{"db": "/var/lib/postgresql/data"},
				Ready: []string{"pg_isready", "-h", "127.0.0.1", "-U", "listmonk"}},
			{Name: "app", Image: "docker.io/listmonk/listmonk@sha256:f535d59e14991337a9f2d570273685378ae86b0d7698c3e00da444e3bc205286", Memory: 128 << 20,
				Command: []string{"sh", "-c", "./listmonk --install --idempotent --yes --config '' && ./listmonk --upgrade --yes --config '' && ./listmonk --config ''"},
				Env: map[string]string{"LISTMONK_app__address": "0.0.0.0:9000", "LISTMONK_db__host": "db", "LISTMONK_db__port": "5432", "LISTMONK_db__user": "listmonk", "LISTMONK_db__password": "a-test", "LISTMONK_db__database": "listmonk", "LISTMONK_db__ssl_mode": "disable",
					"LISTMONK_ADMIN_USER": "kami", "LISTMONK_ADMIN_PASSWORD": "a long test password", "LISTMONK_ADMIN_API_USER": "kami-api"},
				Volumes: map[string]string{"uploads": "/listmonk/uploads"}, Files: map[string]string{"/etc/kami-note": "at {{port}}"}},
		}}
	host := project + "-host" // stands for the account's Host
	docker(t, "", "run", "--detach", "--name", host, "--label", "io.kami.test="+project, "redis:8-alpine", "sleep", "3600")
	t.Cleanup(func() {
		clean, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		if err := at.dropProgram(clean, account, p.ID); err != nil {
			t.Error(err)
		}
		_ = exec.Command("docker", "rm", "--force", "--volumes", host).Run()
	})

	mux := http.NewServeMux()
	s.programDoor(mux, account)
	door := httptest.NewServer(mux)
	defer door.Close()
	state := func(want string) protocol.Running {
		t.Helper()
		for deadline := time.Now().Add(8 * time.Minute); ; time.Sleep(time.Second) {
			all, err := s.Programs(ctx, account)
			if err != nil {
				t.Fatal(err)
			}
			if len(all.Programs) == 1 {
				if one := all.Programs[0]; one.State == want {
					return one
				} else if one.State == protocol.ProgramFailed || time.Now().After(deadline) {
					t.Fatalf("it is %+v", one)
				}
			}
		}
	}
	db := at.programPrefix(account, p.ID) + ".db"
	sql := func(query string) string {
		t.Helper()
		return docker(t, "", "exec", db, "psql", "-h", "127.0.0.1", "-U", "listmonk", "-tAc", query)
	}
	ask := func(method, path string, body io.Reader) []byte {
		t.Helper()
		request, _ := http.NewRequestWithContext(ctx, method, door.URL+path, body)
		answer, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer answer.Body.Close()
		data, err := io.ReadAll(answer.Body)
		if err != nil || answer.StatusCode >= 300 {
			t.Fatalf("%s %s: %d %s %v", method, path, answer.StatusCode, data, err)
		}
		return data
	}

	if err := s.Put(account, p, true); err != nil {
		t.Fatal(err)
	}
	if err := s.Put(account, p, true); err == nil {
		t.Error("it was installed twice at once")
	}
	one := state(protocol.ProgramRunning)
	if !one.Local || one.Port < firstPort || one.Address != "http://program-listmonk:9000" {
		t.Errorf("it is opened at %+v", one)
	}
	if err := s.joined(ctx, account, host); err != nil {
		t.Fatal(err)
	}
	docker(t, "", "exec", host, "wget", "-q", "-O", "/dev/null", one.Address+"/health")
	if out, err := exec.Command("docker", "exec", host, "getent", "hosts", "db").CombinedOutput(); err == nil {
		t.Errorf("the Host sees the database: %s", out)
	}
	if note := docker(t, "", "exec", at.programPrefix(account, p.ID)+".app", "cat", "/etc/kami-note"); !strings.HasPrefix(note, "at 80") && !strings.HasPrefix(note, "at 81") {
		t.Errorf("the file says %q", note)
	}
	if log := s.at.programLog(ctx, account, p)["app"]; !strings.Contains(log, "LISTMONK_ADMIN_API_TOKEN") {
		t.Errorf("the log has no token for the API:\n%s", log)
	}

	sql("INSERT INTO subscribers (uuid, email, name) VALUES (gen_random_uuid(), 'first@example.org', 'First')")
	count := func() string { return sql("SELECT count(*) FROM subscribers WHERE email LIKE '%@example.org'") }
	if count() != "1" {
		t.Fatal("the test cannot write")
	}
	copied := ask("GET", "/v1/programs/listmonk/copy", nil)
	state(protocol.ProgramRunning)
	t.Logf("a copy has %d KB", len(copied)>>10)

	// It has more data now, and an update that does not work must not cost any of it.
	sql("INSERT INTO subscribers (uuid, email, name) VALUES (gen_random_uuid(), 'second@example.org', 'Second')")
	broken := listCopy(p)
	broken.Version = "broken"
	broken.Parts[1].Command = []string{"sh", "-c", "exit 3"}
	broken.Parts[0].Command = []string{"sh", "-c", "rm -rf /var/lib/postgresql/data/base; sleep 3600"}
	broken.Parts[0].Ready = nil
	if err := s.Put(account, broken, true); err != nil {
		t.Fatal(err)
	}
	back := state(protocol.ProgramRunning)
	for back.State != protocol.ProgramRunning || back.Problem == "" {
		back = state(protocol.ProgramRunning)
	}
	if back.Version != "6.2.0" || !strings.Contains(back.Problem, "again and again") || back.Port != one.Port || count() != "2" {
		t.Errorf("after an update that failed: %+v, %s people", back, count())
	}

	ask("POST", "/v1/programs/listmonk/stop", nil)
	state(protocol.ProgramStopped)
	ask("POST", "/v1/programs/listmonk/start", nil)
	if again := state(protocol.ProgramRunning); again.Port != one.Port || count() != "2" {
		t.Errorf("after a stop: %+v", again)
	}

	ask("POST", "/v1/programs/listmonk/load", bytes.NewReader(copied))
	if state(protocol.ProgramRunning); count() != "1" {
		t.Errorf("the older copy brought %s people", count())
	}

	// A crash in the middle of an update: the next start of the service returns to the copy.
	sql("INSERT INTO subscribers (uuid, email, name) VALUES (gen_random_uuid(), 'third@example.org', 'Third')")
	if err := at.saveProgram(ctx, account, p, s.programCopy(account, p.ID)); err != nil {
		t.Fatal(err)
	}
	if err := s.state(account, p.ID, protocol.ProgramUpdating); err != nil {
		t.Fatal(err)
	}
	if err := at.clearProgram(ctx, account, p.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.mend(ctx); err != nil {
		t.Fatal(err)
	}
	if state(protocol.ProgramRunning); count() != "2" {
		t.Errorf("after a crash there are %s people", count())
	}

	ask("POST", "/v1/programs/listmonk/remove", nil)
	label := programLabel + "=" + project + "/" + account + "/listmonk"
	for _, what := range []string{docker(t, "", "ps", "--all", "--quiet", "--filter", "label="+label), docker(t, "", "volume", "ls", "--quiet", "--filter", "label="+label), docker(t, "", "network", "ls", "--quiet", "--filter", "label="+label)} {
		if what != "" {
			t.Errorf("something stayed: %s", what)
		}
	}
	if left, _ := filepath.Glob(filepath.Join(folder, "programs", account, "*")); len(left) > 0 {
		t.Errorf("files stayed: %v", left)
	}
}

func listCopy(p protocol.Program) protocol.Program {
	p.Parts = append([]protocol.Part(nil), p.Parts...)
	return p
}

// Each program that Kami offers starts from its recipe. KEEPER_TEST_PROGRAMS names those to try,
// because the larger ones need more memory and disk than every computer has. With
// KEEPER_TEST_HOLD they stay until that file is gone, to try their plugins against them.
func TestDockerProgramsOfTheList(t *testing.T) {
	engine, keeperImage := realEngine(t), os.Getenv("KEEPER_TEST_IMAGE")
	names := strings.Fields(strings.ReplaceAll(os.Getenv("KEEPER_TEST_PROGRAMS"), ",", " "))
	if keeperImage == "" || len(names) == 0 {
		t.Skip("set KEEPER_TEST_IMAGE and KEEPER_TEST_PROGRAMS")
	}
	at := &installation{engine: engine, project: "kami-programs-test-" + uuid.NewString()[:8], image: keeperImage, folder: t.TempDir()}
	for _, name := range names {
		index := slices.IndexFunc(programs.Catalog, func(e programs.Entry) bool { return e.ID == name })
		if index < 0 {
			t.Fatalf("there is no %s", name)
		}
		entry := programs.Catalog[index]
		values := entry.NewSecrets(map[string]string{"address": "http://localhost:" + protocol.PortHere, "email": "ana@example.org"})
		p, err := entry.Recipe(values)
		if err != nil {
			t.Fatal(err)
		}
		if err := proper(p); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			clean, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			if err := errors.Join(at.dropProgram(clean, "ana", p.ID), at.tidyProgram(clean, p, protocol.Program{})); err != nil {
				t.Error(err)
			}
		})
		if err := at.fetchProgram(t.Context(), p); err != nil {
			t.Fatal(err)
		}
		began := time.Now()
		port, err := at.startProgram(t.Context(), "ana", p, 0)
		if err != nil {
			t.Fatalf("%s: %v\n%v", name, err, at.programLog(t.Context(), "ana", p))
		}
		t.Logf("%s answers at port %d after %s", name, port, time.Since(began).Round(time.Second))
		if hold := os.Getenv("KEEPER_TEST_HOLD"); hold != "" {
			said, _ := json.Marshal(map[string]any{"port": port, "values": values, "prefix": at.programPrefix("ana", p.ID)})
			if err := os.WriteFile(hold, said, 0o600); err != nil {
				t.Fatal(err)
			}
			for {
				if _, err := os.Stat(hold); err != nil {
					break
				}
				time.Sleep(time.Second)
			}
		}
	}
}
