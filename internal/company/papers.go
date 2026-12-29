package company

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/company/invoice"
	"kami/internal/shared"
)

// Line of a paper. What it leaves out comes from its item, and then from the business.
type Line struct {
	Item     string   `json:"item,omitempty"`
	Text     string   `json:"text"`
	Quantity *float64 `json:"quantity,omitempty"`
	Unit     string   `json:"unit,omitempty"`
	Price    *Amount  `json:"price,omitempty"`
	Per      float64  `json:"per,omitempty"`
	Discount float64  `json:"discount,omitempty"`
	Tax      *float64 `json:"tax,omitempty"`
	TaxKind  string   `json:"taxKind,omitempty"`
	Net      *Amount  `json:"net,omitempty"`
}

// PaperTax is the sum of one rate.
type PaperTax struct {
	Rate   float64 `json:"rate"`
	Kind   string  `json:"kind"`
	Base   Amount  `json:"base"`
	Amount Amount  `json:"amount"`
}

// Payment is a part of a bank line, or something paid that no bank line shows.
type Payment struct {
	On       string `json:"on"`
	Amount   Amount `json:"amount"`
	Movement string `json:"movement,omitempty"`
}

type Reminder struct {
	On    string `json:"on"`
	Level int    `json:"level"`
	To    string `json:"to,omitempty"`
}

// Side is the seller or the buyer as they were on the day of the paper.
type Side struct {
	Name          string       `json:"name,omitempty"`
	Person        string       `json:"person,omitempty"`
	Address       *Address     `json:"address,omitempty"`
	TaxID         string       `json:"taxId,omitempty"`
	LocalTaxID    string       `json:"localTaxId,omitempty"`
	CompanyNumber string       `json:"companyNumber,omitempty"`
	Court         string       `json:"court,omitempty"`
	Email         string       `json:"email,omitempty"`
	Phone         string       `json:"phone,omitempty"`
	Website       string       `json:"website,omitempty"`
	IBAN          string       `json:"iban,omitempty"`
	BIC           string       `json:"bic,omitempty"`
	Bank          string       `json:"bank,omitempty"`
	Colour        string       `json:"colour,omitempty"`
	Logo          *shared.File `json:"logo,omitempty"`
	Note          string       `json:"note,omitempty"` // Why there is no tax.
	Reference     string       `json:"reference,omitempty"`
}

// Paper is a quote, an order, an invoice, a credit note, a bill, a receipt or a contract.
type Paper struct {
	ID          string        `json:"-"`
	Kind        string        `json:"kind"`
	Number      string        `json:"number,omitempty"`
	Party       string        `json:"party,omitempty"`
	PartyName   string        `json:"partyName,omitempty"`
	Title       string        `json:"title,omitempty"`
	State       string        `json:"state,omitempty"`
	Issued      string        `json:"issued,omitempty"`
	Due         string        `json:"due,omitempty"`
	Delivered   string        `json:"delivered,omitempty"`
	DeliveredTo string        `json:"deliveredTo,omitempty"`
	Currency    string        `json:"currency,omitempty"`
	Language    string        `json:"language,omitempty"`
	Intro       string        `json:"intro,omitempty"`
	Footer      string        `json:"footer,omitempty"`
	Reference   string        `json:"reference,omitempty"`
	Lines       []Line        `json:"lines,omitempty"`
	Discount    float64       `json:"discount,omitempty"`
	Net         *Amount       `json:"net,omitempty"`
	Tax         *Amount       `json:"tax,omitempty"`
	Gross       *Amount       `json:"gross,omitempty"`
	Taxes       []PaperTax    `json:"taxes,omitempty"`
	Paid        *Amount       `json:"paid,omitempty"`
	Credited    *Amount       `json:"credited,omitempty"`
	Open        *Amount       `json:"open,omitempty"`
	PaidOn      string        `json:"paidOn,omitempty"`
	Payments    []Payment     `json:"payments,omitempty"`
	Seller      *Side         `json:"seller,omitempty"`
	Buyer       *Side         `json:"buyer,omitempty"`
	File        *shared.File  `json:"file,omitempty"`
	EInvoice    *shared.File  `json:"einvoice,omitempty"`
	Files       []shared.File `json:"files,omitempty"`
	Of          string        `json:"of,omitempty"`
	Commitment  string        `json:"commitment,omitempty"`
	Reminders   []Reminder    `json:"reminders,omitempty"`
	SentAt      string        `json:"sentAt,omitempty"`
	SentTo      string        `json:"sentTo,omitempty"`
	Category    string        `json:"category,omitempty"`
	Tags        []string      `json:"tags,omitempty"`
	Unsure      bool          `json:"unsure,omitempty"`
	Archived    bool          `json:"archived,omitempty"`
	Note        string        `json:"note,omitempty"`
	Rate        float64       `json:"rate,omitempty"`
	RateOn      string        `json:"rateOn,omitempty"`
	From        *Origin       `json:"from,omitempty"`
}

// Origin says where an outside record is right.
type Origin struct {
	Connection string `json:"connection"`
	ID         string `json:"id"`
	Link       string `json:"link,omitempty"`
	Read       string `json:"read,omitempty"`
	// Fields are those that the program is right about.
	Fields []string `json:"fields,omitempty"`
	// Left is the day since when the record is Kami's own.
	Left string `json:"left,omitempty"`
}

// outside says whether a record is right in another program, and only shown here.
func (o *Origin) outside() bool { return o != nil && o.Left == "" }

// ours are the papers that this business writes. The others come in.
func ours(kind string) bool {
	return slices.Contains([]string{"quote", "order", "invoice", "credit"}, kind)
}

func paper(ctx context.Context, tx *shared.Tx, id string) (Paper, error) {
	p := Paper{ID: id}
	r, err := tx.Get(ctx, "papers", id)
	if errors.Is(err, shared.ErrNotFound) {
		return p, shared.Refuse("there is no paper with the id %q", id)
	}
	if err == nil {
		err = r.Read(&p)
	}
	return p, err
}

// own refuses papers whose home is an outside system.
func (p Paper) own() error {
	if p.From.outside() {
		return shared.Refuse("%s lives in an outside system. Change it there, with the actions of its connected account", cmp.Or(p.Number, "this paper"))
	}
	return nil
}

func (p Paper) cents(a *Amount) int64 {
	if a == nil {
		return 0
	}
	return a.Amount
}

func (p Paper) money(cents int64) *Amount { return &Amount{Amount: cents, Currency: p.Currency} }

// text is an amount for a sentence of Kami.
func (p Paper) text(cents int64) string { return p.money(cents).String() }

func (s *Service) paperCommands() []shared.Command {
	save := command("paper.save", "Writes a draft of a quote, an order, an invoice or a credit note, or changes one, and adds it up. A line with an item takes its text, unit, price and tax. Prices are without tax.",
		`{"id":"to change one","kind":"invoice","party":"id","lines":[{"text":"Poster A2","quantity":120,"unit":"piece","price":{"amount":345,"currency":"EUR"},"tax":19}],"delivered":"2026-12-30","due":"","reference":"","title":"","intro":"","footer":"","discount":0}`, false, s.savePaper)
	issue := command("paper.issue", "Gives a draft its number and fixes it for ever. The PDF and the e-invoice are made then. It is not sent by this.",
		`{"id":"id","date":"2026-12-30"}`, false, s.issuePaper)
	issue.Ask = asks(s.askIssue)
	cancel := command("paper.cancel", "Takes an issued invoice back with a credit note, wholly, or only the lines given.",
		`{"id":"id","reason":"Returned","lines":[]}`, false, s.cancelPaper)
	cancel.Ask = asks(func(ctx context.Context, tx *shared.Tx, in cancelInput) (string, string, error) {
		p, err := paper(ctx, tx, in.ID)
		return fmt.Sprintf("Cancel invoice %s with a credit note?", p.Number), strings.TrimSpace(p.PartyName + "\n" + p.text(p.cents(p.Gross)) + "\n" + in.Reason), err
	})
	return []shared.Command{save, issue, cancel,
		command("paper.answer", "What came of a quote: accepted, declined or open. An order can be done.", `{"id":"id","state":"accepted"}`, false, s.answerPaper),
		command("paper.turn", "Makes an order or an invoice of a quote or an order, as a draft.", `{"id":"id","into":"invoice"}`, false, s.turnPaper),
		command("paper.receive", "A bill, a receipt or a contract that came in, or a correction of one. Amounts as they stand on it; tax may be left out. unsure says that you read it from a picture or PDF and nobody has checked it. paid says that it is paid already.",
			`{"id":"to change one","kind":"bill","party":"id","partyName":"when unknown","number":"4711","issued":"2026-12-30","due":"2027-01-13","currency":"EUR","gross":11900,"tax":1900,"taxes":[{"rate":19,"base":10000,"amount":1900}],"category":"id","file":{"file":"…","name":"bill.pdf","mime":"application/pdf"},"commitment":"","unsure":true,"paid":""}`, false, s.receivePaper),
		command("paper.discard", "Deletes a draft, or a bill that was entered by mistake and has no payment.", `{"id":"id"}`, false, s.discardPaper),
		command("paper.pay", "Says that a paper was paid where no bank line shows it, or that it was not after all (undo). With a cash account it is written into that.",
			`{"id":"id","on":"2026-12-30","amount":0,"account":"cash account or empty","undo":false}`, false, s.payPaper),
		command("paper.remind", "Notes that a reminder went out. The date and the level are on the invoice then.", `{"id":"id","to":"mail"}`, false, s.remindPaper),
		command("paper.sent", "Notes that a paper was sent, and to whom.", `{"id":"id","to":"mail"}`, false, s.sentPaper),
		command("paper.repeat", "Makes the next draft of an invoice that repeats, and moves the date of what repeats on.", `{"commitment":"id"}`, false, s.repeatPaper),
		command("paper.page", "The paper as an HTML page, as it is printed.", `{"id":"id"}`, true, func(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
			p, err := paper(ctx, tx, in.ID)
			if err != nil {
				return nil, err
			}
			d, err := s.document(ctx, tx, p)
			if err != nil {
				return nil, err
			}
			html, err := invoice.Page(d)
			return map[string]string{"html": html}, plainly(err)
		}),
		{Name: "paper.files", About: "The PDF and, where there is one, the e-invoice of an issued paper. They are made once and then stay the same.", Input: `{"id":"id"}`, Work: func(ctx context.Context, d *shared.Database, _ shared.Author, raw json.RawMessage) (any, error) {
			var in struct{ ID string }
			if err := shared.Decode(raw, &in); err != nil {
				return nil, err
			}
			return s.Files(ctx, d, in.ID)
		}},
	}
}

// plainly makes a refusal of an error about the input.
func plainly(err error) error {
	if err == nil {
		return nil
	}
	return shared.Refuse("%s", err)
}

// asks reads the input for the card of a command.
func asks[In any](card func(context.Context, *shared.Tx, In) (string, string, error)) func(context.Context, *shared.Tx, json.RawMessage) (string, string, error) {
	return func(ctx context.Context, tx *shared.Tx, raw json.RawMessage) (string, string, error) {
		var in In
		if err := shared.Decode(raw, &in); err != nil {
			return "", "", err
		}
		return card(ctx, tx, in)
	}
}

type paperInput struct {
	ID          string         `json:"id"`
	Kind        string         `json:"kind"`
	Party       *string        `json:"party"`
	PartyName   *string        `json:"partyName"`
	Title       *string        `json:"title"`
	Lines       *[]Line        `json:"lines"`
	Discount    *float64       `json:"discount"`
	Currency    string         `json:"currency"`
	Language    string         `json:"language"`
	Due         *string        `json:"due"`
	Delivered   *string        `json:"delivered"`
	DeliveredTo *string        `json:"deliveredTo"`
	Intro       *string        `json:"intro"`
	Footer      *string        `json:"footer"`
	Reference   *string        `json:"reference"`
	Of          *string        `json:"of"`
	Category    *string        `json:"category"`
	Commitment  *string        `json:"commitment"`
	Tags        *[]string      `json:"tags"`
	Note        *string        `json:"note"`
	Files       *[]shared.File `json:"files"`
}

func set[T any](into *T, given *T) {
	if given != nil {
		*into = *given
	}
}

func (s *Service) savePaper(ctx context.Context, tx *shared.Tx, in paperInput) (any, error) {
	p := Paper{Kind: in.Kind, State: "draft"}
	if in.ID != "" {
		r, err := tx.Get(ctx, "papers", in.ID)
		switch {
		case err == nil:
			if err := r.Read(&p); err != nil {
				return nil, err
			}
			if in.Kind != "" && in.Kind != p.Kind {
				return nil, shared.Refuse("this is a %s and stays one. paper.turn makes something else of it", p.Kind)
			}
		case !errors.Is(err, shared.ErrNotFound):
			return nil, err
		}
	}
	p.ID = in.ID
	if err := p.own(); err != nil {
		return nil, err
	}
	if !ours(p.Kind) {
		return nil, shared.Refuse("paper.save is for quote, order, invoice and credit. What came in is for paper.receive")
	}
	if p.Issued != "" {
		return nil, shared.Refuse("%s is issued and stays as it is. Cancel it and write a new one", p.Number)
	}
	set(&p.Party, in.Party)
	set(&p.PartyName, in.PartyName)
	set(&p.Title, in.Title)
	set(&p.Lines, in.Lines)
	set(&p.Discount, in.Discount)
	set(&p.Due, in.Due)
	set(&p.Delivered, in.Delivered)
	set(&p.DeliveredTo, in.DeliveredTo)
	set(&p.Intro, in.Intro)
	set(&p.Footer, in.Footer)
	set(&p.Reference, in.Reference)
	set(&p.Of, in.Of)
	set(&p.Category, in.Category)
	set(&p.Commitment, in.Commitment)
	set(&p.Tags, in.Tags)
	set(&p.Note, in.Note)
	set(&p.Files, in.Files)
	p.Currency, p.Language = cmp.Or(in.Currency, p.Currency), cmp.Or(in.Language, p.Language)
	if err := s.fill(ctx, tx, &p); err != nil {
		return nil, err
	}
	return s.keep(ctx, tx, p)
}

// fill takes what a draft leaves out from its customer, its items and the business, and adds
// it up.
func (s *Service) fill(ctx context.Context, tx *shared.Tx, p *Paper) error {
	b, err := business(ctx, tx)
	if err != nil {
		return err
	}
	if p.Party != "" {
		who, err := party(ctx, tx, p.Party)
		if err != nil {
			return err
		}
		p.PartyName, p.Currency, p.Language = cmp.Or(who.LegalName, who.Name), cmp.Or(p.Currency, who.Currency), cmp.Or(p.Language, who.Language)
	}
	p.Currency, p.Language = strings.ToUpper(cmp.Or(p.Currency, b.Currency)), cmp.Or(p.Language, b.Language)
	if p.Currency == "" {
		for _, line := range p.Lines {
			if line.Price != nil {
				p.Currency = line.Price.Currency
				break
			}
		}
	}
	if p.Currency == "" {
		return shared.Refuse("name the currency, or save the usual one in the record main of business")
	}
	for i := range p.Lines {
		line := &p.Lines[i]
		if line.Item != "" {
			var item struct {
				Name, About, Unit, TaxKind string
				Price                      *Amount
				Tax                        *float64
			}
			r, err := tx.Get(ctx, "items", line.Item)
			if err != nil {
				return shared.Refuse("line %d: there is no item %q", i+1, line.Item)
			}
			if err := r.Read(&item); err != nil {
				return err
			}
			line.Text, line.Unit, line.TaxKind = cmp.Or(line.Text, item.Name), cmp.Or(line.Unit, item.Unit), cmp.Or(line.TaxKind, item.TaxKind)
			line.Price, line.Tax = cmp.Or(line.Price, item.Price), cmp.Or(line.Tax, item.Tax)
		}
		switch {
		case strings.TrimSpace(line.Text) == "":
			return shared.Refuse("line %d has no text", i+1)
		case line.Price == nil:
			return shared.Refuse("line %d has no price", i+1)
		case line.Price.Currency != p.Currency:
			return shared.Refuse("line %d is in %s, but the paper is in %s", i+1, line.Price.Currency, p.Currency)
		}
		if line.Quantity == nil {
			one := 1.0
			line.Quantity = &one
		}
		if b.SmallBusiness {
			line.TaxKind = "exempt"
		}
		if invoice.Free(line.TaxKind) {
			none := 0.0
			line.Tax = &none
		} else if line.Tax == nil {
			line.Tax = b.TaxRate
		}
		if line.Tax == nil {
			return shared.Refuse("line %d needs a tax rate in percent, or taxKind none. The usual one is taxRate in the record main of business", i+1)
		}
	}
	return p.add()
}

// add adds the lines up.
func (p *Paper) add() error {
	sums, err := invoice.Calculate(p.document())
	if err != nil {
		return plainly(err)
	}
	for i := range p.Lines {
		p.Lines[i].Net = p.money(sums.Lines[i])
	}
	p.Net, p.Tax, p.Gross, p.Taxes = p.money(sums.Net), p.money(sums.Tax), p.money(sums.Gross), nil
	for _, one := range sums.Taxes {
		p.Taxes = append(p.Taxes, PaperTax{one.Rate, one.Kind, *p.money(one.Base), *p.money(one.Amount)})
	}
	return nil
}

// document is the paper in the words of the package invoice, without the two sides.
func (p Paper) document() invoice.Document {
	d := invoice.Document{Kind: p.Kind, Number: p.Number, Title: p.Title, Reference: p.Reference, Issued: p.Issued, Due: p.Due, Delivered: p.Delivered, DeliveredTo: p.DeliveredTo,
		Currency: p.Currency, Language: p.Language, Discount: p.Discount, Intro: p.Intro, Footer: p.Footer}
	for _, line := range p.Lines {
		one := invoice.Line{Text: line.Text, Unit: line.Unit, Per: line.Per, Discount: line.Discount, TaxKind: line.TaxKind, Quantity: 1}
		if line.Quantity != nil {
			one.Quantity = *line.Quantity
		}
		if line.Price != nil {
			one.Price = line.Price.Amount
		}
		if line.Tax != nil {
			one.Tax = *line.Tax
		}
		d.Lines = append(d.Lines, one)
	}
	return d
}

// keep saves a whole paper. What it does not have any more is taken out.
func (s *Service) keep(ctx context.Context, tx *shared.Tx, p Paper) (any, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	if p.ID != "" {
		if before, err := tx.Get(ctx, "papers", p.ID); err == nil {
			var old, known map[string]json.RawMessage
			whole, _ := json.Marshal(fullPaper())
			_ = json.Unmarshal(whole, &known)
			_ = before.Read(&old)
			for name := range old {
				if _, stays := fields[name]; !stays && known[name] != nil {
					fields[name] = nil
				}
			}
		}
	}
	r, err := tx.Put(ctx, "papers", p.ID, fields)
	if err != nil {
		return nil, err
	}
	p.ID = r.ID
	return struct {
		ID string `json:"id"`
		Paper
	}{r.ID, p}, nil
}

// fullPaper has every field filled, to know their names. A field of the owner's is not among them.
func fullPaper() map[string]bool {
	names := map[string]bool{}
	for _, name := range []string{"party", "partyName", "title", "due", "delivered", "deliveredTo", "language", "intro", "footer", "reference", "lines", "discount", "net", "tax", "gross", "taxes", "paid", "credited", "open", "paidOn",
		"payments", "file", "einvoice", "files", "of", "commitment", "reminders", "sentAt", "sentTo", "category", "tags", "unsure", "archived", "note", "number", "issued"} {
		names[name] = true
	}
	return names
}

type issueInput struct {
	ID   string `json:"id"`
	Date string `json:"date"`
}

func (s *Service) askIssue(ctx context.Context, tx *shared.Tx, in issueInput) (string, string, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return "", "", err
	}
	if p.Issued != "" {
		return "", "", nil // Nothing will happen.
	}
	lines := []string{p.PartyName}
	for _, line := range p.Lines {
		lines = append(lines, fmt.Sprintf("%s × %s: %s", strconv.FormatFloat(*line.Quantity, 'f', -1, 64), line.Text, line.Net))
	}
	b, err := business(ctx, tx)
	if err != nil {
		return "", "", err
	}
	if rules := s.rules(b.Country); !rules.Counts && (p.Kind == "invoice" || p.Kind == "credit") {
		lines = append(lines, "In "+rules.Name+" this does not count as an invoice: "+rules.About)
	}
	lines = append(lines, "Without tax: "+p.text(p.cents(p.Net)), "Tax: "+p.text(p.cents(p.Tax)), "Total: "+p.text(p.cents(p.Gross)))
	return fmt.Sprintf("Issue this %s?", map[string]string{"quote": "quote", "order": "order", "invoice": "invoice", "credit": "credit note"}[p.Kind]), strings.Join(lines, "\n"), nil
}

func (s *Service) issuePaper(ctx context.Context, tx *shared.Tx, in issueInput) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	if p.Issued != "" {
		return map[string]any{"id": p.ID, "number": p.Number, "already": true}, nil
	}
	return s.issue(ctx, tx, p, cmp.Or(in.Date, s.today()))
}

func (s *Service) issue(ctx context.Context, tx *shared.Tx, p Paper, day string) (any, error) {
	on, err := time.Parse(time.DateOnly, day)
	switch {
	case err != nil:
		return nil, shared.Refuse("%q is no date such as 2026-12-30", day)
	case day > s.today():
		return nil, shared.Refuse("the date %s is still to come", day)
	case len(p.Lines) == 0:
		return nil, shared.Refuse("there is nothing on it yet")
	case p.PartyName == "":
		return nil, shared.Refuse("it is for nobody yet: give it a customer")
	}
	if err := s.monthIsOpen(ctx, tx, day); err != nil {
		return nil, err
	}
	if err := s.fill(ctx, tx, &p); err != nil {
		return nil, err
	}
	b, err := business(ctx, tx)
	if err != nil {
		return nil, err
	}
	if b.Name == "" && b.LegalName == "" {
		return nil, shared.Refuse("save the name and address of the business first, in the record main of business")
	}
	seller := s.seller(b)
	p.Seller = &seller
	buyer, days := Side{Name: p.PartyName}, 0
	if p.Party != "" {
		r, err := tx.Get(ctx, "parties", p.Party)
		if err != nil {
			return nil, err
		}
		if buyer, days, err = customer(r); err != nil {
			return nil, err
		}
	}
	p.Buyer = &buyer
	if p.Due == "" && p.Kind != "credit" {
		p.Due = on.AddDate(0, 0, cmp.Or(days, b.PaymentDays, 14)).Format(time.DateOnly)
	}
	if p.Number, err = s.nextNumber(ctx, tx, b, p.Kind, on.Year()); err != nil {
		return nil, err
	}
	p.Issued, p.State = day, "open"
	if p.Kind == "invoice" || p.Kind == "credit" {
		p.settle()
	}
	return s.keep(ctx, tx, p)
}

func (s *Service) seller(b Business) Side {
	side := Side{Name: cmp.Or(b.LegalName, b.Name), Person: b.Person, Address: b.Address, TaxID: b.TaxID, LocalTaxID: b.LocalTaxID, CompanyNumber: b.CompanyNumber, Court: b.Court,
		Email: b.Email, Phone: b.Phone, Website: b.Website, IBAN: b.IBAN, BIC: b.BIC, Bank: b.Bank, Colour: b.Colour, Logo: b.Logo}
	if b.SmallBusiness {
		side.Note = b.SmallBusinessNote
		if side.Note == "" {
			side.Note = s.rules(b.Country).SmallNote
		}
	}
	if side.Address == nil {
		side.Address = &Address{}
	}
	if side.Address.Country == "" {
		with := *side.Address
		with.Country = b.Country
		side.Address = &with
	}
	return side
}

func customer(r shared.Record) (Side, int, error) {
	var who struct {
		Party
		CompanyNumber string
		Extra         struct{ BuyerReference string }
	}
	if err := r.Read(&who); err != nil {
		return Side{}, 0, err
	}
	side := Side{Name: cmp.Or(who.LegalName, who.Name), Address: who.Address, TaxID: who.TaxID, CompanyNumber: who.CompanyNumber, Reference: who.Extra.BuyerReference}
	if len(who.Email) > 0 {
		side.Email = who.Email[0]
	}
	if len(who.Phone) > 0 {
		side.Phone = who.Phone[0]
	}
	return side, who.PaymentDays, nil
}

// nextNumber continues the numbers of a kind. The pattern is the first number, such as
// 2026-0001 or R-147: a year in it is the year of the paper, and counting starts again with it.
func (s *Service) nextNumber(ctx context.Context, tx *shared.Tx, b Business, kind string, year int) (string, error) {
	pattern := map[string]string{"invoice": cmp.Or(b.InvoiceNumbers, "2000-0001"), "quote": cmp.Or(b.QuoteNumbers, "Q-2000-0001"),
		"order": cmp.Or(b.OrderNumbers, "O-2000-0001"), "credit": cmp.Or(b.CreditNumbers, "C-2000-0001")}[kind]
	at := len(pattern)
	for at > 0 && pattern[at-1] >= '0' && pattern[at-1] <= '9' {
		at--
	}
	prefix, width := pattern[:at], max(len(pattern)-at, 1)
	next, _ := strconv.Atoi(pattern[at:])
	next = max(next, 1)
	for i := 0; i+4 <= len(prefix); i++ {
		if is, err := strconv.Atoi(prefix[i : i+4]); err == nil && is >= 2000 && is < 2100 {
			if is != year {
				next = 1
			}
			prefix = prefix[:i] + strconv.Itoa(year) + prefix[i+4:]
			break
		}
	}
	all, err := tx.All(ctx, "papers", map[string]any{"kind": kind, "number": map[string]any{"gte": prefix, "lt": prefix + "\uffff"}})
	if err != nil {
		return "", err
	}
	for _, r := range all {
		var is struct{ Number string }
		if err := r.Read(&is); err != nil {
			return "", err
		}
		if n, err := strconv.Atoi(strings.TrimPrefix(is.Number, prefix)); err == nil && n >= next {
			next = n + 1
		}
	}
	return fmt.Sprintf("%s%0*d", prefix, width, next), nil
}

// settle works out what is still to pay, and the state from it. A bill that gives money back
// has a total below zero.
func (p *Paper) settle() {
	var paid int64
	p.PaidOn = ""
	for _, payment := range p.Payments {
		paid += payment.Amount.Amount
		p.PaidOn = max(p.PaidOn, payment.On)
	}
	gross, credited, sign := p.cents(p.Gross), p.cents(p.Credited), int64(1)
	if gross < 0 {
		sign = -1
	}
	open := (gross - credited - paid) * sign
	p.Paid, p.Open = nil, p.money(open*sign)
	if paid != 0 {
		p.Paid = p.money(paid)
	}
	switch {
	case gross > 0 && credited >= gross:
		p.State, p.Open, p.PaidOn = "cancelled", p.money(0), "" // What was paid is on the credit note.
	case open <= 0:
		p.State = "paid"
	case paid != 0:
		p.State, p.PaidOn = "part", ""
	default:
		p.State, p.PaidOn = "open", ""
	}
}

type cancelInput struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
	Lines  []Line `json:"lines"`
}

func (s *Service) cancelPaper(ctx context.Context, tx *shared.Tx, in cancelInput) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	if p.Kind != "invoice" || p.Issued == "" {
		return nil, shared.Refuse("only an issued invoice needs a credit note. Discard a draft with paper.discard, and answer a quote with paper.answer")
	}
	if p.State == "cancelled" {
		return nil, shared.Refuse("%s is cancelled already", p.Number)
	}
	credit := Paper{Kind: "credit", Party: p.Party, PartyName: p.PartyName, Of: p.ID, Currency: p.Currency, Language: p.Language, Delivered: p.Delivered, Lines: in.Lines, Intro: in.Reason, Category: p.Category}
	if len(credit.Lines) == 0 {
		if p.cents(p.Credited) > 0 {
			return nil, shared.Refuse("a part of %s was taken back already. Name the lines of the rest", p.Number)
		}
		credit.Lines, credit.Discount = p.Lines, p.Discount
	}
	if err := s.fill(ctx, tx, &credit); err != nil {
		return nil, err
	}
	back := p.cents(credit.Gross)
	if back > p.cents(p.Gross)-p.cents(p.Credited) {
		return nil, shared.Refuse("this is more than is left of %s", p.Number)
	}
	p.Credited = p.money(p.cents(p.Credited) + back)
	// What was paid too much goes back to the customer, and stands open on the credit note.
	var paid int64
	for _, payment := range p.Payments {
		paid += payment.Amount.Amount
	}
	over := max(0, paid+p.Credited.Amount-p.Gross.Amount)
	p.settle()
	if _, err := s.keep(ctx, tx, p); err != nil {
		return nil, err
	}
	made, err := s.issue(ctx, tx, credit, s.today())
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(made)
	if err != nil {
		return nil, err
	}
	var id struct{ ID, Number string }
	if err := json.Unmarshal(raw, &id); err != nil {
		return nil, err
	}
	over = min(over, back)
	state := "open"
	if over == 0 {
		state = "done"
	}
	_, err = tx.Put(ctx, "papers", id.ID, map[string]any{"open": p.money(over), "state": state})
	return map[string]any{"id": id.ID, "number": id.Number, "toPayBack": p.money(over)}, err
}

func (s *Service) answerPaper(ctx context.Context, tx *shared.Tx, in struct{ ID, State string }) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	allowed := map[string][]string{"quote": {"open", "accepted", "declined", "done"}, "order": {"open", "done", "cancelled"}, "contract": {"open", "done", "cancelled"}}[p.Kind]
	if !slices.Contains(allowed, in.State) || p.Issued == "" {
		return nil, shared.Refuse("only an issued quote or order takes an answer. For this one there are: %s", strings.Join(allowed, ", "))
	}
	_, err = tx.Put(ctx, "papers", p.ID, map[string]any{"state": in.State})
	return map[string]string{"id": p.ID, "state": in.State}, err
}

func (s *Service) turnPaper(ctx context.Context, tx *shared.Tx, in struct{ ID, Into string }) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if in.Into == "" {
		in.Into = "invoice"
	}
	if p.Kind != "quote" && p.Kind != "order" || in.Into != "order" && in.Into != "invoice" || p.Kind == in.Into {
		return nil, shared.Refuse("a quote becomes an order or an invoice, and an order an invoice")
	}
	next := Paper{Kind: in.Into, State: "draft", Party: p.Party, PartyName: p.PartyName, Title: p.Title, Currency: p.Currency, Language: p.Language, Lines: p.Lines, Discount: p.Discount, Reference: p.Reference, Of: p.ID, Category: p.Category, Tags: p.Tags}
	if err := s.fill(ctx, tx, &next); err != nil {
		return nil, err
	}
	if p.Issued != "" && !p.From.outside() {
		if _, err := tx.Put(ctx, "papers", p.ID, map[string]any{"state": map[string]string{"quote": "accepted", "order": "done"}[p.Kind]}); err != nil {
			return nil, err
		}
	}
	return s.keep(ctx, tx, next)
}

type receiveInput struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Party     string `json:"party"`
	PartyName string `json:"partyName"`
	Number    string `json:"number"`
	Title     string `json:"title"`
	Issued    string `json:"issued"`
	Due       string `json:"due"`
	Delivered string `json:"delivered"`
	Currency  string `json:"currency"`
	Gross     *int64 `json:"gross"`
	Tax       *int64 `json:"tax"`
	Taxes     []struct {
		Rate   float64 `json:"rate"`
		Base   int64   `json:"base"`
		Amount int64   `json:"amount"`
	} `json:"taxes"`
	Lines      []Line        `json:"lines"`
	Category   string        `json:"category"`
	Reference  string        `json:"reference"`
	Commitment string        `json:"commitment"`
	File       *shared.File  `json:"file"`
	Files      []shared.File `json:"files"`
	Note       string        `json:"note"`
	Unsure     *bool         `json:"unsure"`
	Paid       string        `json:"paid"`
}

func (s *Service) receivePaper(ctx context.Context, tx *shared.Tx, in receiveInput) (any, error) {
	p := Paper{ID: in.ID, Kind: cmp.Or(in.Kind, "bill")}
	if in.ID != "" {
		if r, err := tx.Get(ctx, "papers", in.ID); err == nil {
			if err := r.Read(&p); err != nil {
				return nil, err
			}
		} else if !errors.Is(err, shared.ErrNotFound) {
			return nil, err
		}
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	if ours(p.Kind) {
		return nil, shared.Refuse("paper.receive is for a bill, a receipt or a contract. What the business writes is for paper.save")
	}
	if in.Party != "" {
		who, err := party(ctx, tx, in.Party)
		if err != nil {
			return nil, err
		}
		p.Party, p.PartyName = in.Party, who.Name
	}
	p.PartyName = cmp.Or(in.PartyName, p.PartyName)
	b, err := business(ctx, tx)
	if err != nil {
		return nil, err
	}
	p.Number, p.Title, p.Due, p.Delivered, p.Category, p.Reference = cmp.Or(in.Number, p.Number), cmp.Or(in.Title, p.Title), cmp.Or(in.Due, p.Due), cmp.Or(in.Delivered, p.Delivered), cmp.Or(in.Category, p.Category), cmp.Or(in.Reference, p.Reference)
	p.Issued, p.Currency = cmp.Or(in.Issued, p.Issued, s.today()), strings.ToUpper(cmp.Or(in.Currency, p.Currency, b.Currency))
	p.Commitment, p.Note = cmp.Or(in.Commitment, p.Commitment), cmp.Or(in.Note, p.Note)
	if in.File != nil {
		p.File = in.File
	}
	if in.Files != nil {
		p.Files = in.Files
	}
	if in.Lines != nil {
		p.Lines = in.Lines
	}
	if in.Unsure != nil {
		p.Unsure = *in.Unsure
	}
	if _, err := time.Parse(time.DateOnly, p.Issued); err != nil {
		return nil, shared.Refuse("%q is no date such as 2026-12-30", p.Issued)
	}
	if p.Kind != "contract" || in.Gross != nil {
		if in.Gross != nil {
			if err := s.monthIsOpen(ctx, tx, p.Issued); err != nil && p.cents(p.Gross) != *in.Gross {
				return nil, err
			}
			p.Gross, p.Tax, p.Taxes = p.money(*in.Gross), p.money(0), nil
			var tax int64
			for _, one := range in.Taxes {
				tax += one.Amount
				p.Taxes = append(p.Taxes, PaperTax{one.Rate, "standard", *p.money(one.Base), *p.money(one.Amount)})
			}
			if in.Tax != nil {
				if len(in.Taxes) > 0 && tax != *in.Tax {
					return nil, shared.Refuse("the taxes add up to %s, but the tax is %s", p.text(tax), p.text(*in.Tax))
				}
				tax = *in.Tax
			}
			if tax < 0 || tax > *in.Gross && *in.Gross >= 0 {
				return nil, shared.Refuse("the tax cannot be more than the total")
			}
			p.Tax, p.Net = p.money(tax), p.money(*in.Gross-tax)
		}
		if p.Gross == nil {
			return nil, shared.Refuse("what does it come to? gross is the total in cents")
		}
		if p.Currency == "" {
			return nil, shared.Refuse("name the currency")
		}
	}
	if in.ID == "" && p.Number != "" { // The same bill twice is one of the costly mistakes.
		same, err := tx.All(ctx, "papers", map[string]any{"kind": p.Kind, "number": p.Number})
		if err != nil {
			return nil, err
		}
		for _, r := range same {
			var is Paper
			if err := r.Read(&is); err != nil {
				return nil, err
			}
			if p.Party != "" && is.Party == p.Party || plain(is.PartyName) == plain(p.PartyName) {
				return map[string]any{"id": r.ID, "already": true, "state": is.State, "text": "This one is there already. Give its id to change it."}, nil
			}
		}
	}
	if p.Kind == "contract" {
		p.State = cmp.Or(p.State, "open")
	} else {
		paid := in.Paid
		if p.Kind == "receipt" && paid == "" && len(p.Payments) == 0 && in.ID == "" {
			paid = p.Issued // A receipt is of something paid.
		}
		if paid != "" && len(p.Payments) == 0 {
			p.Payments = []Payment{{On: paid, Amount: *p.Gross}}
		}
		p.settle()
	}
	if p.Commitment != "" && in.ID == "" {
		if err := advance(ctx, tx, p.Commitment, p.Issued); err != nil {
			return nil, err
		}
	}
	return s.keep(ctx, tx, p)
}

func (s *Service) discardPaper(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	if ours(p.Kind) && p.Issued != "" {
		return nil, shared.Refuse("%s is issued. An invoice is cancelled with paper.cancel, a quote or an order with paper.answer", p.Number)
	}
	if slices.ContainsFunc(p.Payments, func(payment Payment) bool { return payment.Movement != "" }) {
		return nil, shared.Refuse("a bank line pays it. Take that apart first, with movement.unmatch")
	}
	return map[string]string{"id": p.ID}, tx.Delete(ctx, "papers", p.ID)
}

func (s *Service) payPaper(ctx context.Context, tx *shared.Tx, in struct {
	ID      string `json:"id"`
	On      string `json:"on"`
	Amount  int64  `json:"amount"`
	Account string `json:"account"`
	Undo    bool   `json:"undo"`
}) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := p.own(); err != nil {
		return nil, err
	}
	if p.Issued == "" || p.Gross == nil || p.Kind == "quote" || p.Kind == "order" {
		return nil, shared.Refuse("only an issued invoice, a credit note, a bill or a receipt is paid")
	}
	if in.Undo {
		p.Payments = slices.DeleteFunc(p.Payments, func(payment Payment) bool { return payment.Movement == "" })
		p.settle()
		return s.keep(ctx, tx, p)
	}
	day := cmp.Or(in.On, s.today())
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return nil, shared.Refuse("%q is no date such as 2026-12-30", day)
	}
	amount := in.Amount
	if amount == 0 {
		amount = p.cents(p.Open)
	}
	if amount <= 0 {
		return map[string]any{"id": p.ID, "state": p.State, "already": true}, nil
	}
	if in.Account != "" {
		signed := amount
		if !p.comesIn() {
			signed = -amount
		}
		made, err := s.addMovement(ctx, tx, movementInput{Account: in.Account, Day: day, Amount: signed, Name: p.PartyName, Text: strings.TrimSpace(p.Number + " " + p.Title)})
		if err != nil {
			return nil, err
		}
		return s.matchMovement(ctx, tx, matchInput{ID: made, Matches: []matchPart{{Paper: p.ID, Amount: amount}}})
	}
	p.Payments = append(p.Payments, Payment{On: day, Amount: *p.money(amount)})
	p.settle()
	return s.keep(ctx, tx, p)
}

// comesIn says whether paying it brings money in.
func (p Paper) comesIn() bool { return p.Kind == "invoice" }

func (s *Service) remindPaper(ctx context.Context, tx *shared.Tx, in struct{ ID, To string }) (any, error) {
	p, err := paper(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if p.Kind != "invoice" || p.State != "open" && p.State != "part" {
		return nil, shared.Refuse("%s is not open, so nobody is reminded of it", cmp.Or(p.Number, "it"))
	}
	if n := len(p.Reminders); n > 0 && p.Reminders[n-1].On == s.today() {
		return map[string]any{"id": p.ID, "level": p.Reminders[n-1].Level, "already": true}, nil
	}
	p.Reminders = append(p.Reminders, Reminder{On: s.today(), Level: len(p.Reminders) + 1, To: in.To})
	_, err = tx.Put(ctx, "papers", p.ID, map[string]any{"reminders": p.Reminders})
	return map[string]any{"id": p.ID, "level": len(p.Reminders)}, err
}

func (s *Service) sentPaper(ctx context.Context, tx *shared.Tx, in struct{ ID, To string }) (any, error) {
	if _, err := paper(ctx, tx, in.ID); err != nil {
		return nil, err
	}
	_, err := tx.Put(ctx, "papers", in.ID, map[string]any{"sentAt": s.now().Format(time.RFC3339), "sentTo": orNil(in.To)})
	return map[string]string{"id": in.ID}, err
}

func (s *Service) repeatPaper(ctx context.Context, tx *shared.Tx, in struct{ Commitment string }) (any, error) {
	c, err := commitment(ctx, tx, in.Commitment)
	if err != nil {
		return nil, err
	}
	if c.Template == "" {
		return nil, shared.Refuse("%s has no paper that is made again. Save it in template", c.Name)
	}
	if c.Ended || c.Until != "" && c.Next > c.Until {
		return nil, shared.Refuse("%s has ended", c.Name)
	}
	of, err := paper(ctx, tx, c.Template)
	if err != nil {
		return nil, err
	}
	next := Paper{Kind: of.Kind, State: "draft", Party: of.Party, PartyName: of.PartyName, Title: of.Title, Currency: of.Currency, Language: of.Language, Lines: of.Lines, Discount: of.Discount, Intro: of.Intro, Footer: of.Footer, Reference: of.Reference, Category: of.Category, Tags: of.Tags, Commitment: in.Commitment, Delivered: c.Next}
	if err := s.fill(ctx, tx, &next); err != nil {
		return nil, err
	}
	if err := advance(ctx, tx, in.Commitment, c.Next); err != nil {
		return nil, err
	}
	return s.keep(ctx, tx, next)
}
