package accounts

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func answer(r *http.Request, status int, header http.Header, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: header, Body: io.NopCloser(strings.NewReader(body)), Request: r}
}

func described(t *testing.T, more string) Service {
	t.Helper()
	d, err := ReadDescription([]byte(`{"kami":1,"id":"example-bank","name":"Bank","publisher":"Test","about":"Test","hosts":["bank.example"],
		"fields":[{"id":"app","label":"App"},{"id":"key","label":"Key","secret":true},{"id":"token","label":"Token"},{"id":"site","label":"Site","filled":true}],` + more + `}`))
	if err != nil {
		t.Fatal(err)
	}
	return d.Service(nil)
}

// A token is signed for each request, also with a key whose lines were lost on the way.
func TestRequestsAreSignedWithTheOwnersKey(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	pkcs8, _ := x509.MarshalPKCS8PrivateKey(key)
	whole := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: pkcs8}))
	service := described(t, `"signed":{"key":"key","keyId":"app","issuer":"bank.example","audience":"api.bank.example"},"sign":{"Authorization":"Bearer {jwt}","X-Token":"{token}"},"oauth":{"visit":{"open":{"method":"POST","url":"https://bank.example/open"},"page":"url","finish":{"method":"POST","url":"https://bank.example/done"},"access":"id"}}`)
	for name, text := range map[string]string{"as it is": whole, "in one line": strings.Join(strings.Fields(whole), " "), "without spaces": strings.ReplaceAll(whole, "\n", ""), "older form": string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))} {
		c := &Client{Service: service, Values: map[string]string{"app": "app-1", "key": text}, Token: func(context.Context, string) (string, error) { return "session-1", nil },
			Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				if r.Header.Get("X-Token") != "session-1" {
					t.Errorf("%s: the token of the sign-in is %q", name, r.Header.Get("X-Token"))
				}
				parts := strings.Split(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), ".")
				if len(parts) != 3 {
					t.Fatalf("%s: %q is no token", name, r.Header.Get("Authorization"))
				}
				digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
				signature, _ := base64.RawURLEncoding.DecodeString(parts[2])
				if err := rsa.VerifyPKCS1v15(&key.PublicKey, crypto.SHA256, digest[:], signature); err != nil {
					t.Errorf("%s: %v", name, err)
				}
				var head struct{ Kid, Alg string }
				var claims struct {
					Iss, Aud string
					Iat, Exp int64
				}
				one, _ := base64.RawURLEncoding.DecodeString(parts[0])
				two, _ := base64.RawURLEncoding.DecodeString(parts[1])
				_, _ = json.Unmarshal(one, &head), json.Unmarshal(two, &claims)
				if head.Kid != "app-1" || head.Alg != "RS256" || claims.Iss != "bank.example" || claims.Aud != "api.bank.example" || claims.Exp-claims.Iat != 3600 || time.Since(time.Unix(claims.Iat, 0)).Abs() > time.Minute {
					t.Errorf("%s: %s %s", name, one, two)
				}
				return answer(r, 200, nil, `{}`), nil
			})}
		if _, err := c.Do(t.Context(), Request{Method: "GET", URL: "https://bank.example/accounts"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := service.Visit(t.Context(), nil, map[string]string{"key": "no key"}, "state", Grant{}); err == nil || !strings.Contains(err.Error(), ".pem") {
		t.Fatal(err)
	}
}

// Where a service wants the token in the body, the program's request gets it there and it never
// follows a redirect to another host.
func TestATokenInTheBody(t *testing.T) {
	service := described(t, `"tokenJSON":"access_token","sign":{"X-App":"{app}"},"session":{"access":"token"}`)
	bodies := []string{}
	c := &Client{Service: service, Values: map[string]string{"app": "app-1"}, Token: func(context.Context, string) (string, error) { return "secret-1", nil },
		Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			body, _ := io.ReadAll(r.Body)
			bodies = append(bodies, r.URL.Host+string(body)+r.Header.Get("X-App")+r.Header.Get("Authorization"))
			if r.URL.Path == "/away" {
				return answer(r, 307, http.Header{"Location": {"https://other.example/"}}, ""), nil
			}
			return answer(r, 200, nil, `{"again":"secret-1"}`), nil
		})}
	out, err := c.Do(t.Context(), Request{Method: "POST", URL: "https://bank.example/lines", Body: []byte(`{"count":5}`)})
	if err != nil || string(out.Body) != `{"again":""}` {
		t.Fatal(string(out.Body), err)
	}
	if _, err := c.Do(t.Context(), Request{Method: "POST", URL: "https://bank.example/away", Body: []byte(`{}`)}); err == nil {
		t.Fatal("the token went to another host")
	}
	if want := `bank.example{"access_token":"secret-1","count":5}app-1 bank.example{"access_token":"secret-1"}app-1`; strings.Join(bodies, " ") != want {
		t.Fatal(bodies)
	}
}

// The setup token of SimpleFIN is an address, and so is what it gives.
func TestAnAnswerThatIsALogin(t *testing.T) {
	service := described(t, `"session":{"start":{"method":"POST","url":"{base64:token}"},"answer":"login"}`)
	asked := ""
	give := `https://ana:pass%2Fword@bridge.example/simplefin`
	transport := roundTrip(func(r *http.Request) (*http.Response, error) {
		asked = r.Method + " " + r.URL.String()
		return answer(r, 200, nil, give+"\n"), nil
	})
	token := func(text string) map[string]string {
		return map[string]string{"token": base64.StdEncoding.EncodeToString([]byte(text))}
	}
	g, err := service.Begin(t.Context(), transport, token("https://bridge.example/claim/1"))
	if err != nil || asked != "POST https://bridge.example/claim/1" || g.Access != base64.StdEncoding.EncodeToString([]byte("ana:pass/word")) || g.Kept["site"] != "bridge.example" {
		t.Fatal(asked, g, err)
	}
	asked = ""
	for _, text := range []string{"http://bridge.example/claim/1", "https://ana:x@bridge.example/claim", "nothing"} {
		if _, err := service.Begin(t.Context(), transport, token(text)); err == nil || asked != "" {
			t.Fatal(text, asked, err)
		}
	}
	if _, err := service.Begin(t.Context(), transport, map[string]string{"token": "not base64!"}); err == nil || asked != "" {
		t.Fatal(asked, err)
	}
	give = "Forbidden"
	if _, err := service.Begin(t.Context(), transport, token("https://bridge.example/claim/1")); err == nil {
		t.Fatal("an answer that is no address was taken")
	}
}
