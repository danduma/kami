package accountplugins

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"kami/internal/publication"
	"kami/thirdparty/accounts"
)

func TestPublication(t *testing.T) {
	p := owner(t)
	defer accounts.Unplug("ledger")
	if _, err := p.Create("ledger", "Ledger"); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Publication(t.Context(), "ledger", "", nil); !errors.Is(err, ErrNone) {
		t.Fatalf("a plugin that is not installed: %v", err)
	}
	copied := install(t, p, "ledger")
	private := []publication.Private{{Secret: true, Value: "tk-9f8e7d6c5b"}, {Value: "Mia Berg"}, {Value: "It"}}
	out, err := p.Publication(t.Context(), "ledger", "", private)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, f := range out.Files {
		names = append(names, f.Name)
	}
	if slices.Sort(names); !slices.Equal(names, []string{"LICENSE", "connector.json", "examples.json", "main.mjs"}) {
		t.Errorf("files %v", names)
	}
	if out.Publisher != "" || out.Digest != copied.Digest || len(out.Findings) != 0 || out.Problem != "" {
		t.Errorf("the project as it begins: publisher %q, findings %v, problem %q", out.Publisher, out.Findings, out.Problem)
	}

	// What is in the project but not installed does not go out.
	edit(t, p, "ledger", "main.mjs", "\n", "\n// Mia Berg, mia@berg.se, http://192.168.1.4:8069/x, TK-9f8e7d6c5b, a@shop.example\n")
	if out, err = p.Publication(t.Context(), "ledger", "Mia & Co", private); err != nil || len(out.Findings) != 0 {
		t.Fatalf("%v %v", out.Findings, err)
	}
	install(t, p, "ledger")
	if out, err = p.Publication(t.Context(), "ledger", "Mia & Co", private); err != nil {
		t.Fatal(err)
	}
	want := []publication.Finding{{File: "main.mjs", Line: 2, Kind: "key", Text: "tk-9…"}, {File: "main.mjs", Line: 2, Kind: "mine", Text: "Mia Berg"}, {File: "main.mjs", Line: 2, Kind: "email", Text: "mia@berg.se"}, {File: "main.mjs", Line: 2, Kind: "server", Text: "192.168.1.4:8069"}}
	if !slices.Equal(out.Findings, want) {
		t.Errorf("findings %v", out.Findings)
	}
	for _, f := range out.Files {
		if f.Name == "connector.json" && (!strings.Contains(f.Text, `"publisher": "Mia & Co",`) || !strings.Contains(f.Text, `"category": "Business"`)) {
			t.Errorf("connector.json is %s", f.Text)
		}
		if f.Name == "LICENSE" && !strings.Contains(f.Text, "Mia & Co") {
			t.Error("the license names nobody")
		}
	}
	if _, err := p.Publication(t.Context(), "ledger", "a\nb", nil); err == nil {
		t.Error("published under two lines")
	}
}

func TestKeysAreFound(t *testing.T) {
	for text, found := range map[string]bool{
		`const k = "ghp_` + strings.Repeat("a1", 18) + `"`:      true,
		"-----BEGIN RSA PRIVATE KEY-----":                       true,
		`"password": "` + strings.Repeat("Zx9", 8) + `"`:        true,
		`"Authorization": "Bearer {token}"`:                     false,
		`{ "id": "token", "label": "API key", "secret": true }`: false,
		`const token = await signIn(values)`:                    false,
	} {
		if got := len(scan(publication.File{Text: text}, nil)) > 0; got != found {
			t.Errorf("%s: found %v", text, got)
		}
	}
}
