package sessionparser

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

func TestMessagesReadsEveryRoleOnTheBranch(t *testing.T) {
	s := parseLines(t,
		`{"type":"message","id":"u1","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"hi"}}`,
		`{"type":"message","id":"x1","parentId":"u1","timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"abandoned"}}`,
		`{"type":"branch_summary","id":"b1","parentId":"u1","timestamp":"2026-11-16T06:46:37Z","fromId":"x1","summary":"tried x","fromHook":true,"usage":{"input":1,"output":2,"cacheRead":0,"cacheWrite":0,"totalTokens":3,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0.5}}}`,
		`{"type":"message","id":"s1","parentId":"b1","timestamp":"2026-11-16T06:46:37Z","message":{"role":"system","sections":{"skills":"x"}}}`,
		`{"type":"message","id":"a1","parentId":"s1","timestamp":"2026-11-16T06:46:38Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":"ok"},{"type":"toolCall","id":"c1","name":"read","arguments":{}}]}}`,
		`{"type":"message","id":"r1","parentId":"a1","timestamp":"2026-11-16T06:46:38Z","message":{"role":"toolResult","toolCallId":"c1","toolName":"read","isError":false,"content":[{"type":"text","text":"file"},{"type":"image","mimeType":"image/png","data":"AA=="}]}}`,
		`{"type":"message","id":"h1","parentId":"r1","timestamp":"2026-11-16T06:46:39Z","message":{"role":"bashExecution","command":"ls","output":"a\n","exitCode":0,"cancelled":false,"truncated":true,"fullOutputPath":"/tmp/o","excludeFromContext":true,"timestamp":1}}`,
		`{"type":"custom_message","customType":"subagent-result","id":"cm1","parentId":"h1","timestamp":"2026-11-16T06:46:40Z","content":[{"type":"text","text":"done"}],"display":true,"details":{"agentId":"a1"}}`,
		`{"type":"compaction","id":"k1","parentId":"cm1","timestamp":"2026-11-16T06:46:41Z","summary":"so far","firstKeptEntryId":"h1","tokensBefore":900}`,
		`{"type":"message","id":"m1","parentId":"k1","timestamp":"2026-11-16T06:46:42Z","message":{"role":"custom","customType":"note","content":"c","display":false}}`,
		`{"type":"message","id":"m2","parentId":"m1","timestamp":"2026-11-16T06:46:42Z","message":{"role":"branchSummary","summary":"bs","fromId":null}}`,
		`{"type":"message","id":"m3","parentId":"m2","timestamp":"2026-11-16T06:46:42Z","message":{"role":"compactionSummary","summary":"cs","tokensBefore":5}}`,
		`{"type":"message","id":"m4","parentId":"m3","timestamp":"2026-11-16T06:46:42Z","message":{"role":"future"}}`,
		`{"type":"thinking_level_change","id":"t1","parentId":"m4","timestamp":"2026-11-16T06:46:43Z","thinkingLevel":"high"}`,
	)
	msgs, err := s.Messages()
	if err != nil {
		t.Fatal(err)
	}
	var roles []string
	for _, m := range msgs {
		roles = append(roles, m.EntryID+":"+m.Role)
	}
	want := []string{"u1:user", "b1:branchSummary", "s1:system", "a1:assistant", "r1:toolResult", "h1:bashExecution",
		"cm1:custom", "k1:compactionSummary", "m1:custom", "m2:branchSummary", "m3:compactionSummary", "m4:future"}
	if !reflect.DeepEqual(roles, want) {
		t.Fatalf("messages = %v, want %v", roles, want)
	}
	byID := map[string]Message{}
	for _, m := range msgs {
		byID[m.EntryID] = m
	}
	if got := byID["u1"].Text(); got != "hi" {
		t.Errorf("user text = %q", got)
	}
	if a := byID["a1"]; len(a.Content) != 1 || a.Text() != "ok" {
		t.Errorf("assistant content = %+v", a.Content)
	}
	if r := byID["r1"]; r.ToolCallID != "c1" || len(r.Content) != 2 || r.Content[1].Type != "image" {
		t.Errorf("toolResult = %+v", r)
	}
	wantBash := &BashExecution{Command: "ls", Output: "a\n", ExitCode: new(0), Truncated: true, FullOutputPath: new("/tmp/o"), ExcludeFromContext: true}
	if !reflect.DeepEqual(byID["h1"].Bash, wantBash) {
		t.Errorf("Bash = %+v, want %+v", byID["h1"].Bash, wantBash)
	}
	if c := byID["cm1"]; c.EntryType != TypeCustomMessage || c.Custom.CustomType != "subagent-result" || !c.Custom.Display ||
		string(c.Custom.Details) != `{"agentId":"a1"}` || c.Text() != "done" {
		t.Errorf("custom_message = %+v %+v", c, c.Custom)
	}
	if c := byID["m1"]; c.Custom == nil || c.Custom.CustomType != "note" || c.Custom.Display || c.Text() != "c" {
		t.Errorf("custom role = %+v", c)
	}
	b := byID["b1"].BranchSummary
	if b == nil || b.Summary != "tried x" || *b.FromID != "x1" || !b.FromHook || b.Usage == nil || b.Usage.TotalTokens != 3 || b.Usage.Cost.Total != 0.5 {
		t.Errorf("BranchSummary = %+v", b)
	}
	if b := byID["m2"].BranchSummary; b == nil || b.Summary != "bs" || b.FromID != nil {
		t.Errorf("branchSummary role = %+v", b)
	}
	wantK := &CompactionSummary{Summary: "so far", FirstKeptEntryID: "h1", TokensBefore: 900}
	if !reflect.DeepEqual(byID["k1"].Compaction, wantK) {
		t.Errorf("Compaction = %+v, want %+v", byID["k1"].Compaction, wantK)
	}
	if c := byID["m3"].Compaction; c == nil || c.Summary != "cs" || c.TokensBefore != 5 {
		t.Errorf("compactionSummary role = %+v", c)
	}
	if f := byID["m4"]; f.Content != nil || f.Bash != nil || string(f.Raw) != `{"role":"future"}` {
		t.Errorf("unknown role = %+v", f)
	}
}

func TestMessagesRejectsInvalidMessages(t *testing.T) {
	for name, line := range map[string]string{
		"no role":            `{"type":"message","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"content":"x"}}`,
		"bash without cmd":   `{"type":"message","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"bashExecution","output":""}}`,
		"result without id":  `{"type":"message","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"toolResult","content":[]}}`,
		"text without text":  `{"type":"message","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":[{"type":"text"}]}}`,
		"summary missing":    `{"type":"branch_summary","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","fromId":"x"}`,
		"compaction missing": `{"type":"compaction","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","tokensBefore":1}`,
		"custom content":     `{"type":"custom_message","customType":"c","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","content":3}`,
	} {
		t.Run(name, func(t *testing.T) {
			_, err := parseLines(t, line).Messages()
			var ee *EntryError
			if !errors.As(err, &ee) || ee.ID != "e" {
				t.Errorf("err = %v, want an EntryError for e", err)
			}
		})
	}
}

func TestUsageRecordsReadsTheBranchsUsageEntries(t *testing.T) {
	s := parseLines(t,
		`{"type":"usage","id":"u1","parentId":null,"timestamp":"2026-11-16T06:46:36Z","kind":"cache_warm","provider":"cpa","model":"opus","note":"extension override","usage":{"input":10,"output":0,"cacheRead":5,"cacheWrite":7,"cacheWrite1h":7,"totalTokens":22,"cost":{"input":0.1,"output":0,"cacheRead":0.01,"cacheWrite":0.2,"total":0.31,"totalFromProvider":true}}}`,
		`{"type":"usage","id":"x1","parentId":"u1","timestamp":"2026-11-16T06:46:37Z","kind":"other","provider":"cpa","model":"opus","usage":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":2,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}}`,
		`{"type":"message","id":"m1","parentId":"u1","timestamp":"2026-11-16T06:46:38Z","message":{"role":"user","content":"hi"}}`,
	)
	got, err := s.UsageRecords()
	if err != nil {
		t.Fatal(err)
	}
	want := []UsageRecord{{
		Kind: "cache_warm", Provider: "cpa", Model: "opus", Note: new("extension override"), EntryID: "u1", At: time.Date(2026, 11, 16, 6, 46, 36, 0, time.UTC),
		Usage: Usage{Input: 10, CacheRead: 5, CacheWrite: 7, CacheWrite1h: new(7), TotalTokens: 22,
			Cost: UsageCost{Input: 0.1, CacheRead: 0.01, CacheWrite: 0.2, Total: 0.31, TotalFromProvider: true}},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("UsageRecords = %+v, want %+v", got, want)
	}
}

func TestUsageRecordsRejectsInvalidEntries(t *testing.T) {
	for name, line := range map[string]string{
		"no kind":   `{"type":"usage","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","provider":"p","model":"m","usage":{}}`,
		"no usage":  `{"type":"usage","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","kind":"k","provider":"p","model":"m"}`,
		"bad usage": `{"type":"usage","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","kind":"k","provider":"p","model":"m","usage":[]}`,
	} {
		t.Run(name, func(t *testing.T) {
			_, err := parseLines(t, line).UsageRecords()
			var ee *EntryError
			if !errors.As(err, &ee) {
				t.Errorf("err = %v, want an EntryError", err)
			}
		})
	}
}
