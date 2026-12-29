package company

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"kami/internal/company/importer"
	"kami/internal/shared"
)

// The commands here read a kept file. They work in steps that can each be repeated, because the
// same line, contact or bill is never added twice.
func (s *Service) fileCommands() []shared.Command {
	return []shared.Command{
		{Name: "movement.file", About: "Reads a kept bank statement (CAMT, MT940, OFX, QIF, CSV, or a ZIP of them) and brings its lines in. A table asks once which column is what: look at the answer, correct columns if needed, and run it again with them. The choice is kept for the next file of the account.",
			Input: `{"file":"number from keep_file","account":"id, if the file does not name it","columns":{}}`, Work: s.readStatement},
		{Name: "party.file", About: "Reads kept contacts (vCard or CSV). Somebody who is there already is completed, never doubled. A table asks once which column is what.",
			Input: `{"file":"number from keep_file","roles":["customer"],"columns":{}}`, Work: s.readContacts},
		{Name: "paper.file", About: "Reads a kept bill that came in. An e-invoice, also inside a PDF, is read exactly. Of another PDF or a picture it says so: then read it yourself and use paper.receive with unsure.",
			Input: `{"file":"number from keep_file"}`, Work: s.readBill},
	}
}

type statementInput struct {
	File    string            `json:"file"`
	Account string            `json:"account"`
	Columns *importer.Columns `json:"columns"`
}

type accountColumns struct {
	Headings []string         `json:"headings"`
	Columns  importer.Columns `json:"columns"`
}

func (s *Service) readStatement(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in statementInput
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	content, file, err := d.ReadFile(ctx, in.File)
	if err != nil {
		return nil, err
	}
	statements, err := importer.Statements(content)
	if errors.Is(err, importer.ErrUnknown) {
		sheet, wrong := importer.Table(content)
		if wrong != nil {
			return nil, shared.Refuse("%s", err)
		}
		columns, account, err := s.columns(ctx, d, in, sheet)
		if err != nil {
			return nil, err
		}
		ask := columns == nil
		if ask {
			guess := sheet.Guess()
			columns = &guess
		}
		statement, wrong := sheet.Statement(*columns, account.Currency)
		if ask {
			answer := map[string]any{"needs": "columns", "headings": sheet.Headings, "columns": columns, "rows": len(sheet.Rows), "account": account.ID}
			if wrong != nil {
				answer["problem"] = wrong.Error()
				answer["example"] = sheet.Rows[:min(5, len(sheet.Rows))]
			} else {
				answer["lines"] = statement.Lines[:min(5, len(statement.Lines))]
				answer["balance"] = statement.Balance
			}
			if _, unsure := importer.Dates(sheet.Values(columns.Day)); unsure {
				answer["unsure"] = "The day and the month could be the other way round. Ask, and give dayForm 02/01/2006 or 01/02/2006."
			}
			return answer, nil
		}
		if wrong != nil {
			return nil, shared.Refuse("%s", wrong)
		}
		if account.ID != "" {
			in.Account = account.ID
			kept := accountColumns{sheet.Headings, *columns}
			if err := d.Update(ctx, author, func(tx *shared.Tx) error {
				_, err := tx.Put(ctx, "accounts", account.ID, map[string]any{"columns": kept})
				return err
			}); err != nil {
				return nil, err
			}
		}
		statements = []importer.Statement{statement}
	} else if err != nil {
		return nil, shared.Refuse("%s", err)
	}
	var done []map[string]any
	for _, statement := range statements {
		account, made, err := s.accountOf(ctx, d, author, in.Account, statement, len(statements) == 1)
		if err != nil {
			return nil, err
		}
		input, err := json.Marshal(map[string]any{"account": account.ID, "source": file.Name, "lines": orEmpty(statement.Lines), "balance": statement.Balance})
		if err != nil {
			return nil, err
		}
		output, err := d.Run(ctx, author, "", "movement.import", input)
		if err != nil {
			return nil, err
		}
		answer := map[string]any{}
		if err := json.Unmarshal(output, &answer); err != nil {
			return nil, err
		}
		answer["account"], answer["name"], answer["madeAccount"], answer["format"], answer["lines"] = account.ID, account.Name, made, statement.Format, len(statement.Lines)
		done = append(done, answer)
	}
	return map[string]any{"statements": done}, nil
}

func orEmpty[T any](all []T) []T {
	if all == nil {
		return []T{}
	}
	return all
}

// columns finds what the columns of a table are: as given, or as the last time for the account.
// Nil asks.
func (s *Service) columns(ctx context.Context, d *shared.Database, in statementInput, sheet importer.Sheet) (*importer.Columns, Account, error) {
	page, err := d.List(ctx, "accounts", shared.ListOptions{Limit: 200})
	if err != nil {
		return nil, Account{}, err
	}
	account := Account{}
	for _, r := range page.Records {
		var is struct {
			Account
			Columns *accountColumns `json:"columns"`
		}
		if err := r.Read(&is); err != nil {
			return nil, account, err
		}
		is.ID = r.ID
		if in.Account != "" && in.Account != r.ID {
			continue
		}
		if in.Columns == nil && is.Columns != nil && slices.Equal(is.Columns.Headings, sheet.Headings) {
			return &is.Columns.Columns, is.Account, nil
		}
		if in.Account != "" || page.Total == 1 {
			account = is.Account
		}
	}
	if in.Account != "" && account.ID == "" {
		return nil, account, shared.Refuse("there is no account %q", in.Account)
	}
	if in.Columns != nil && account.ID == "" && page.Total > 1 {
		return nil, account, shared.Refuse("say which account this table is of")
	}
	return in.Columns, account, nil
}

// accountOf finds the account of a statement by its number, or makes it.
func (s *Service) accountOf(ctx context.Context, d *shared.Database, author shared.Author, given string, statement importer.Statement, only bool) (Account, bool, error) {
	found, made := Account{}, false
	err := d.Update(ctx, author, func(tx *shared.Tx) error {
		records, err := tx.All(ctx, "accounts", nil)
		if err != nil {
			return err
		}
		number := normal(statement.Account)
		for _, r := range records {
			var a Account
			var also struct{ Number string }
			if err := errors.Join(r.Read(&a), r.Read(&also)); err != nil {
				return err
			}
			a.ID = r.ID
			iban, own := normal(a.IBAN), normal(also.Number)
			// MT940 often has the number alone, and the address book the IBAN with it.
			if number != "" && (number == iban || number == own || len(number) >= 6 && strings.HasSuffix(iban, number)) || given == r.ID && (number == "" || iban == "" && own == "") {
				found = a
			}
		}
		if found.ID != "" {
			if statement.Currency != "" && !strings.EqualFold(found.Currency, statement.Currency) {
				return shared.Refuse("%s is in %s, but the file is in %s", found.Name, found.Currency, statement.Currency)
			}
			if number != "" && found.IBAN == "" {
				_, err := tx.Put(ctx, "accounts", found.ID, map[string]any{field(number): statement.Account})
				return err
			}
			return nil
		}
		if given != "" && only {
			return shared.Refuse("this file is of the account %s, which is another one. Leave account out to add it", statement.Account)
		}
		b, err := business(ctx, tx)
		if err != nil {
			return err
		}
		found = Account{Name: cmp.Or(statement.Bank, "Bank"), Kind: "bank", Currency: cmp.Or(strings.ToUpper(statement.Currency), b.Currency)}
		if found.Currency == "" {
			return shared.Refuse("the file does not name its currency. Add the account with its currency first, and give its id")
		}
		if n := len(number); n >= 4 {
			found.Name += " " + number[n-4:]
		}
		set := map[string]any{"name": found.Name, "kind": found.Kind, "currency": found.Currency}
		if number != "" {
			set[field(number)] = statement.Account
		}
		r, err := tx.Put(ctx, "accounts", "", set)
		found.ID, made = r.ID, true
		return err
	})
	return found, made, err
}

// field that a number belongs into.
func field(number string) string {
	if len(number) > 14 && number[0] >= 'A' && number[1] >= 'A' {
		return "iban"
	}
	return "number"
}

func (s *Service) readContacts(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in struct {
		File    string            `json:"file"`
		Roles   []string          `json:"roles"`
		Columns map[string]string `json:"columns"`
	}
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	content, file, err := d.ReadFile(ctx, in.File)
	if err != nil {
		return nil, err
	}
	var contacts []importer.Contact
	if strings.Contains(strings.ToUpper(string(content[:min(len(content), 2000)])), "BEGIN:VCARD") {
		contacts = importer.Cards(content)
	} else {
		sheet, err := importer.Table(content)
		if err != nil {
			return nil, shared.Refuse("%s has no contacts that can be read. vCard and CSV can", file.Name)
		}
		if len(in.Columns) == 0 {
			columns := sheet.ContactColumns()
			found := sheet.Contacts(columns)
			return map[string]any{"needs": "columns", "headings": sheet.Headings, "columns": columns, "rows": len(sheet.Rows), "contacts": found[:min(5, len(found))], "possible": []string{"name", "first", "last", "firm", "jobTitle", "email", "email2", "phone", "mobile", "website", "street", "postcode", "city", "region", "country", "taxId", "note", "tags"}}, nil
		}
		contacts = sheet.Contacts(in.Columns)
	}
	made, changed, same := 0, 0, 0
	err = d.Update(ctx, author, func(tx *shared.Tx) error {
		book, err := addressBook(ctx, tx)
		if err != nil {
			return err
		}
		source := "File " + filepath.Base(file.Name)
		for _, c := range contacts {
			value := map[string]any{"name": c.Name, "kind": "person"}
			if c.Firm != "" && plain(c.Firm) != plain(c.Name) {
				firm, _, err := book.keep(ctx, tx, map[string]any{"name": c.Firm, "kind": "firm", "source": source}, in.Roles)
				if err != nil {
					return err
				}
				value["firm"] = firm
			} else if c.Firm != "" {
				value["kind"] = "firm"
			}
			for name, v := range map[string]string{"jobTitle": c.JobTitle, "website": c.Website, "taxId": c.TaxID, "note": c.Note, "source": source} {
				if v != "" {
					value[name] = v
				}
			}
			for name, all := range map[string][]string{"email": c.Email, "phone": c.Phone, "tags": c.Tags} {
				if len(all) > 0 {
					value[name] = all
				}
			}
			if a := (Address{Street: c.Street, Postcode: c.Postcode, City: c.City, Region: c.Region, Country: c.Country}); a != (Address{}) {
				value["address"] = a
			}
			_, what, err := book.keep(ctx, tx, value, in.Roles)
			if err != nil {
				return fmt.Errorf("%s: %w", c.Name, err)
			}
			switch what {
			case "new":
				made++
			case "changed":
				changed++
			default:
				same++
			}
		}
		return nil
	})
	return map[string]any{"new": made, "completed": changed, "known": same}, err
}

// book finds parties by their mail, number or name.
type book struct {
	byID                                    map[string]map[string]any
	mail, phone, name, tax, account, joined map[string]string
}

func addressBook(ctx context.Context, tx *shared.Tx) (*book, error) {
	b := &book{map[string]map[string]any{}, map[string]string{}, map[string]string{}, map[string]string{}, map[string]string{}, map[string]string{}, map[string]string{}}
	records, err := tx.All(ctx, "parties", nil)
	if err != nil {
		return nil, err
	}
	for _, r := range records {
		value := map[string]any{}
		if err := r.Read(&value); err != nil {
			return nil, err
		}
		if into, is := value["joinedInto"].(string); is {
			b.joined[r.ID] = into
		}
		b.know(r.ID, value)
	}
	return b, nil
}

func texts(v any) []string {
	switch v := v.(type) {
	case string:
		return []string{v}
	case []string:
		return v
	case []any:
		var all []string
		for _, one := range v {
			if text, is := one.(string); is {
				all = append(all, text)
			}
		}
		return all
	}
	return nil
}

// short is a phone number without its country and its first zero.
func short(phone string) string {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, phone)
	return digits[max(0, len(digits)-9):]
}

func (b *book) know(id string, value map[string]any) {
	b.byID[id] = value
	for _, mail := range texts(value["email"]) {
		b.mail[plain(mail)] = id
	}
	for _, phone := range texts(value["phone"]) {
		if n := short(phone); len(n) >= 7 {
			b.phone[n] = id
		}
	}
	for _, field := range []string{"name", "legalName"} {
		for _, name := range texts(value[field]) {
			b.name[plain(name)] = id
		}
	}
	for _, n := range texts(value["taxId"]) {
		b.tax[normal(n)] = id
	}
	for _, n := range texts(value["iban"]) {
		b.account[normal(n)] = id
	}
}

func (b *book) find(value map[string]any) string {
	found := ""
	for _, n := range texts(value["taxId"]) {
		found = cmp.Or(found, b.tax[normal(n)])
	}
	for _, n := range texts(value["iban"]) {
		found = cmp.Or(found, b.account[normal(n)])
	}
	for _, mail := range texts(value["email"]) {
		found = cmp.Or(found, b.mail[plain(mail)])
	}
	name, _ := value["name"].(string)
	if id := b.name[plain(name)]; found == "" && id != "" {
		// Two people of the same name with different mails are two people.
		if value["kind"] == "firm" || len(texts(value["email"])) == 0 || len(texts(b.byID[id]["email"])) == 0 {
			found = id
		}
	}
	for _, phone := range texts(value["phone"]) {
		if id := b.phone[short(phone)]; found == "" && id != "" {
			if is, _ := b.byID[id]["name"].(string); alike(is, name) {
				found = id
			}
		}
	}
	for b.joined[found] != "" {
		found = b.joined[found]
	}
	return found
}

// keep adds somebody, or fills in what was not known. Nothing that is there is replaced.
func (b *book) keep(ctx context.Context, tx *shared.Tx, value map[string]any, roles []string) (id, what string, err error) {
	if len(roles) > 0 {
		value["roles"] = roles
	}
	id = b.find(value)
	if id == "" {
		r, err := tx.Put(ctx, "parties", "", value)
		if err != nil {
			return "", "", err
		}
		b.know(r.ID, value)
		return r.ID, "new", nil
	}
	is, set := b.byID[id], map[string]any{}
	var from Origin
	raw, _ := json.Marshal(is["from"])
	if json.Unmarshal(raw, &from) == nil && from.Connection != "" && from.Left == "" {
		return id, "known", nil // It is right in an outside system.
	}
	for name, v := range value {
		switch {
		case name == "source" || name == "kind" && is[name] != nil:
		case name == "email" || name == "phone" || name == "tags" || name == "roles":
			all := texts(is[name])
			for _, one := range texts(v) {
				if !slices.ContainsFunc(all, func(has string) bool {
					return strings.EqualFold(has, one) || name == "phone" && short(has) == short(one)
				}) {
					all = append(all, one)
				}
			}
			if len(all) > len(texts(is[name])) {
				set[name] = all
			}
		case is[name] == nil:
			set[name] = v
		}
	}
	if len(set) == 0 {
		return id, "known", nil
	}
	if _, err := tx.Put(ctx, "parties", id, set); err != nil {
		return "", "", err
	}
	for name, v := range set {
		is[name] = v
	}
	b.know(id, is)
	return id, "changed", nil
}

func (s *Service) readBill(ctx context.Context, d *shared.Database, author shared.Author, raw json.RawMessage) (any, error) {
	var in struct{ File string }
	if err := shared.Decode(raw, &in); err != nil {
		return nil, err
	}
	content, file, err := d.ReadFile(ctx, in.File)
	if err != nil {
		return nil, err
	}
	bill, err := importer.EInvoice(content)
	if errors.Is(err, importer.ErrNoBill) {
		return map[string]any{"needs": "reading", "file": file, "text": "There is no e-invoice in it. Read the page yourself, then use paper.receive with this file and unsure true."}, nil
	}
	if err != nil {
		return nil, shared.Refuse("%s", err)
	}
	receive := receiveInput{Kind: "bill", PartyName: bill.Seller.Name, Number: bill.Number, Issued: bill.Issued, Due: bill.Due, Currency: bill.Currency, Gross: &bill.Gross, File: &file}
	for _, t := range bill.Taxes {
		receive.Taxes = append(receive.Taxes, struct {
			Rate   float64 `json:"rate"`
			Base   int64   `json:"base"`
			Amount int64   `json:"amount"`
		}{t.Rate, t.Base, t.Amount})
	}
	receive.Tax = &bill.Tax
	var titles []string
	for _, line := range bill.Lines[:min(len(bill.Lines), 3)] {
		titles = append(titles, line.Text)
	}
	receive.Title = strings.Join(titles, ", ")
	var answer any
	err = d.Update(ctx, author, func(tx *shared.Tx) error {
		b, err := business(ctx, tx)
		if err != nil {
			return err
		}
		if b.TaxID != "" && normal(b.TaxID) == normal(bill.Seller.TaxID) {
			return shared.Refuse("%s is an invoice of this business itself", bill.Number)
		}
		if bill.Seller.Name != "" {
			book, err := addressBook(ctx, tx)
			if err != nil {
				return err
			}
			c := bill.Seller
			value := map[string]any{"name": c.Name, "kind": "firm", "source": "Bill " + bill.Number, "address": Address{Street: c.Street, Postcode: c.Postcode, City: c.City, Country: c.Country}}
			if c.TaxID != "" {
				value["taxId"] = c.TaxID
			}
			if bill.IBAN != "" {
				value["iban"] = bill.IBAN
			}
			if len(c.Email) > 0 {
				value["email"] = c.Email
			}
			if receive.Party, _, err = book.keep(ctx, tx, value, []string{"supplier"}); err != nil {
				return err
			}
			// Another account number than the last time is a common way to steal a payment.
			if is := texts(book.byID[receive.Party]["iban"]); bill.IBAN != "" && len(is) > 0 && normal(is[0]) != normal(bill.IBAN) {
				receive.Note = "Look before you pay: this bill names the account " + bill.IBAN + ", but the last one was " + is[0] + "."
			}
			if receive.Category, err = lastCategory(ctx, tx, receive.Party); err != nil {
				return err
			}
		}
		answer, err = s.receivePaper(ctx, tx, receive)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"bill": answer, "warning": orNil(receive.Note)}, nil
}

// lastCategory of what came from somebody.
func lastCategory(ctx context.Context, tx *shared.Tx, party string) (string, error) {
	papers, err := readPapers(ctx, tx, map[string]any{"party": party, "category": map[string]any{"set": true}})
	if err != nil || len(papers) == 0 {
		return "", err
	}
	return slices.MaxFunc(papers, func(a, b Paper) int { return strings.Compare(a.Issued, b.Issued) }).Category, nil
}
