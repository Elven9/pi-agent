package sessionparser

import (
	"errors"
	"math"
	"strconv"
	"testing"
)

func TestUsageTotalsSumTheWholeFileAsPiDoes(t *testing.T) {
	u := func(in int, total float64, extra string) string {
		return `{"input":` + itoa(in) + `,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":` + itoa(in+1) + `,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":` + ftoa(total) + extra + `}}`
	}
	s := parseLines(t,
		`{"type":"message","id":"u1","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"hi"}}`,
		`{"type":"message","id":"a1","parentId":"u1","timestamp":"2026-11-16T06:46:36Z","message":{"role":"assistant","content":[],"provider":"anthropic","model":"opus","responseModel":"opus-2026","usage":`+u(10, 0.1, `,"totalFromProvider":true`)+`}}`,
		`{"type":"message","id":"r1","parentId":"a1","timestamp":"2026-11-16T06:46:36Z","message":{"role":"toolResult","toolCallId":"c","toolName":"codemode","content":[],"isError":false,"usage":`+u(1, 0.01, "")+`}}`,
		// x1 is on an abandoned branch: pi still counts it.
		`{"type":"message","id":"x1","parentId":"a1","timestamp":"2026-11-16T06:46:37Z","message":{"role":"assistant","content":[],"provider":"openai","model":"gpt","usage":`+u(20, 0.2, "")+`}}`,
		`{"type":"branch_summary","id":"b1","parentId":"a1","timestamp":"2026-11-16T06:46:38Z","fromId":"x1","summary":"s","usage":`+u(2, 0.02, "")+`}`,
		`{"type":"compaction","id":"k1","parentId":"b1","timestamp":"2026-11-16T06:46:39Z","summary":"s","firstKeptEntryId":"b1","tokensBefore":1}`,
		`{"type":"usage","id":"w1","parentId":"k1","timestamp":"2026-11-16T06:46:40Z","kind":"cache_warm","provider":"anthropic","model":"opus-2026","usage":`+u(3, 0.03, `,"totalFromProvider":true`)+`}`,
		`{"type":"usage","id":"s1","parentId":"w1","timestamp":"2026-11-16T06:46:41Z","kind":"subagent","provider":"openai","model":"gpt","note":"a1","usage":`+u(4, 0.4, "")+`}`,
	)
	got, err := s.UsageTotals()
	if err != nil {
		t.Fatal(err)
	}
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-9 }
	if !near(got.Total.Cost.Total, 0.76) || got.Total.Input != 40 || got.Total.TotalTokens != 46 || got.Total.Cost.TotalFromProvider {
		t.Errorf("Total = %+v", got.Total)
	}
	if len(got.ByModel) != 2 {
		t.Fatalf("ByModel = %+v", got.ByModel)
	}
	if m := got.ByModel[0]; m.Provider != "anthropic" || m.Model != "opus-2026" || !near(m.Usage.Cost.Total, 0.13) || !m.Usage.Cost.TotalFromProvider {
		t.Errorf("ByModel[0] = %+v", m)
	}
	if m := got.ByModel[1]; m.Provider != "openai" || m.Model != "gpt" || !near(m.Usage.Cost.Total, 0.6) {
		t.Errorf("ByModel[1] = %+v", m)
	}
	if !near(got.ToolsAndSummaries.Cost.Total, 0.03) || got.ToolsAndSummaries.Input != 3 {
		t.Errorf("ToolsAndSummaries = %+v", got.ToolsAndSummaries)
	}
	if !near(got.Subagents.Cost.Total, 0.4) {
		t.Errorf("Subagents = %+v", got.Subagents)
	}
}

func TestUsageTotalsOfASessionWithoutUsageAreZero(t *testing.T) {
	got, err := parseLines(t, `{"type":"message","id":"u1","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"hi"}}`).UsageTotals()
	if err != nil || got.ByModel != nil || got.Total != (Usage{}) {
		t.Errorf("UsageTotals() = %+v, %v", got, err)
	}
}

func TestUsageTotalsFailOnInvalidUsage(t *testing.T) {
	for name, line := range map[string]string{
		"message usage": `{"type":"message","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"assistant","content":[],"usage":[]}}`,
		"summary usage": `{"type":"compaction","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","summary":"s","usage":"x"}`,
		"usage entry":   `{"type":"usage","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","kind":"k","usage":{}}`,
	} {
		t.Run(name, func(t *testing.T) {
			_, err := parseLines(t, line).UsageTotals()
			var ee *EntryError
			if !errors.As(err, &ee) || ee.ID != "e" {
				t.Errorf("err = %v, want an EntryError for e", err)
			}
		})
	}
}

func TestUsagePlusKeepsOptionalSplits(t *testing.T) {
	a := Usage{Input: 1, Reasoning: new(2), Cost: UsageCost{Total: 1, TotalFromProvider: true}}
	b := Usage{Input: 2, CacheWrite1h: new(3), Cost: UsageCost{Total: 2, TotalFromProvider: true}}
	got := a.Plus(b)
	if got.Input != 3 || *got.Reasoning != 2 || *got.CacheWrite1h != 3 || got.ImageOutput != nil || got.Cost.Total != 3 || !got.Cost.TotalFromProvider {
		t.Errorf("Plus = %+v", got)
	}
}

func itoa(n int) string     { return strconv.Itoa(n) }
func ftoa(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }
