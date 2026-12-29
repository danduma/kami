package programs

import (
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestEveryDocumentedRouteExists(t *testing.T) {
	raw, err := os.ReadFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var document struct {
		Paths map[string]map[string]any `yaml:"paths"`
	}
	if err := yaml.Unmarshal(raw, &document); err != nil {
		t.Fatal(err)
	}
	s, err := Open(Options{Folder: t.TempDir(), Keeper: newKeeper()})
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for path, operations := range document.Paths {
		if !strings.HasPrefix(path, Path) {
			continue
		}
		for method := range operations {
			if method == "parameters" {
				continue
			}
			count++
			at := regexp.MustCompile(`{\w+}`).ReplaceAllString(strings.Replace(path, "{action}", "stop", 1), "missing")
			recorder := httptest.NewRecorder()
			s.Handler().ServeHTTP(recorder, httptest.NewRequest(strings.ToUpper(method), at, strings.NewReader("{}")))
			if recorder.Header().Get("Content-Type") != "application/json" {
				t.Errorf("%s %s is documented but not served: %d", method, path, recorder.Code)
			}
		}
	}
	if count != 3 {
		t.Errorf("the reference documents %d operations; the handler serves 3", count)
	}
}
