// Package company is what a business consists of, in a shared database that Kami, its Apps and
// its plugins use together: customers, papers, money, complaints, and the map of it all.
//
// Money is added up, numbered and closed by the commands here and never by a model. See
// docs/company-data.md.
package company

import (
	"cmp"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"

	"kami/harness/clock"
	"kami/internal/shared"
)

// Name of the shared database.
const Name = "company"

// version of the definitions. Raise it with any change below definitions/, and add what
// changes the records to update.
const version = 5

//go:embed definitions/*.json
var definitions embed.FS

// Definitions are Kami's own collections.
func Definitions() ([]shared.Definition, error) {
	entries, err := definitions.ReadDir("definitions")
	if err != nil {
		return nil, err
	}
	var all []shared.Definition
	for _, entry := range entries {
		raw, err := definitions.ReadFile("definitions/" + entry.Name())
		if err != nil {
			return nil, err
		}
		var definition shared.Definition
		if err := json.Unmarshal(raw, &definition); err != nil {
			return nil, errors.Join(errors.New(entry.Name()), err)
		}
		all = append(all, definition)
	}
	return all, nil
}

// Service is the company of an account. There is none until something is set up.
type Service struct {
	Shared *shared.Store
	// Print makes a PDF of a page. Without it papers have none.
	Print func(ctx context.Context, html string) ([]byte, error)
	// Send puts a mail with a paper before the owner, and says that it waits. Without it nothing
	// is sent.
	Send func(ctx context.Context, d *shared.Database, author shared.Author, l Letter) (string, error)
	// Read gives the records of a connected account that changed after a mark, the oldest change first.
	// Without it nothing comes from other programs.
	Read func(ctx context.Context, connection, collection string, after int64, most int) ([]Outside, error)
	// copying lets one program at a time write its records.
	copying sync.Mutex
	// Zone is the owner's time zone. A day in the books is a day there.
	Zone func() *time.Location
	at   func() time.Time // A fixed time, in tests.
}

// New adds the commands of a company to the shared databases.
func New(store *shared.Store) *Service {
	s := &Service{Shared: store}
	store.Register(Name, s.commands()...)
	return s
}

func (s *Service) commands() []shared.Command {
	return slices.Concat(partyCommands(), s.areaCommands(), s.paperCommands(), s.movementCommands(), s.periodCommands(), s.reportCommands(), s.ledgerCommands(), s.fileCommands(), s.letterCommands(), s.mapCommands(), s.needCommands())
}

func (s *Service) Exists() bool { return s.Shared.Has(Name) }

// Open gives the company with Kami's newest definitions. It makes nothing.
func (s *Service) Open(ctx context.Context) (*shared.Database, error) {
	if !s.Exists() {
		return nil, shared.ErrNotFound
	}
	return s.Make(ctx)
}

// Make opens the company, and makes it when it is first needed.
func (s *Service) Make(ctx context.Context) (*shared.Database, error) {
	d, err := s.Shared.Make(ctx, Name)
	if err != nil {
		return nil, err
	}
	all, err := Definitions()
	if err != nil {
		return nil, err
	}
	return d, d.Install(ctx, version, all, update)
}

// update changes the records of an earlier version. Nothing did so far.
func update(context.Context, *shared.Tx, int) error { return nil }

// Today is the day in the owner's time zone.
func (s *Service) Today() string { return s.today() }
func (s *Service) today() string { return s.now().Format(time.DateOnly) }
func (s *Service) now() time.Time {
	zone := time.UTC
	if s.Zone != nil {
		zone = cmp.Or(s.Zone(), time.UTC)
	}
	if s.at != nil {
		return s.at().In(zone)
	}
	return clock.Now().In(zone)
}

// Business is the record "main" of the collection business.
type Business struct {
	Name              string       `json:"name,omitempty"`
	LegalName         string       `json:"legalName,omitempty"`
	About             string       `json:"about,omitempty"`
	Country           string       `json:"country,omitempty"`
	Currency          string       `json:"currency,omitempty"`
	Language          string       `json:"language,omitempty"`
	Address           *Address     `json:"address,omitempty"`
	Person            string       `json:"person,omitempty"`
	Email             string       `json:"email,omitempty"`
	Phone             string       `json:"phone,omitempty"`
	Website           string       `json:"website,omitempty"`
	TaxID             string       `json:"taxId,omitempty"`
	LocalTaxID        string       `json:"localTaxId,omitempty"`
	CompanyNumber     string       `json:"companyNumber,omitempty"`
	Court             string       `json:"court,omitempty"`
	IBAN              string       `json:"iban,omitempty"`
	BIC               string       `json:"bic,omitempty"`
	Bank              string       `json:"bank,omitempty"`
	PaymentDays       int          `json:"paymentDays,omitempty"`
	TaxRate           *float64     `json:"taxRate,omitempty"`
	SmallBusiness     bool         `json:"smallBusiness,omitempty"`
	SmallBusinessNote string       `json:"smallBusinessNote,omitempty"`
	Logo              *shared.File `json:"logo,omitempty"`
	Colour            string       `json:"colour,omitempty"`
	Footer            string       `json:"footer,omitempty"`
	InvoiceNumbers    string       `json:"invoiceNumbers,omitempty"`
	QuoteNumbers      string       `json:"quoteNumbers,omitempty"`
	CreditNumbers     string       `json:"creditNumbers,omitempty"`
	OrderNumbers      string       `json:"orderNumbers,omitempty"`
	Accountant        string       `json:"accountant,omitempty"`
	MinimumCash       *Amount      `json:"minimumCash,omitempty"`
	YearStarts        int          `json:"yearStarts,omitempty"`
	Chart             string       `json:"chart,omitempty"`
}

type Address struct {
	Street   string `json:"street,omitempty"`
	More     string `json:"more,omitempty"`
	Postcode string `json:"postcode,omitempty"`
	City     string `json:"city,omitempty"`
	Region   string `json:"region,omitempty"`
	Country  string `json:"country,omitempty"`
}

func business(ctx context.Context, tx *shared.Tx) (Business, error) {
	var b Business
	r, err := tx.Get(ctx, "business", "main")
	if errors.Is(err, shared.ErrNotFound) {
		return b, nil
	}
	if err == nil {
		err = r.Read(&b)
	}
	return b, err
}

// Party is what the commands read of a person or firm.
type Party struct {
	ID          string   `json:"-"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"`
	Roles       []string `json:"roles"`
	Email       []string `json:"email"`
	Phone       []string `json:"phone"`
	LegalName   string   `json:"legalName"`
	Address     *Address `json:"address"`
	TaxID       string   `json:"taxId"`
	Language    string   `json:"language"`
	Currency    string   `json:"currency"`
	PaymentDays int      `json:"paymentDays"`
	IBAN        string   `json:"iban"`
	Archived    bool     `json:"archived"`
	JoinedInto  string   `json:"joinedInto"`
	From        *Origin  `json:"from"`
}

func party(ctx context.Context, tx *shared.Tx, id string) (Party, error) {
	p := Party{ID: id}
	r, err := tx.Get(ctx, "parties", id)
	if errors.Is(err, shared.ErrNotFound) {
		return p, shared.Refuse("there is no customer or contact with the id %q", id)
	}
	if err == nil {
		err = r.Read(&p)
	}
	return p, err
}

// command makes one from a function with its own kind of input.
func command[In any](name, about, input string, reads bool, run func(context.Context, *shared.Tx, In) (any, error)) shared.Command {
	return shared.Command{Name: name, About: about, Input: input, Reads: reads, Run: func(ctx context.Context, tx *shared.Tx, raw json.RawMessage) (any, error) {
		var in In
		if err := shared.Decode(raw, &in); err != nil {
			return nil, err
		}
		return run(ctx, tx, in)
	}}
}

func plain(text string) string { return strings.Join(strings.Fields(strings.ToLower(text)), " ") }
