package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"sort"
	"testing"
)

// flatHash is the fingerprint of a song that tools/make-ops-fixture.ts writes: keys sorted, notes sorted by id.
func flatHash(t *testing.T, s obj) string {
	c := clone(s).(obj)
	if len(list(c["marks"])) == 0 {
		delete(c, "marks")
	}
	eachObj(c["patterns"], func(p obj) {
		for _, l := range p["notes"].(obj) {
			n := l.([]any)
			sort.Slice(n, func(i, j int) bool { return idOf(n[i]) < idOf(n[j]) })
		}
	})
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	if err := e.Encode(c); err != nil {
		t.Fatal(err)
	}
	h := sha256.Sum256(bytes.TrimSpace(b.Bytes()))
	return hex.EncodeToString(h[:])[:16]
}

type opsCase struct {
	Song obj
	Then [][2]json.RawMessage
}

func opsCases(t *testing.T) []opsCase {
	raw, err := os.ReadFile("../engine/fixtures/ops.json")
	if err != nil {
		t.Fatal(err)
	}
	var cs []opsCase
	if err := json.Unmarshal(raw, &cs); err != nil {
		t.Fatal(err)
	}
	return cs
}

func TestOpsAgree(t *testing.T) {
	n := 0
	for i, c := range opsCases(t) {
		for j, x := range c.Then {
			var steps []Step
			var want string
			if err := json.Unmarshal(x[0], &steps); err != nil {
				t.Fatal(err)
			}
			_ = json.Unmarshal(x[1], &want)
			for _, s := range steps {
				applyStep(c.Song, s)
			}
			if got := flatHash(t, c.Song); got != want {
				t.Fatalf("song %d, change %d: %s, want %s\n%s", i, j, got, want, x[0])
			}
			n++
		}
	}
	if n < 1000 {
		t.Fatalf("only %d changes", n)
	}
	t.Logf("%d changes give the same songs as in the browser", n)
}
