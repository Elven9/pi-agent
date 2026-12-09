package sessionparser

import (
	"encoding/json"
	"errors"
	"time"
)

// Usage is pi's token usage and cost of model calls (pi-ai's Usage).
type Usage struct {
	Input      int `json:"input"`
	Output     int `json:"output"`
	CacheRead  int `json:"cacheRead"`
	CacheWrite int `json:"cacheWrite"`
	// CacheWrite1h is the part of CacheWrite written with 1h retention; nil when the provider
	// does not report it.
	CacheWrite1h *int `json:"cacheWrite1h"`
	// Reasoning and ImageOutput are parts of Output; nil when the provider does not report them.
	Reasoning   *int      `json:"reasoning"`
	ImageOutput *int      `json:"imageOutput"`
	TotalTokens int       `json:"totalTokens"`
	Cost        UsageCost `json:"cost"`
}

// UsageCost is the cost of a [Usage] in USD.
type UsageCost struct {
	Input      float64 `json:"input"`
	Output     float64 `json:"output"`
	CacheRead  float64 `json:"cacheRead"`
	CacheWrite float64 `json:"cacheWrite"`
	Total      float64 `json:"total"`
	// TotalFromProvider is true when Total is the cost the provider billed, false for pi's
	// estimate from its model catalog.
	TotalFromProvider bool `json:"totalFromProvider"`
}

// UsageRecord is a usage entry: model usage the session's messages do not carry, such as pi's
// cache warming or a subagent's usage an extension records (pi.appendUsage).
type UsageRecord struct {
	// Kind is the usage category, e.g. "cache_warm".
	Kind     string
	Provider string
	Model    string
	Usage    Usage
	// Note qualifies the usage, e.g. "extension override"; nil without one.
	Note    *string
	EntryID string
	At      time.Time
}

// UsageRecords returns the usage entries on the current branch in order. An invalid entry is an
// [*EntryError].
func (s *Session) UsageRecords() ([]UsageRecord, error) {
	var records []UsageRecord
	for _, e := range s.Branch() {
		if e.Type != TypeUsage {
			continue
		}
		r, err := decodeUsageRecord(e)
		if err != nil {
			return nil, e.invalid(err)
		}
		records = append(records, r)
	}
	return records, nil
}

func decodeUsageRecord(e Entry) (UsageRecord, error) {
	var d struct {
		Kind     string  `json:"kind"`
		Provider string  `json:"provider"`
		Model    string  `json:"model"`
		Note     *string `json:"note"`
	}
	if err := json.Unmarshal(e.Raw, &d); err != nil {
		return UsageRecord{}, err
	}
	if d.Kind == "" || d.Provider == "" || d.Model == "" {
		return UsageRecord{}, errors.New("missing kind, provider or model")
	}
	var u Usage
	if err := e.decodeField("usage", &u); err != nil {
		return UsageRecord{}, err
	}
	return UsageRecord{Kind: d.Kind, Provider: d.Provider, Model: d.Model, Usage: u, Note: d.Note, EntryID: e.ID, At: e.Timestamp}, nil
}

// UsageKindSubagent is the kind of the usage entries pi-agent's subagent extension writes in a
// leader's session: one per model a subagent used, with the agent ID as note.
const UsageKindSubagent = "subagent"

// UsageTotals are what a session used, summed as pi's session stats (footer, /session) do: every
// entry in the file, on every branch. A leader's totals include its subagents (their usage entries);
// a subagent's own session holds the same usage, so don't add it to its leader's.
type UsageTotals struct {
	// Total is all of the session's usage.
	Total Usage
	// ByModel is the usage of assistant messages (provider and response model, else model) and
	// usage entries, per model in order of first use.
	ByModel []ModelUsage
	// ToolsAndSummaries is usage without a model: tool results that carry usage, compaction and
	// branch summaries (pi's "Tools/summaries").
	ToolsAndSummaries Usage
	// Subagents is the usage entries of kind [UsageKindSubagent]; part of ByModel and Total.
	Subagents Usage
}

// ModelUsage is one model's usage.
type ModelUsage struct {
	Provider string
	Model    string
	Usage    Usage
}

// UsageTotals sums the usage of the whole file: assistant messages, tool results with usage,
// usage entries, and compaction and branch-summary entries with usage. A message or summary
// without usage adds nothing; an invalid usage, or an invalid usage entry, is an [*EntryError].
func (s *Session) UsageTotals() (*UsageTotals, error) {
	t := &UsageTotals{}
	byKey := map[string]int{}
	add := func(provider, model string, u Usage) {
		key := provider + "/" + model
		i, ok := byKey[key]
		if !ok {
			i = len(t.ByModel)
			byKey[key] = i
			t.ByModel = append(t.ByModel, ModelUsage{Provider: provider, Model: model, Usage: u})
		} else {
			t.ByModel[i].Usage = t.ByModel[i].Usage.Plus(u)
		}
	}
	var (
		total, other, subagents usageSum
	)
	for _, e := range s.Entries {
		var err error
		switch e.Type {
		case TypeMessage:
			var u *Usage
			var provider, model string
			var assistant bool
			if u, provider, model, assistant, err = messageUsage(e); err == nil && u != nil {
				total.add(*u)
				if assistant {
					add(provider, model, *u)
				} else {
					other.add(*u)
				}
			}
		case TypeUsage:
			var r UsageRecord
			if r, err = decodeUsageRecord(e); err == nil {
				total.add(r.Usage)
				add(r.Provider, r.Model, r.Usage)
				if r.Kind == UsageKindSubagent {
					subagents.add(r.Usage)
				}
			}
		case TypeCompaction, TypeBranchSummary:
			var d struct {
				Usage *Usage `json:"usage"`
			}
			if err = json.Unmarshal(e.Raw, &d); err == nil && d.Usage != nil {
				total.add(*d.Usage)
				other.add(*d.Usage)
			}
		}
		if err != nil {
			return nil, e.invalid(err)
		}
	}
	t.Total, t.ToolsAndSummaries, t.Subagents = total.u, other.u, subagents.u
	return t, nil
}

// messageUsage is the usage of an assistant message (with its model) or a tool result; nil for
// other roles and messages without usage.
func messageUsage(e Entry) (u *Usage, provider, model string, assistant bool, err error) {
	var d struct {
		Message *struct {
			Role          string `json:"role"`
			Provider      string `json:"provider"`
			Model         string `json:"model"`
			ResponseModel string `json:"responseModel"`
			Usage         *Usage `json:"usage"`
		} `json:"message"`
	}
	if err := json.Unmarshal(e.Raw, &d); err != nil {
		return nil, "", "", false, err
	}
	m := d.Message
	if m == nil || m.Usage == nil || (m.Role != RoleAssistant && m.Role != RoleToolResult) {
		return nil, "", "", false, nil
	}
	if m.Role == RoleToolResult {
		return m.Usage, "", "", false, nil
	}
	model = m.Model
	if m.ResponseModel != "" {
		model = m.ResponseModel
	}
	return m.Usage, m.Provider, model, true, nil
}

// Plus is the sum of two usages, as pi's combineUsage: an optional split (CacheWrite1h,
// Reasoning, ImageOutput) is kept when either has it; the total is provider-billed only when
// both are.
func (u Usage) Plus(v Usage) Usage {
	opt := func(a, b *int) *int {
		if a == nil && b == nil {
			return nil
		}
		return new(deref(a) + deref(b))
	}
	return Usage{
		Input: u.Input + v.Input, Output: u.Output + v.Output, CacheRead: u.CacheRead + v.CacheRead, CacheWrite: u.CacheWrite + v.CacheWrite,
		CacheWrite1h: opt(u.CacheWrite1h, v.CacheWrite1h), Reasoning: opt(u.Reasoning, v.Reasoning), ImageOutput: opt(u.ImageOutput, v.ImageOutput),
		TotalTokens: u.TotalTokens + v.TotalTokens,
		Cost: UsageCost{
			Input: u.Cost.Input + v.Cost.Input, Output: u.Cost.Output + v.Cost.Output,
			CacheRead: u.Cost.CacheRead + v.Cost.CacheRead, CacheWrite: u.Cost.CacheWrite + v.Cost.CacheWrite,
			Total:             u.Cost.Total + v.Cost.Total,
			TotalFromProvider: u.Cost.TotalFromProvider && v.Cost.TotalFromProvider,
		},
	}
}

func deref(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

// usageSum adds usages up; the first one is taken as is, so a single provider-billed usage stays so.
type usageSum struct {
	u    Usage
	seen bool
}

func (s *usageSum) add(u Usage) {
	if s.seen {
		s.u = s.u.Plus(u)
	} else {
		s.u, s.seen = u, true
	}
}
