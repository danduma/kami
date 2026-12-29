package accounts

import (
	"cmp"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

// Visit is a sign-in for which the service first makes a page of its own, as those that open
// bank accounts do. Kami asks for the page, the owner signs in there, and Kami then fetches
// the access. Its requests can name the owner's values as {id}, {state}, {redirect} and
// {until}, members of the answer that made the page as {open.member}, and later {code} or
// {result}.
type Visit struct {
	Choose *Choose        `json:"choose"`
	Open   SessionRequest `json:"open"`
	// Page is the member with the address of the page.
	Page string `json:"page"`
	// Again makes a page that repairs the access there is, {access}. Afterwards it still counts.
	Again *SessionRequest `json:"again"`
	// Poll asks until the owner is done, for a service that sends nobody back with a code.
	Poll   *Poll           `json:"poll"`
	Finish *SessionRequest `json:"finish"`
	// Access and Until are members of the last answer: the token, and when it ends.
	Access string `json:"access"`
	Until  string `json:"until"`
	// Days is how long an access is asked for.
	Days int `json:"days"`
	// Keep are members of the last answer that become values of the owner.
	Keep map[string]string `json:"keep"`
	// End takes the access back at the service when the owner removes the connection.
	End *SessionRequest `json:"end"`
}

// Choose turns what the owner wrote in a field, such as the name of their bank, into the
// name that the service uses.
type Choose struct {
	Request SessionRequest `json:"request"`
	// List is the member with the choices, and Name what each is called.
	List  string `json:"list"`
	Name  string `json:"name"`
	Field string `json:"field"`
	// Longest is the member of a choice with the most seconds that an access may last.
	Longest string `json:"longest"`
}

type Poll struct {
	Request SessionRequest `json:"request"`
	// Result is the member that appears when the owner is done, and Ended one that says the page was left.
	Result string `json:"result"`
	Ended  string `json:"ended"`
}

// Visiting is a page that the owner should open now.
type Visiting struct {
	Page string
	// Returns says that the page ends on an address with a code.
	Returns bool

	service   Service
	transport http.RoundTripper
	values    map[string]string
	more      map[string]string
	opened    any
	old       Grant
	until     time.Time
	result    string
}

func (v *Visiting) ask(ctx context.Context, form SessionRequest) (any, error) {
	body, err := v.service.ask(ctx, v.transport, form, func(name string) (string, bool) {
		if text, ok := v.more[name]; ok {
			return text, true
		}
		if part, ok := strings.CutPrefix(name, "open."); ok {
			text, ok := member(v.opened, part).(string)
			return text, ok
		}
		text, ok := v.values[name]
		return text, ok
	})
	if err != nil {
		return nil, err
	}
	var answer any
	if json.Unmarshal(body, &answer) != nil {
		return nil, errors.New(v.service.Name + " sent an answer that cannot be read")
	}
	return answer, nil
}

// Visit asks the service for the page. old is the access there was, if any.
func (s Service) Visit(ctx context.Context, transport http.RoundTripper, values map[string]string, state string, old Grant) (*Visiting, error) {
	form := s.OAuth.Visit
	v := &Visiting{service: s, transport: transport, values: values, old: old, Returns: form.Poll == nil,
		more: map[string]string{"state": state, "redirect": s.RedirectURI(), "access": old.Access}}
	if country := values["country"]; len(country) == 2 {
		values["country"] = strings.ToUpper(country)
	}
	lasts := time.Duration(form.Days) * 24 * time.Hour
	if form.Choose != nil {
		found, err := v.choose(ctx, *form.Choose)
		if err != nil {
			return nil, err
		}
		if longest, ok := member(found, form.Choose.Longest).(float64); ok && longest > 0 {
			// A little less, because their clock may be behind.
			lasts = min(lasts, time.Duration(longest)*time.Second-time.Hour)
		}
	}
	if lasts > 0 {
		v.until = time.Now().UTC().Add(lasts).Truncate(time.Second)
		v.more["until"] = v.until.Format(time.RFC3339)
	}
	open := form.Open
	if form.Again != nil && old.Access != "" {
		open = *form.Again
	} else {
		v.old = Grant{}
	}
	var err error
	if v.opened, err = v.ask(ctx, open); err != nil {
		return nil, err
	}
	if v.Page, _ = member(v.opened, form.Page).(string); !strings.HasPrefix(v.Page, "https://") {
		return nil, errors.New(s.Name + " gave no page to sign in on")
	}
	return v, nil
}

func (v *Visiting) choose(ctx context.Context, form Choose) (any, error) {
	answer, err := v.ask(ctx, form.Request)
	if err != nil {
		return nil, err
	}
	list, _ := member(answer, form.List).([]any)
	name := func(one any) string { text, _ := member(one, form.Name).(string); return text }
	bare := func(text string) string { return strings.ToLower(strings.Join(strings.Fields(text), " ")) }
	wanted := bare(v.values[form.Field])
	fits := []any{}
	for _, one := range list {
		if bare(name(one)) == wanted {
			fits = []any{one}
			break
		}
		if wanted != "" && strings.Contains(bare(name(one)), wanted) {
			fits = append(fits, one)
		}
	}
	if len(fits) == 1 {
		v.values[form.Field] = name(fits[0])
		return fits[0], nil
	}
	text := fmt.Sprintf("%s has nothing called %q", v.service.Name, v.values[form.Field])
	if len(fits) > 1 {
		text = fmt.Sprintf("%s has %d that fit %q", v.service.Name, len(fits), v.values[form.Field])
	} else if fits = list; len(fits) == 0 {
		return nil, errors.New(text)
	}
	names := []string{}
	for _, one := range fits {
		names = append(names, name(one))
	}
	slices.Sort(names)
	const most = 40
	if len(names) > most {
		names = append(names[:most], fmt.Sprintf("and %d more", len(names)-most))
	}
	return nil, errors.New(text + ". Enter one of these: " + strings.Join(names, ", "))
}

// Wait returns when the owner is done on the page. pause waits between two questions.
func (v *Visiting) Wait(ctx context.Context, pause func(context.Context) error) error {
	poll := v.service.OAuth.Visit.Poll
	for failed := 0; ; {
		if err := pause(ctx); err != nil {
			return err
		}
		answer, err := v.ask(ctx, poll.Request)
		if err != nil {
			// The network may be away for a moment while the owner is at their bank.
			if failed++; failed > 5 || ctx.Err() != nil {
				return cmp.Or(ctx.Err(), err)
			}
			continue
		}
		failed = 0
		if v.result, _ = member(answer, poll.Result).(string); v.result != "" {
			return nil
		}
		if ended, _ := member(answer, poll.Ended).(string); ended != "" {
			if v.old.Access != "" { // The repaired access gives no new one.
				return nil
			}
			return errors.New("the page was closed before the sign-in was complete. Start again")
		}
	}
}

// Finish fetches the access. The values it returns belong to the connection.
func (v *Visiting) Finish(ctx context.Context, code string) (Grant, map[string]string, error) {
	form, kept := v.service.OAuth.Visit, map[string]string{}
	if form.Choose != nil {
		kept[form.Choose.Field] = v.values[form.Choose.Field]
	}
	if v.old.Access != "" && v.result == "" && code == "" {
		return v.old, kept, nil
	}
	v.more["code"], v.more["result"] = code, v.result
	answer, err := v.ask(ctx, *form.Finish)
	if err != nil {
		return Grant{}, nil, err
	}
	g := Grant{Expires: v.until}
	if g.Access, _ = member(answer, form.Access).(string); g.Access == "" {
		return g, nil, errors.New(v.service.Name + " gave no access")
	}
	if text, _ := member(answer, form.Until).(string); text != "" {
		if until, err := time.Parse(time.RFC3339, text); err == nil {
			g.Expires = until.UTC()
		}
	}
	for part, field := range form.Keep {
		if text, _ := member(answer, part).(string); text != "" && len(text) <= 200 {
			kept[field] = text
		}
	}
	return g, kept, nil
}

// EndVisit takes an access back at the service.
func (s Service) EndVisit(ctx context.Context, transport http.RoundTripper, values map[string]string, g Grant) error {
	if s.OAuth == nil || s.OAuth.Visit == nil || s.OAuth.Visit.End == nil || g.Access == "" {
		return nil
	}
	v := &Visiting{service: s, transport: transport, values: values, more: map[string]string{"access": g.Access}}
	_, err := v.ask(ctx, *s.OAuth.Visit.End)
	return err
}

// Signed describes a token that Kami signs itself with the owner's private key, for a
// service that wants one with every request: a JWT with RS256.
type Signed struct {
	Key      string `json:"key"`   // The field with the private key.
	KeyID    string `json:"keyId"` // The field with its name at the service.
	Issuer   string `json:"issuer"`
	Audience string `json:"audience"`
}

// SigningField is the field with the private key, for a service that wants signed tokens.
func (s Service) SigningField() string {
	if s.signed == nil {
		return ""
	}
	return s.signed.Key
}

// privateKey reads a key also when its line breaks were lost while it was pasted.
func privateKey(text string) (*rsa.PrivateKey, error) {
	bad := errors.New("the private key cannot be read. Paste the whole content of the .pem file")
	_, rest, ok := strings.Cut(text, "PRIVATE KEY-----")
	body, _, end := strings.Cut(rest, "-----END")
	if !ok || !end {
		return nil, bad
	}
	der, err := base64.StdEncoding.DecodeString(strings.Join(strings.Fields(strings.ReplaceAll(body, `\n`, " ")), ""))
	if err != nil {
		return nil, bad
	}
	if key, err := x509.ParsePKCS1PrivateKey(der); err == nil {
		return key, nil
	}
	key, err := x509.ParsePKCS8PrivateKey(der)
	if key, ok := key.(*rsa.PrivateKey); ok && err == nil {
		return key, nil
	}
	return nil, bad
}

func (f *Signed) token(values map[string]string, now time.Time) (string, error) {
	key, err := privateKey(values[f.Key])
	if err != nil {
		return "", err
	}
	part := func(value any) string {
		data, _ := json.Marshal(value)
		return base64.RawURLEncoding.EncodeToString(data)
	}
	text := part(map[string]string{"typ": "JWT", "alg": "RS256", "kid": strings.TrimSpace(values[f.KeyID])}) + "." +
		part(map[string]any{"iss": f.Issuer, "aud": f.Audience, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix()})
	digest := sha256.Sum256([]byte(text))
	signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
	return text + "." + base64.RawURLEncoding.EncodeToString(signature), err
}
