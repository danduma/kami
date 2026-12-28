package keeper

import (
	"archive/tar"
	"bytes"
	"io"
	"maps"
	"testing"
	"time"
)

func packed(t *testing.T, entries ...*tar.Header) *bytes.Buffer {
	t.Helper()
	out := &bytes.Buffer{}
	writer := tar.NewWriter(out)
	for _, entry := range entries {
		if entry.Typeflag == tar.TypeReg {
			entry.Size = int64(len(entry.Name))
		}
		if err := writer.WriteHeader(entry); err != nil {
			t.Fatal(err)
		}
		if entry.Typeflag == tar.TypeReg {
			if _, err := writer.Write([]byte(entry.Name)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return out
}

func names(t *testing.T, archive io.Reader) map[string]string {
	t.Helper()
	out, reader := map[string]string{}, tar.NewReader(archive)
	for {
		entry, err := reader.Next()
		if err == io.EOF {
			return out
		}
		if err != nil {
			t.Fatal(err)
		}
		if entry.Uid != checkUser {
			t.Errorf("%s belongs to %d", entry.Name, entry.Uid)
		}
		data, _ := io.ReadAll(reader)
		out[entry.Name] = string(data)
	}
}

func TestArchivesAreMovedToTheirFolder(t *testing.T) {
	file := func(name string) *tar.Header { return &tar.Header{Typeflag: tar.TypeReg, Name: name, Mode: 0o644} }
	folder := func(name string) *tar.Header { return &tar.Header{Typeflag: tar.TypeDir, Name: name, Mode: 0o755} }
	out := &bytes.Buffer{}
	if err := moved(packed(t, folder("source/"), folder("source/cmd/"), file("source/cmd/main.go")), "", out); err != nil {
		t.Fatal(err)
	}
	if got := names(t, out); !maps.Equal(got, map[string]string{"cmd/": "", "cmd/main.go": "source/cmd/main.go"}) {
		t.Fatalf("%q", got)
	}
	out.Reset()
	if err := within(packed(t, &tar.Header{Typeflag: tar.TypeXGlobalHeader, Name: "pax_global_header", PAXRecords: map[string]string{"comment": "a commit"}}, file("go.mod")), "changed/", out); err != nil {
		t.Fatal(err)
	}
	if got := names(t, out); !maps.Equal(got, map[string]string{"changed/": "", "changed/go.mod": "go.mod"}) {
		t.Fatalf("%q", got)
	}
	if err := within(packed(t, file("../host")), "changed/", io.Discard); err == nil {
		t.Fatal("a file may leave the folder")
	}
}

func TestATrialIsNotTakenForTheRealOne(t *testing.T) {
	recipe := Recipe{Role: roleHost, Name: "kami-ann", Create: object{
		"Env": []any{"HOST_API_TOKEN=x"}, "Labels": object{"io.kami.component": "host", "io.kami.deployment-id": "ann"}, "ExposedPorts": object{"8080/tcp": object{}},
		"NetworkingConfig": object{"EndpointsConfig": object{"ingress": object{}}},
		"HostConfig": object{"NetworkMode": "ingress", "PortBindings": object{"8080/tcp": []any{object{"HostPort": "8090"}}}, "RestartPolicy": object{"Name": "unless-stopped"},
			"Binds": []any{"/var/run/docker.sock:/var/run/docker.sock", "/srv/kami/.env:/config/deployment.env:ro", "data:/root/harness"},
			"Mounts": []any{object{"Type": "volume", "Source": "data", "Target": "/root/harness"}, object{"Type": "bind", "Source": "/srv/a.yaml", "Target": "/runtime.yaml", "ReadOnly": true},
				object{"Type": "bind", "Source": "/srv/doors", "Target": "/doors"}}}}}
	trial := trialOf(recipe, "kami-trial", "/root/harness", "copy", "none")
	host := trial.Create["HostConfig"].(object)
	mounts := map[any]any{}
	for _, mount := range host["Mounts"].([]any) {
		mounts[mount.(object)["Target"]] = mount.(object)["Source"]
	}
	if !maps.Equal(mounts, map[any]any{"/root/harness": "copy", "/runtime.yaml": "/srv/a.yaml"}) || len(list(host["Binds"])) != 1 {
		t.Fatalf("mounts %v, binds %v", mounts, host["Binds"])
	}
	if labels := trial.Create["Labels"].(object); labels["io.kami.component"] == "host" || labels["io.kami.deployment-id"] != nil {
		t.Fatalf("labels %v", labels)
	}
	if len(host["PortBindings"].(object)) != 0 || host["NetworkMode"] != "none" || len(trial.Create["NetworkingConfig"].(object)) != 0 || trial.Create["Env"] == nil {
		t.Fatalf("settings %v", trial.Create)
	}
	if recipe.Create["Labels"].(object)["io.kami.component"] != "host" || len(list(recipe.Create["HostConfig"].(object)["Mounts"])) != 3 {
		t.Fatal("the settings of the real one were changed")
	}
}

func TestOldVersionsGo(t *testing.T) {
	a := &Account{Running: "v2", Kept: "v1", Earlier: "v0"}
	for index := range 9 {
		a.Versions = append(a.Versions, Version{ID: "v" + string(rune('0'+index)), Made: time.Unix(int64(index), 0)})
	}
	if old := a.old(3); len(old) != 3 || old[0].ID != "v3" || old[2].ID != "v5" {
		t.Fatalf("%v", old)
	}
	if old := a.old(20); len(old) != 0 {
		t.Fatalf("%v", old)
	}
}
