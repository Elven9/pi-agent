package sessionparser

import (
	"strings"
	"testing"
)

// Resident subagents (pi-agent design 2026-12-tidal-badger) are recorded with their own entry
// types, which this package does not read: a session with them parses as before.
func TestResidentEntriesLeaveTheSessionReadableAndTheTasksUnchanged(t *testing.T) {
	s, err := ParseFile("testdata/residents.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	agents, err := s.Subagents()
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, a := range agents {
		got = append(got, a.ID)
	}
	// a2 is a resident: not a task, so not a Subagent.
	if strings.Join(got, ",") != "a1,a3" {
		t.Fatalf("agents = %v", got)
	}
	if r := agents[0].Result; r == nil || r.Status != SubagentOK || r.EntryID != "r1" {
		t.Errorf("a1.Result = %+v", r)
	}
	if agents[1].Result != nil {
		t.Errorf("a3.Result = %+v", agents[1].Result)
	}
}

func TestResidentEntriesDoNotBreakTheOtherReaders(t *testing.T) {
	s, err := ParseFile("testdata/residents.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	msgs, err := s.Messages()
	if err != nil {
		t.Fatal(err)
	}
	var resident *Message
	for i := range msgs {
		if msgs[i].EntryID == "m21" {
			resident = &msgs[i]
		}
	}
	if resident == nil || resident.EntryType != TypeCustomMessage || resident.Custom.CustomType != "subagent-message" {
		t.Errorf("subagent-message = %+v", resident)
	}
	for name, read := range map[string]func() error{
		"Metadata":            func() error { _, err := s.Metadata(); return err },
		"ToolCalls":           func() error { _, err := s.ToolCalls(); return err },
		"UsageRecords":        func() error { _, err := s.UsageRecords(); return err },
		"UsageTotals":         func() error { _, err := s.UsageTotals(); return err },
		"Metrics":             func() error { _, err := s.Metrics(); return err },
		"Skills":              func() error { _, err := s.Skills(); return err },
		"ProjectInstructions": func() error { _, err := s.ProjectInstructions(); return err },
	} {
		if err := read(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
