package accountplugins

import (
	"os"
	"path/filepath"
	"testing"
)

// The plugins that come with Kami and give records have recorded answers of their services.
func TestTheExamplesOfKamisPlugins(t *testing.T) {
	p := owner(t)
	folders, err := filepath.Glob("../../extensions/accounts/*/examples.json")
	if err != nil || len(folders) == 0 {
		t.Fatal("no examples", err)
	}
	for _, file := range folders {
		folder := filepath.Dir(file)
		t.Run(filepath.Base(folder), func(t *testing.T) {
			t.Parallel()
			// Its files are read where they are written, not as they were built in.
			temporary := filepath.Join(t.TempDir(), filepath.Base(folder))
			if err := os.CopyFS(temporary, os.DirFS(folder)); err != nil {
				t.Fatal(err)
			}
			report, err := p.check(t.Context(), temporary, filepath.Base(folder))
			if err != nil || report.Problem != "" || len(report.Missing) > 0 {
				t.Fatal(err, report.Problem, report.Missing)
			}
			for _, outcome := range report.Examples {
				if !outcome.OK {
					t.Errorf("%s: %s", outcome.Name, outcome.Problem)
				}
				if len(outcome.Notes) > 0 {
					t.Logf("%s: kept beside: %v", outcome.Name, outcome.Notes)
				}
			}
		})
	}
}
