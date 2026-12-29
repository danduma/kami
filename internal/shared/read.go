package shared

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// ListOptions choose records. Where maps a field to a value, or to
// {eq, ne, gt, gte, lt, lte, in: [..], has: item of a list, set: true or false}. A field can be a path such as
// from.connection. An amount is compared by its cents.
type ListOptions struct {
	Where   map[string]any `json:"where,omitempty"`
	Search  string         `json:"q,omitempty"`
	OrderBy string         `json:"orderBy,omitempty"` // -field means descending.
	Limit   int            `json:"limit,omitempty"`
	Offset  int            `json:"offset,omitempty"`
	all     bool
}

const maxList = 1000

// Page is one part of a list. Total counts all that fit.
type Page struct {
	Records []Record `json:"records"`
	Total   int      `json:"total"`
}

var fieldPath = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+){0,2}$`)

func (d Definition) expression(field string) (string, error) {
	switch field {
	case "id":
		return "id", nil
	case "updatedAt":
		return "updated_at", nil
	}
	if !fieldPath.MatchString(field) {
		return "", invalid(d.Collection, "", field, "this is not the name of a field")
	}
	if f, known := d.field(field); known {
		return f.column(), nil
	}
	return "json_extract(value,'$." + field + "')", nil
}

var comparisons = map[string]string{"eq": "IS", "ne": "IS NOT", "gt": ">", "gte": ">=", "lt": "<", "lte": "<="}

// conditions gives the WHERE part. The collection stands in it as a text, so that SQLite
// uses the partial index of a sorted field.
func (d Definition) conditions(opts ListOptions) (string, []any, error) {
	query, args := "collection='"+d.Collection+"' AND deleted=0", []any{}
	fields := make([]string, 0, len(opts.Where))
	for name := range opts.Where {
		fields = append(fields, name)
	}
	slices.Sort(fields)
	for _, name := range fields {
		column, err := d.expression(name)
		if err != nil {
			return "", nil, err
		}
		parts, ok := opts.Where[name].(map[string]any)
		if !ok {
			parts = map[string]any{"eq": opts.Where[name]}
		}
		operators := make([]string, 0, len(parts))
		for operator := range parts {
			operators = append(operators, operator)
		}
		slices.Sort(operators)
		for _, operator := range operators {
			value := parts[operator]
			if yes, ok := value.(bool); ok && operator != "set" {
				value = 0
				if yes {
					value = 1
				}
			}
			switch operator {
			case "in":
				list, ok := value.([]any)
				if !ok {
					return "", nil, invalid(d.Collection, "", name, "in expects a list")
				}
				query += " AND " + column + " IN (" + strings.TrimSuffix(strings.Repeat("?,", len(list)), ",") + ")"
				args = append(args, list...)
			case "has":
				if !fieldPath.MatchString(name) {
					return "", nil, invalid(d.Collection, "", name, "this is not the name of a field")
				}
				query += " AND EXISTS(SELECT 1 FROM json_each(records.value,'$." + name + "') item WHERE item.value=?)"
				args = append(args, value)
			case "set":
				if value == true {
					query += " AND " + column + " IS NOT NULL"
				} else {
					query += " AND " + column + " IS NULL"
				}
			default:
				sign, known := comparisons[operator]
				if !known {
					return "", nil, invalid(d.Collection, "", name, "unknown comparison "+operator+". There are eq, ne, gt, gte, lt, lte, in, has and set")
				}
				if _, nested := value.(map[string]any); nested {
					return "", nil, invalid(d.Collection, "", name, "a comparison needs a plain value. An amount is compared by its cents")
				}
				query += " AND " + column + " " + sign + " ?"
				args = append(args, value)
			}
		}
	}
	return query, args, nil
}

// words turns what somebody types into a search for the beginnings of all its words.
func words(text string) string {
	parts := strings.FieldsFunc(text, func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r) && !unicode.IsMark(r)
	})
	for i, part := range parts {
		parts[i] = `"` + part + `"*`
	}
	return strings.Join(parts, " ")
}

func (d *Database) list(ctx context.Context, db querier, collection string, opts ListOptions) (int, []Record, error) {
	definition, there := d.definition(collection)
	if !there {
		return 0, nil, &Invalid{Code: ErrNotFound, Collection: collection, Reason: "there is no collection of this name"}
	}
	if opts.Limit < 0 || opts.Limit > maxList || opts.Offset < 0 {
		return 0, nil, invalid(collection, "", "", fmt.Sprintf("limit is at most %d", maxList))
	}
	if opts.Limit == 0 {
		opts.Limit = maxList
	}
	where, args, err := definition.conditions(opts)
	if err != nil {
		return 0, nil, err
	}
	if text := strings.TrimSpace(opts.Search); text != "" {
		found := 0
		query := words(text)
		if query != "" {
			err := db.QueryRowContext(ctx, "SELECT count(*) FROM (SELECT 1 FROM search CROSS JOIN records ON records.n=search.rowid WHERE search MATCH ? AND "+where+" LIMIT 1)", append([]any{query}, args...)...).Scan(&found)
			if err != nil {
				return 0, nil, err
			}
		}
		if found > 0 {
			where += " AND n IN (SELECT rowid FROM search WHERE search MATCH ?)"
			args = append(args, query)
		} else { // Part of a word, or a language without spaces.
			where += ` AND n IN (SELECT id FROM search_content WHERE c0 LIKE ? ESCAPE '\')`
			args = append(args, "%"+strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(text)+"%")
		}
	}
	page := []Record{}
	query := "SELECT n,collection,id,value,deleted,position,updated_at FROM records WHERE " + where
	order := " ORDER BY id"
	if opts.OrderBy != "" {
		name := strings.TrimPrefix(opts.OrderBy, "-")
		column, err := definition.expression(name)
		if err != nil {
			return 0, nil, err
		}
		if f, known := definition.field(name); known && f.Kind == "text" {
			column += " COLLATE NOCASE"
		}
		order = " ORDER BY " + column
		if name != opts.OrderBy {
			order += " DESC"
		}
		order += ",id"
	}
	total := 0
	limited := args
	if !opts.all {
		if err := db.QueryRowContext(ctx, "SELECT count(*) FROM records WHERE "+where, args...).Scan(&total); err != nil {
			return 0, nil, err
		}
		order += " LIMIT ? OFFSET ?"
		limited = append(slices.Clone(args), opts.Limit, opts.Offset)
	}
	rows, err := db.QueryContext(ctx, query+order, limited...)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		_, r, err := scan(rows)
		if err != nil {
			return 0, nil, err
		}
		page = append(page, r)
	}
	if opts.all {
		total = len(page)
	}
	return total, page, rows.Err()
}

func (d *Database) List(ctx context.Context, collection string, opts ListOptions) (Page, error) {
	opts.all = false
	total, found, err := d.list(ctx, d.db, collection, opts)
	return Page{Records: found, Total: total}, err
}

func (d *Database) Get(ctx context.Context, collection, id string) (Record, error) {
	_, r, err := scan(d.db.QueryRowContext(ctx, readSQL, collection, id))
	if err == nil && r.Deleted {
		err = ErrNotFound
	}
	return r, err
}

// Group is one line of a sum. Amounts in different currencies are never added together.
type Group struct {
	By       map[string]any `json:"by,omitempty"`
	Currency string         `json:"currency,omitempty"`
	Sum      float64        `json:"sum"`
	Count    int            `json:"count"`
}

// Sum adds up a field, or only counts without one, for each different value of by.
func (d *Database) Sum(ctx context.Context, collection, field string, by []string, opts ListOptions) ([]Group, error) {
	definition, there := d.definition(collection)
	if !there {
		return nil, &Invalid{Code: ErrNotFound, Collection: collection, Reason: "there is no collection of this name"}
	}
	where, args, err := definition.conditions(opts)
	if err != nil {
		return nil, err
	}
	sum, currency := "0", "''"
	if field != "" {
		f, known := definition.field(field)
		if !known || f.Many || f.Kind != "amount" && f.Kind != "number" {
			return nil, invalid(collection, "", field, "only a number or an amount can be added up")
		}
		sum = "COALESCE(SUM(" + f.column() + "),0)"
		if f.Kind == "amount" {
			currency = "COALESCE(json_extract(value,'$." + f.Name + ".currency'),'')"
		}
	}
	columns := make([]string, 0, len(by)+1)
	for _, name := range by {
		column, err := definition.expression(name)
		if err != nil {
			return nil, err
		}
		columns = append(columns, column)
	}
	group := strings.Join(append(slices.Clone(columns), currency), ",")
	rows, err := d.db.QueryContext(ctx, "SELECT "+group+","+sum+",count(*) FROM records WHERE "+where+" GROUP BY "+group+" ORDER BY "+group+" LIMIT 1000", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := []Group{}
	for rows.Next() {
		values, g := make([]any, len(by)), Group{}
		into := make([]any, 0, len(by)+3)
		for i := range values {
			into = append(into, &values[i])
		}
		if err := rows.Scan(append(into, &g.Currency, &g.Sum, &g.Count)...); err != nil {
			return nil, err
		}
		if len(by) > 0 {
			g.By = map[string]any{}
			for i, name := range by {
				g.By[name] = values[i]
			}
		}
		groups = append(groups, g)
	}
	return groups, rows.Err()
}

// Past is one earlier state of a record.
type Past struct {
	Position  int64           `json:"position"`
	Operation string          `json:"operation"`
	Command   string          `json:"command,omitempty"`
	Value     json.RawMessage `json:"value"`
	Author    Author          `json:"author"`
	At        string          `json:"at"`
}

// History of one record, the newest first.
func (d *Database) History(ctx context.Context, collection, id string) ([]Past, error) {
	rows, err := d.db.QueryContext(ctx, "SELECT position,operation,command,value,author,updated_at FROM changes WHERE collection=? AND id=? ORDER BY position DESC LIMIT 200", collection, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	all := []Past{}
	for rows.Next() {
		var past Past
		var value, author string
		if err := rows.Scan(&past.Position, &past.Operation, &past.Command, &value, &author, &past.At); err != nil {
			return nil, err
		}
		past.Value = json.RawMessage(value)
		if err := json.Unmarshal([]byte(author), &past.Author); err != nil {
			return nil, err
		}
		all = append(all, past)
	}
	return all, errors.Join(rows.Err())
}
