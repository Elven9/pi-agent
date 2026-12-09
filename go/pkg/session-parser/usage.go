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
