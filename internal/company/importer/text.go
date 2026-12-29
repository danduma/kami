// Package importer reads the files that banks, address books and other programs give out:
// statements, tables, contacts and e-invoices. It only reads. What becomes of them is for the
// commands of the company.
package importer

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/charmap"
	"golang.org/x/text/encoding/htmlindex"
	"golang.org/x/text/encoding/unicode"
)

// ErrUnknown says that a file is none of the kinds that are read here.
var ErrUnknown = errors.New("this is no bank statement that Kami knows. It reads CAMT.053, MT940, OFX, QIF and tables (CSV)")

// Text gives the content of a file in UTF-8, whatever its program wrote.
func Text(content []byte) string {
	if len(content) >= 2 && (content[0] == 0xff && content[1] == 0xfe || content[0] == 0xfe && content[1] == 0xff) {
		if text, err := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewDecoder().Bytes(content); err == nil {
			content = text
		}
	}
	content = bytes.TrimPrefix(content, []byte("\ufeff"))
	if !utf8.Valid(content) {
		if text, err := charmap.Windows1252.NewDecoder().Bytes(content); err == nil {
			content = text
		}
	}
	return strings.ReplaceAll(strings.ReplaceAll(string(content), "\r\n", "\n"), "\r", "\n")
}

// node is an XML element without its namespace, because every bank uses another version.
type node struct {
	name  string
	text  string
	attrs map[string]string
	in    []*node
}

func tree(content []byte) (*node, error) {
	decoder := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(content, []byte("\ufeff"))))
	decoder.CharsetReader = func(name string, in io.Reader) (io.Reader, error) {
		encoding, err := htmlindex.Get(name)
		if err != nil {
			return nil, err
		}
		return encoding.NewDecoder().Reader(in), nil
	}
	root := &node{}
	open := []*node{root}
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		at := open[len(open)-1]
		switch token := token.(type) {
		case xml.StartElement:
			if len(open) > 100 {
				return nil, errors.New("this file is nested too deeply")
			}
			one := &node{name: token.Name.Local, attrs: map[string]string{}}
			for _, a := range token.Attr {
				one.attrs[a.Name.Local] = a.Value
			}
			at.in = append(at.in, one)
			open = append(open, one)
		case xml.EndElement:
			at.text = strings.TrimSpace(at.text)
			open = open[:len(open)-1]
		case xml.CharData:
			at.text += string(token)
		}
	}
	return root, nil
}

// all finds the elements at a path such as Stmt/Ntry. "*" goes for any one name.
func (n *node) all(path string) []*node {
	at := []*node{n}
	for _, name := range strings.Split(path, "/") {
		var next []*node
		for _, one := range at {
			for _, child := range one.in {
				if name == "*" || child.name == name {
					next = append(next, child)
				}
			}
		}
		at = next
	}
	return at
}

func (n *node) one(path string) *node {
	if found := n.all(path); len(found) > 0 {
		return found[0]
	}
	return &node{}
}

// first gives the text of the first path that has one.
func (n *node) first(paths ...string) string {
	for _, path := range paths {
		for _, one := range n.all(path) {
			if one.text != "" {
				return one.text
			}
		}
	}
	return ""
}

// under finds elements of a name at any depth.
func (n *node) under(name string) []*node {
	var found []*node
	for _, child := range n.in {
		if child.name == name {
			found = append(found, child)
		}
		found = append(found, child.under(name)...)
	}
	return found
}

// digits after the point of a currency.
func digits(currency string) int {
	switch strings.ToUpper(currency) {
	case "JPY", "KRW", "VND", "CLP", "ISK", "XAF", "XOF", "XPF", "PYG", "UGX", "RWF", "KMF", "GNF", "DJF", "BIF", "VUV":
		return 0
	case "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND":
		return 3
	}
	return 2
}

// Cents reads an amount as people and programs write it: 1.234,56 or 1,234.56 or (12.00) or
// 12,00- or 1'234.50 €. comma says that the decimals come after a comma, where it is not clear.
func Cents(text, currency string, comma bool) (int64, bool) {
	negative := false
	var kept strings.Builder
	for _, r := range text {
		switch {
		case r >= '0' && r <= '9' || r == '.' || r == ',':
			kept.WriteRune(r)
		case r == '-' || r == '−' || r == '(':
			negative = true
		}
	}
	number := strings.Trim(kept.String(), ".,")
	if number == "" {
		return 0, false
	}
	point, last := strings.LastIndexAny(number, ".,"), digits(currency)
	whole, part := number, ""
	if point >= 0 {
		after := number[point+1:]
		mark := number[point : point+1]
		other := "."
		if mark == "." {
			other = ","
		}
		switch {
		case strings.Count(number, mark) > 1: // 1.234.567
		case strings.Contains(number, other), len(after) != 3 || last == 3:
			whole, part = number[:point], after
		case (mark == ",") == comma: // 1,234 alone: the rest of the file knows.
			whole, part = number[:point], after
		}
	}
	whole = strings.NewReplacer(".", "", ",", "").Replace(whole)
	round := false
	if len(part) > last {
		round = part[last] >= '5'
		part = part[:last]
	}
	part += strings.Repeat("0", last-len(part))
	n, err := strconv.ParseInt(whole+part, 10, 64)
	if err != nil {
		return 0, false
	}
	if round {
		n++
	}
	if negative {
		n = -n
	}
	return n, true
}

// commas says whether a column of amounts has its decimals after a comma.
func commas(values []string) bool {
	comma, point := 0, 0
	for _, v := range values {
		at := strings.LastIndexAny(v, ".,")
		if at < 0 {
			continue
		}
		after := strings.IndexFunc(v[at+1:]+" ", func(r rune) bool { return r < '0' || r > '9' })
		if after == 3 {
			continue
		}
		if v[at] == ',' {
			comma++
		} else {
			point++
		}
	}
	return comma > point
}

// dateForms are tried in this order. Those with the day and those with the month first are both
// tried on the whole column.
var dateForms = []string{"2006-01-02", "20060102", "2006/01/02", "2006.01.02", "02.01.2006", "02.01.06", "2.1.2006", "2.1.06", "02/01/2006", "2/1/2006", "02/01/06", "2/1/06", "01/02/2006", "1/2/2006", "01/02/06", "1/2/06", "02-01-2006", "01-02-2006",
	"2 Jan 2006", "02 Jan 2006", "2-Jan-2006", "02-Jan-06", "Jan 2, 2006", "January 2, 2006", "2 January 2006", "2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02 15:04", "02.01.2006 15:04", "02.01.2006 15:04:05", "02/01/2006 15:04", "02/01/2006 15:04:05", "01/02/2006 15:04", "2006年1月2日", "2006. 1. 2.", "2006. 1. 2"}

// Dates finds how a column writes its dates. unsure says that the day and the month could be
// the other way round.
func Dates(values []string) (form string, unsure bool) {
	var fits []string
	for _, form := range dateForms {
		n := 0
		if !slices.ContainsFunc(values, func(v string) bool {
			v = strings.TrimSpace(v)
			if v == "" {
				return false
			}
			n++
			_, ok := Date(v, form)
			return !ok
		}) && n > 0 {
			fits = append(fits, form)
		}
	}
	if len(fits) == 0 {
		return "", false
	}
	for _, other := range fits[1:] {
		for _, v := range values {
			a, _ := Date(v, fits[0])
			b, _ := Date(v, other)
			unsure = unsure || a != b
		}
	}
	return fits[0], unsure
}

// Date reads a day.
func Date(text, form string) (string, bool) {
	text = strings.TrimSpace(text)
	at, err := time.Parse(form, text)
	if err != nil {
		if strings.HasPrefix(form, "2006-01-02") && len(text) > 10 { // With a zone or parts of a second.
			at, err = time.Parse(time.DateOnly, text[:10])
		}
		if err != nil {
			return "", false
		}
	}
	if at.Year() < 1970 || at.Year() > 2100 {
		return "", false
	}
	return at.Format(time.DateOnly), true
}

func squeeze(parts ...string) string {
	return strings.Join(strings.Fields(strings.Join(parts, " ")), " ")
}
