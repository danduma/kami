package shared

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"kami/harness/clock"

	"github.com/google/uuid"
)

// Mutation is one ordinary change. put makes a record that is missing, patch needs one that
// is there; both change only the fields they name, and null takes a field out. A deleted id
// is not used again.
type Mutation struct {
	ChangeID   string          `json:"changeId"`
	Operation  string          `json:"operation"`
	Collection string          `json:"collection"`
	ID         string          `json:"id,omitempty"`
	Value      json.RawMessage `json:"value,omitempty"`
}

type Result struct {
	ChangeID string `json:"changeId"`
	Record   Record `json:"record"`
	Replayed bool   `json:"replayed,omitempty"`
}

// Command does what an ordinary change may not, in one transaction.
type Command struct {
	Name  string `json:"name"`
	About string `json:"about"`
	Input string `json:"input"` // How the input looks, as an example.
	Reads bool   `json:"reads,omitempty"`
	// Ask gives the title and the text of the card that an agent needs before it runs this. Nil
	// needs none. The owner's own tap in an App is the word already.
	Ask func(ctx context.Context, tx *Tx, input json.RawMessage) (title, detail string, err error) `json:"-"`
	Run func(ctx context.Context, tx *Tx, input json.RawMessage) (any, error)                      `json:"-"`
	// Work is for what takes longer than a transaction may or keeps files, instead of Run. It
	// makes its changes with Update or Run, and has to be safe to repeat.
	Work func(ctx context.Context, d *Database, author Author, input json.RawMessage) (any, error) `json:"-"`
}

// Register adds commands to a database, before it is used.
func (s *Store) Register(database string, commands ...Command) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.commands[database] == nil {
		s.commands[database] = map[string]Command{}
	}
	for _, command := range commands {
		s.commands[database][command.Name] = command
	}
}

func (d *Database) Commands() []Command {
	d.store.mu.Lock()
	defer d.store.mu.Unlock()
	all := []Command{}
	for _, command := range d.store.commands[d.Name] {
		all = append(all, command)
	}
	slices.SortFunc(all, func(a, b Command) int { return strings.Compare(a.Name, b.Name) })
	return all
}

// Tx is one transaction. Commands get one that may write everything.
type Tx struct {
	*Database
	sql      *sql.Tx
	author   Author
	trusted  bool // A command, or Kami's own update.
	command  string
	defined  map[string]Definition // Set while definitions change.
	touched  map[string]bool
	position int64
}

func (tx *Tx) Author() Author { return tx.author }

func (tx *Tx) definition(name string) (Definition, bool) {
	if tx.defined != nil {
		definition, there := tx.defined[name]
		return definition, there
	}
	return tx.Database.definition(name)
}

func (tx *Tx) saveDefinition(ctx context.Context, layer string, definition Definition) error {
	raw, err := json.Marshal(definition)
	if err == nil {
		_, err = tx.sql.ExecContext(ctx, "INSERT INTO definitions(collection,layer,definition) VALUES(?,?,?) ON CONFLICT(collection,layer) DO UPDATE SET definition=excluded.definition", definition.Collection, layer, string(raw))
	}
	return err
}

func (tx *Tx) reload(ctx context.Context) error {
	layers, err := tx.layers(ctx, tx.sql)
	if err != nil {
		return err
	}
	tx.defined = map[string]Definition{}
	for name, both := range layers {
		tx.defined[name] = over(both[0], both[1])
	}
	return nil
}

// derive makes the view, the indexes and the searched words of a collection.
func (tx *Tx) derive(ctx context.Context, definition Definition) error {
	name := definition.Collection
	columns := []string{"id"}
	for _, f := range definition.Fields {
		columns = append(columns, f.column()+` AS "`+f.Name+`"`)
		if f.Kind == "amount" && !f.Many {
			columns = append(columns, "json_extract(value,'$."+f.Name+".currency') AS \""+f.Name+"_currency\"")
		}
		if f.Sort && !f.Many {
			if _, err := tx.sql.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS "sort_`+name+"_"+f.Name+`" ON records(`+f.column()+`,id) WHERE collection='`+name+`' AND deleted=0`); err != nil {
				return err
			}
		}
	}
	columns = append(columns, `json_extract(value,'$.extra') AS extra`, `json_extract(value,'$.from.connection') AS from_connection`, "value", "updated_at")
	statements := []string{
		`DROP VIEW IF EXISTS "` + name + `"`,
		`CREATE VIEW "` + name + `" AS SELECT ` + strings.Join(columns, ",") + ` FROM records WHERE collection='` + name + `' AND deleted=0`,
	}
	for _, statement := range statements {
		if _, err := tx.sql.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	// The words only change with the fields that are searched.
	var searched []string
	for _, f := range definition.Fields {
		if f.Search {
			searched = append(searched, f.Name)
		}
	}
	key, want := "search:"+name, strings.Join(searched, ",")
	var is string
	if err := tx.sql.QueryRowContext(ctx, "SELECT value FROM meta WHERE name=?", key).Scan(&is); err == nil && is == want {
		return nil
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	rows, err := tx.sql.QueryContext(ctx, "SELECT n,value FROM records WHERE collection=? AND deleted=0", name)
	if err != nil {
		return err
	}
	type row struct {
		n     int64
		value string
	}
	var all []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.n, &r.value); err != nil {
			rows.Close()
			return err
		}
		all = append(all, r)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, r := range all {
		if err := tx.index(ctx, r.n, definition, json.RawMessage(r.value), false); err != nil {
			return err
		}
	}
	_, err = tx.sql.ExecContext(ctx, "INSERT INTO meta(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", key, want)
	return err
}

func (tx *Tx) index(ctx context.Context, n int64, definition Definition, value json.RawMessage, deleted bool) error {
	if _, err := tx.sql.ExecContext(ctx, "DELETE FROM search WHERE rowid=?", n); err != nil || deleted {
		return err
	}
	words := searchWords(definition, value)
	if words == "" {
		return nil
	}
	_, err := tx.sql.ExecContext(ctx, "INSERT INTO search(rowid,words) VALUES(?,?)", n, words)
	return err
}

func searchWords(definition Definition, value json.RawMessage) string {
	var fields map[string]json.RawMessage
	_ = json.Unmarshal(value, &fields)
	var words []string
	var add func(v any)
	add = func(v any) {
		switch v := v.(type) {
		case string:
			words = append(words, v)
		case []any:
			for _, item := range v {
				add(item)
			}
		case map[string]any:
			keys := make([]string, 0, len(v))
			for key := range v {
				keys = append(keys, key)
			}
			slices.Sort(keys)
			for _, key := range keys {
				add(v[key])
			}
		}
	}
	for _, f := range definition.Fields {
		var v any
		if f.Search && json.Unmarshal(fields[f.Name], &v) == nil {
			add(v)
		}
	}
	return strings.Join(words, "\n")
}

const readSQL = "SELECT n,collection,id,value,deleted,position,updated_at FROM records WHERE collection=? AND id=?"

func scan(row interface{ Scan(...any) error }) (int64, Record, error) {
	var n int64
	var r Record
	var value string
	err := row.Scan(&n, &r.Collection, &r.ID, &value, &r.Deleted, &r.Position, &r.UpdatedAt)
	r.Value = json.RawMessage(value)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return n, r, err
}

// Get reads a record that is there.
func (tx *Tx) Get(ctx context.Context, collection, id string) (Record, error) {
	_, r, err := scan(tx.sql.QueryRowContext(ctx, readSQL, collection, id))
	if err == nil && r.Deleted {
		err = ErrNotFound
	}
	return r, err
}

// Origins gives the ids here of what came from a connected account, by its number there.
func (tx *Tx) Origins(ctx context.Context, collection, connection string) (map[string]string, error) {
	rows, err := tx.sql.QueryContext(ctx, `SELECT json_extract(value,'$.from.id'),id,0 FROM records WHERE collection=?1 AND deleted=0 AND json_extract(value,'$.from.connection')=?2 AND json_extract(value,'$.from.left') IS NULL
		UNION ALL SELECT json_extract(k.value,'$.id'),r.id,1 FROM records r, json_each(r.value,'$.known') k WHERE r.collection=?1 AND r.deleted=0 AND json_extract(k.value,'$.connection')=?2 ORDER BY 3 DESC`, collection, connection)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	found := map[string]string{}
	for rows.Next() {
		var number, id string
		var known int
		if err := rows.Scan(&number, &id, &known); err != nil {
			return nil, err
		}
		found[number] = id
	}
	return found, rows.Err()
}

// Definition is the one of a collection, with the owner's fields.
func (tx *Tx) Definition(name string) (Definition, bool) { return tx.definition(name) }

// Put is for commands: it changes the fields that v names, also of a record that is locked.
func (tx *Tx) Put(ctx context.Context, collection, id string, v any) (Record, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return Record{}, err
	}
	made, err := tx.apply(ctx, Mutation{ChangeID: uuid.NewString(), Operation: "put", Collection: collection, ID: id, Value: raw})
	return made.Record, err
}

func (tx *Tx) Delete(ctx context.Context, collection, id string) error {
	_, err := tx.apply(ctx, Mutation{ChangeID: uuid.NewString(), Operation: "delete", Collection: collection, ID: id})
	return err
}

// All lists records without a limit, for commands that add up.
func (tx *Tx) All(ctx context.Context, collection string, where map[string]any) ([]Record, error) {
	_, found, err := tx.list(ctx, tx.sql, collection, ListOptions{Where: where, all: true})
	return found, err
}

func (tx *Tx) apply(ctx context.Context, m Mutation) (Result, error) {
	bad := func(field, why string) (Result, error) {
		return Result{}, invalid(m.Collection, m.ID, field, why)
	}
	if m.ChangeID == "" || len(m.ChangeID) > 200 || len(m.ID) > 200 || strings.ContainsRune(m.ID, 0) {
		return bad("", "a change needs a changeId")
	}
	definition, there := tx.definition(m.Collection)
	if !there {
		names := []string{}
		for _, is := range tx.Definitions() {
			names = append(names, is.Collection)
		}
		return bad("", "there is no collection of this name. There are: "+strings.Join(names, ", "))
	}
	var fields map[string]json.RawMessage
	switch m.Operation {
	case "put", "patch":
		if len(m.Value) > MaxRecordBytes {
			return Result{}, ErrTooLarge
		}
		if json.Unmarshal(m.Value, &fields) != nil || fields == nil {
			return bad("", "value is an object with the fields")
		}
		if m.Operation == "patch" && m.ID == "" {
			return bad("", "patch needs the id of the record")
		}
	case "delete":
		if m.ID == "" {
			return bad("", "delete needs the id of the record")
		}
	default:
		return bad("", "the operation is put, patch or delete")
	}
	canonical, err := json.Marshal([]any{m.Operation, m.Collection, m.ID, fields})
	if err != nil {
		return Result{}, err
	}
	sum := sha256.Sum256(canonical)
	request := hex.EncodeToString(sum[:])
	var before, id string
	switch err := tx.sql.QueryRowContext(ctx, "SELECT request,id FROM changes WHERE change_id=?", m.ChangeID).Scan(&before, &id); {
	case err == nil && before != request:
		return Result{}, ErrChangeConflict
	case err == nil:
		_, r, err := scan(tx.sql.QueryRowContext(ctx, readSQL, m.Collection, id))
		return Result{ChangeID: m.ChangeID, Record: r, Replayed: true}, err
	case !errors.Is(err, sql.ErrNoRows):
		return Result{}, err
	}
	if m.ID == "" {
		m.ID = uuid.NewString()
	}
	n, r, err := scan(tx.sql.QueryRowContext(ctx, readSQL, m.Collection, m.ID))
	isNew := errors.Is(err, ErrNotFound)
	if err != nil && !isNew {
		return Result{}, err
	}
	if isNew {
		if m.Operation != "put" {
			return Result{}, &Invalid{Code: ErrNotFound, Collection: m.Collection, ID: m.ID, Reason: "there is no such record"}
		}
		r = Record{Collection: m.Collection, ID: m.ID, Value: json.RawMessage(`{}`)}
	}
	if r.Deleted && !(tx.trusted && tx.author.Kind == "plugin" && m.Operation == "put") {
		return Result{ChangeID: m.ChangeID, Record: r}, nil // Deletion wins, unless another program has it again.
	}
	back := r.Deleted
	r.Deleted = false
	var value map[string]json.RawMessage
	if err := json.Unmarshal(r.Value, &value); err != nil {
		return Result{}, err
	}
	if !tx.trusted {
		if err := definition.guards(m, value, fields); err != nil {
			return Result{}, err
		}
	}
	if m.Operation == "delete" {
		r.Deleted, value = true, map[string]json.RawMessage{}
	} else {
		if err := definition.merge(m, value, fields); err != nil {
			return Result{}, err
		}
		if !isNew && !back && same(value, r.Value) {
			return Result{ChangeID: m.ChangeID, Record: r}, nil // Nothing is different, so there is nothing to keep.
		}
	}
	if r.Value, err = json.Marshal(value); err != nil {
		return Result{}, err
	}
	if len(r.Value) > MaxRecordBytes {
		return Result{}, ErrTooLarge
	}
	author, err := json.Marshal(tx.author)
	if err != nil {
		return Result{}, err
	}
	r.UpdatedAt = now()
	saved, err := tx.sql.ExecContext(ctx, "INSERT INTO changes(change_id,request,collection,id,operation,value,author,command,outside,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
		m.ChangeID, request, m.Collection, m.ID, m.Operation, string(r.Value), string(author), tx.command, tx.author.Kind == "plugin", r.UpdatedAt)
	if err != nil {
		return Result{}, err
	}
	if r.Position, err = saved.LastInsertId(); err != nil {
		return Result{}, err
	}
	if isNew {
		saved, err = tx.sql.ExecContext(ctx, "INSERT INTO records(collection,id,value,deleted,position,updated_at) VALUES(?,?,?,?,?,?)", m.Collection, m.ID, string(r.Value), r.Deleted, r.Position, r.UpdatedAt)
		if err == nil {
			n, err = saved.LastInsertId()
		}
	} else {
		_, err = tx.sql.ExecContext(ctx, "UPDATE records SET value=?,deleted=?,position=?,updated_at=? WHERE n=?", string(r.Value), r.Deleted, r.Position, r.UpdatedAt, n)
	}
	if err != nil {
		return Result{}, err
	}
	if err := tx.index(ctx, n, definition, r.Value, r.Deleted); err != nil {
		return Result{}, err
	}
	tx.touched[m.Collection], tx.position = true, r.Position
	return Result{ChangeID: m.ChangeID, Record: r}, nil
}

func same(value map[string]json.RawMessage, before json.RawMessage) bool {
	next, err := json.Marshal(value)
	return err == nil && string(next) == string(before)
}

// guards keeps ordinary changes away from what only commands write.
func (d Definition) guards(m Mutation, value, fields map[string]json.RawMessage) error {
	locked := func(field, why string) error {
		return &Invalid{Code: ErrLocked, Collection: m.Collection, ID: m.ID, Field: field, Reason: why}
	}
	if slices.Contains(d.Commands, "*") {
		return locked("", "only a command changes these records")
	}
	for name, v := range fields {
		if slices.Contains(d.Commands, name) && string(v) != string(value[name]) && !(isNull(v) && isNull(value[name])) {
			return locked(name, "only a command changes this")
		}
	}
	if err := foreign(m, value, fields); err != nil {
		return err
	}
	if d.Locked == "" || isNull(value[d.Locked]) {
		return nil
	}
	if m.Operation == "delete" {
		return locked("", "this is fixed and cannot be deleted. Cancel it instead")
	}
	for name, v := range fields {
		if !slices.Contains(d.Open, name) && string(v) != string(value[name]) {
			return locked(name, "this is fixed since it was issued")
		}
	}
	return nil
}

// foreign keeps what another program says as it is there. Everything else can be added here.
func foreign(m Mutation, value, fields map[string]json.RawMessage) error {
	var from struct {
		Fields []string `json:"fields"`
		Left   string   `json:"left"`
	}
	if json.Unmarshal(value["from"], &from) != nil || len(from.Fields) == 0 || from.Left != "" {
		return nil
	}
	locked := func(field string) error {
		return &Invalid{Code: ErrLocked, Collection: m.Collection, ID: m.ID, Field: field, Reason: "this comes from another program and is changed there, with the actions of its connected account"}
	}
	if m.Operation == "delete" {
		return locked("")
	}
	for name, v := range fields {
		if (name == "from" || slices.Contains(from.Fields, name)) && string(v) != string(value[name]) && !(isNull(v) && isNull(value[name])) {
			return locked(name)
		}
	}
	return nil
}

// merge puts the fields into value. What the definition does not know goes into extra.
func (d Definition) merge(m Mutation, value, fields map[string]json.RawMessage) error {
	extra := map[string]json.RawMessage{}
	_ = json.Unmarshal(value["extra"], &extra)
	if extra == nil {
		extra = map[string]json.RawMessage{}
	}
	set := func(into map[string]json.RawMessage, name string, v json.RawMessage) {
		if isNull(v) {
			delete(into, name)
		} else {
			into[name] = v
		}
	}
	if given, there := fields["extra"]; there {
		var more map[string]json.RawMessage
		if json.Unmarshal(given, &more) != nil {
			return invalid(m.Collection, m.ID, "extra", "expects an object")
		}
		for name, v := range more {
			set(extra, name, v)
		}
	}
	for name, v := range fields {
		if name == "extra" {
			continue
		}
		f, known := d.field(name)
		if origin, is := origins[name]; is {
			f, known = origin, true
		}
		if !known {
			set(extra, name, v)
			continue
		}
		if !isNull(v) {
			if why := f.fits(v); why != "" {
				return invalid(m.Collection, m.ID, name, why)
			}
			delete(extra, name) // It became a field.
		}
		set(value, name, v)
	}
	for _, f := range d.Fields {
		if f.Needed && !f.Hidden && isNull(value[f.Name]) {
			return invalid(m.Collection, m.ID, f.Name, "is missing")
		}
	}
	if len(extra) == 0 {
		delete(value, "extra")
		return nil
	}
	raw, err := json.Marshal(extra)
	value["extra"] = raw
	return err
}

// Write saves ordinary changes, all or none.
func (d *Database) Write(ctx context.Context, author Author, changes []Mutation) ([]Result, error) {
	results := make([]Result, 0, len(changes))
	err := d.transact(ctx, author, "", false, func(tx *Tx) error {
		for _, m := range changes {
			result, err := tx.apply(ctx, m)
			if err != nil {
				return err
			}
			results = append(results, result)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return results, nil
}

// Update is for the Host's own services, such as the copy of an outside system. It may write
// what is locked.
func (d *Database) Update(ctx context.Context, author Author, change func(*Tx) error) error {
	return d.transact(ctx, author, "", true, change)
}

func (d *Database) transact(ctx context.Context, author Author, command string, trusted bool, change func(*Tx) error) error {
	d.write.Lock()
	defer d.write.Unlock()
	raw, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer raw.Rollback()
	tx := &Tx{Database: d, sql: raw, author: author, trusted: trusted, command: command, touched: map[string]bool{}}
	if err := change(tx); err != nil {
		return storageError(err)
	}
	if clock.Now().Sub(d.pruned) > 24*60*60*1e9 {
		before := clock.Now().Add(-OutsideHistory).UTC().Format("2006-01-02T15:04:05.000000Z")
		if _, err := raw.ExecContext(ctx, "DELETE FROM changes WHERE outside=1 AND updated_at<?", before); err != nil {
			return err
		}
		d.pruned = clock.Now()
	}
	if err := raw.Commit(); err != nil {
		return storageError(err)
	}
	if len(tx.touched) > 0 {
		change := Change{Name: d.Name, Position: tx.position}
		for name := range tx.touched {
			change.Collections = append(change.Collections, name)
		}
		slices.Sort(change.Collections)
		d.announce(change)
	}
	return nil
}

// Run carries out a command. With the same once it happens only once, and gives the first
// answer again.
func (d *Database) Run(ctx context.Context, author Author, once, name string, input json.RawMessage) (json.RawMessage, error) {
	d.store.mu.Lock()
	command, there := d.store.commands[d.Name][name]
	d.store.mu.Unlock()
	if !there {
		return nil, ErrUnknownCommand
	}
	if len(input) == 0 {
		input = json.RawMessage(`{}`)
	}
	if command.Work != nil {
		answer, err := command.Work(ctx, d, author, input)
		if err != nil {
			return nil, err
		}
		return json.Marshal(answer)
	}
	sum := sha256.Sum256(input)
	request := hex.EncodeToString(sum[:])
	var output json.RawMessage
	err := d.transact(ctx, author, name, true, func(tx *Tx) error {
		if once != "" && !command.Reads {
			var before, was, answer string
			err := tx.sql.QueryRowContext(ctx, "SELECT command,input,output FROM runs WHERE id=?", once).Scan(&before, &was, &answer)
			if err == nil {
				if before != name || was != request {
					return ErrChangeConflict
				}
				output = json.RawMessage(answer)
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		answer, err := command.Run(ctx, tx, input)
		if err != nil {
			return err
		}
		if output, err = json.Marshal(answer); err != nil || once == "" || command.Reads {
			return err
		}
		_, err = tx.sql.ExecContext(ctx, "INSERT INTO runs(id,command,input,output,at) VALUES(?,?,?,?,?)", once, name, request, string(output), now())
		return err
	})
	return output, err
}

// Ask gives the card that an agent needs before it runs a command, or an empty title.
func (d *Database) Ask(ctx context.Context, name string, input json.RawMessage) (title, detail string, err error) {
	d.store.mu.Lock()
	command, there := d.store.commands[d.Name][name]
	d.store.mu.Unlock()
	if !there {
		return "", "", ErrUnknownCommand
	}
	if command.Ask == nil {
		return "", "", nil
	}
	if len(input) == 0 {
		input = json.RawMessage(`{}`)
	}
	err = d.transact(ctx, Author{Kind: "kami"}, name, true, func(tx *Tx) error {
		title, detail, err = command.Ask(ctx, tx, input)
		return err
	})
	return title, detail, err
}

// Decode reads the input of a command, and refuses what it does not know.
func Decode(input json.RawMessage, into any) error {
	decoder := json.NewDecoder(strings.NewReader(string(input)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		return Refuse("the input does not fit: %s", regexp.MustCompile(`^json: `).ReplaceAllString(err.Error(), ""))
	}
	return nil
}
