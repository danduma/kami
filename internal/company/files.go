package company

import (
	"bytes"
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"strings"

	"kami/internal/company/invoice"
	"kami/internal/shared"
)

// document is a paper with both sides, as it is printed.
func (s *Service) document(ctx context.Context, tx *shared.Tx, p Paper) (invoice.Document, error) {
	d := p.document()
	b, err := business(ctx, tx)
	if err != nil {
		return d, err
	}
	seller, buyer := p.Seller, p.Buyer
	if seller == nil {
		now := s.seller(b)
		seller = &now
	}
	if buyer == nil {
		buyer = &Side{Name: p.PartyName}
		if p.Party != "" {
			if r, err := tx.Get(ctx, "parties", p.Party); err == nil {
				now, _, err := customer(r)
				if err != nil {
					return d, err
				}
				buyer = &now
			}
		}
	}
	d.Seller, d.Buyer, d.Note, d.Footer = seller.party(), buyer.party(), seller.Note, cmp.Or(p.Footer, b.Footer)
	d.Bank = invoice.Bank{Holder: seller.Name, IBAN: seller.IBAN, BIC: seller.BIC, Name: seller.Bank}
	for _, payment := range p.Payments { // A copy after a payment is the same paper.
		if p.File == nil && payment.On <= p.Issued {
			d.Paid += payment.Amount.Amount
		}
	}
	if seller.Logo != nil {
		content, file, err := tx.ReadFile(ctx, seller.Logo.File)
		if err == nil && strings.HasPrefix(file.Mime, "image/") {
			d.Seller.Logo = "data:" + file.Mime + ";base64," + base64.StdEncoding.EncodeToString(content)
		} else if err != nil && !errors.Is(err, shared.ErrNotFound) {
			return d, err
		}
	}
	if p.Of != "" && p.Kind == "credit" {
		if of, err := paper(ctx, tx, p.Of); err == nil && of.Number != "" {
			d.Of = &invoice.Reference{Number: of.Number, Issued: of.Issued}
		}
	}
	return d, nil
}

func (s Side) party() invoice.Party {
	p := invoice.Party{Name: s.Name, Person: s.Person, TaxID: s.TaxID, LocalTaxID: s.LocalTaxID, CompanyNumber: s.CompanyNumber, Court: s.Court, Email: s.Email, Phone: s.Phone, Website: s.Website, Colour: s.Colour, Reference: s.Reference}
	if a := s.Address; a != nil {
		p.Street, p.More, p.Postcode, p.City, p.Region, p.Country = a.Street, a.More, a.Postcode, a.City, a.Region, strings.ToUpper(a.Country)
	}
	return p
}

// Made are the files of an issued paper.
type Made struct {
	File     *shared.File `json:"file,omitempty"`
	EInvoice *shared.File `json:"einvoice,omitempty"`
	// Missing is what an e-invoice still needs.
	Missing []string `json:"missing,omitempty"`
}

// Files gives the PDF and the e-invoice of an issued paper. They are made once.
func (s *Service) Files(ctx context.Context, d *shared.Database, id string) (Made, error) {
	var p Paper
	var document invoice.Document
	author := shared.Author{Kind: "kami"}
	err := d.Update(ctx, author, func(tx *shared.Tx) error {
		var err error
		if p, err = paper(ctx, tx, id); err == nil && p.Issued != "" && ours(p.Kind) {
			document, err = s.document(ctx, tx, p)
		}
		return err
	})
	if err != nil {
		return Made{}, err
	}
	made := Made{File: p.File, EInvoice: p.EInvoice}
	if !ours(p.Kind) || p.From.outside() {
		return made, nil // It came with its file.
	}
	if p.Issued == "" {
		return made, shared.Refuse("issue it first. paper.page shows how a draft will look")
	}
	name := strings.NewReplacer("/", "-", `\`, "-").Replace(strings.TrimSpace(p.Number + " " + cmp.Or(document.Seller.Name, "")))
	if made.EInvoice == nil && (p.Kind == "invoice" || p.Kind == "credit") {
		electronic, err := invoice.Electronic(document)
		switch {
		case err == nil:
			file, err := d.SaveFile(ctx, name+".xml", electronic.Mime, bytes.NewReader(electronic.Data))
			if err != nil {
				return made, err
			}
			made.EInvoice = &file
		case errors.Is(err, invoice.ErrNoFormat):
		default:
			// The paper is valid without it in most countries, so the PDF is still made.
			if made.Missing = invoice.Missing(document); len(made.Missing) == 0 {
				made.Missing = []string{err.Error()}
			}
		}
	}
	if made.File == nil {
		if s.Print == nil {
			return made, errors.New("no browser is there to print with")
		}
		html, err := invoice.Page(document)
		if err != nil {
			return made, plainly(err)
		}
		content, err := s.Print(ctx, html)
		if err != nil {
			return made, err
		}
		file, err := d.SaveFile(ctx, name+".pdf", "application/pdf", bytes.NewReader(content))
		if err != nil {
			return made, err
		}
		made.File = &file
	}
	if made.File == p.File && made.EInvoice == p.EInvoice {
		return made, nil
	}
	err = d.Update(ctx, author, func(tx *shared.Tx) error {
		now, err := paper(ctx, tx, id)
		if err != nil {
			return err
		}
		// Somebody else may have made them meanwhile. The first ones stay.
		made.File, made.EInvoice = cmp.Or(now.File, made.File), cmp.Or(now.EInvoice, made.EInvoice)
		_, err = tx.Put(ctx, "papers", id, map[string]any{"file": made.File, "einvoice": made.EInvoice})
		return err
	})
	return made, err
}
