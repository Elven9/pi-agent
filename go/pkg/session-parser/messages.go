package sessionparser

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Message roles (pi's AgentMessage roles).
const (
	RoleUser       = "user"
	RoleAssistant  = "assistant"
	RoleToolResult = "toolResult"
	// RoleSystem is a system prompt update; its sections are read by [Session.Skills] and
	// [Session.ProjectInstructions].
	RoleSystem = "system"
	// RoleBashExecution is a shell command the user ran with ! (or !!, left out of the context).
	RoleBashExecution = "bashExecution"
	// RoleCustom is an extension's message: a custom_message entry.
	RoleCustom = "custom"
	// RoleBranchSummary is the summary of an abandoned branch: a branch_summary entry.
	RoleBranchSummary = "branchSummary"
	// RoleCompactionSummary is the summary of compacted history: a compaction entry.
	RoleCompactionSummary = "compactionSummary"
)

// Message is a message of the current branch's conversation.
type Message struct {
	// Role is one of the Role constants; a role this package does not know is kept with only
	// the common fields and Raw.
	Role string
	// EntryID and EntryType are the entry the message comes from: a message entry, or a
	// custom_message, branch_summary or compaction entry.
	EntryID   string
	EntryType string
	At        time.Time
	// Content is the text and image blocks of a user, assistant, toolResult or custom message
	// (an assistant's thinking and tool calls are left out: see [Session.ToolCalls]). A toolResult
	// keeps its tool-ref trailer.
	Content []ContentBlock
	// ToolCallID is a toolResult's call.
	ToolCallID string
	// Bash is a bashExecution message's command and output.
	Bash *BashExecution
	// Custom is a custom message's extension data.
	Custom *CustomMessage
	// BranchSummary is a branchSummary message's summary.
	BranchSummary *BranchSummary
	// Compaction is a compactionSummary message's summary.
	Compaction *CompactionSummary
	// Raw is the message object of a message entry, the whole entry otherwise.
	Raw json.RawMessage
}

// Text is the message's text blocks joined with newlines.
func (m Message) Text() string {
	var parts []string
	for _, b := range m.Content {
		if b.Type == "text" && b.Text != nil {
			parts = append(parts, *b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// BashExecution is a shell command the user ran.
type BashExecution struct {
	Command string
	Output  string
	// ExitCode is nil when the command did not exit normally (e.g. cancelled).
	ExitCode  *int
	Cancelled bool
	// Truncated is true when Output was cut; the whole output is at FullOutputPath, or
	// FullOutputError says why it could not be saved.
	Truncated       bool
	FullOutputPath  *string
	FullOutputError *string
	// ExcludeFromContext is true for !!: the model did not see it.
	ExcludeFromContext bool
}

// CustomMessage is an extension's message data.
type CustomMessage struct {
	CustomType string
	// Display is false for a message the TUI hides.
	Display bool
	// Details is the extension's data, not sent to the model; nil without.
	Details json.RawMessage
}

// BranchSummary summarizes the branch the session came back from.
type BranchSummary struct {
	Summary string
	// FromID is the leaf of the abandoned branch ("root" when it was empty); nil when unknown.
	FromID *string
	// FromHook is true for a summary an extension wrote.
	FromHook bool
	// Usage is the summarizing model call's; nil when unknown.
	Usage *Usage
	// Details is extension data; nil without.
	Details json.RawMessage
}

// CompactionSummary summarizes the history a compaction replaced.
type CompactionSummary struct {
	Summary string
	// FirstKeptEntryID is the first entry kept after the summary; empty when unknown.
	FirstKeptEntryID string
	TokensBefore     int
	// FromHook is true for a summary an extension wrote.
	FromHook bool
	// Usage is the summarizing model call's; nil when unknown.
	Usage *Usage
	// Details is extension data; nil without.
	Details json.RawMessage
}

// Messages returns the current branch's conversation in order: message entries of every role,
// custom_message entries (RoleCustom), branch_summary entries (RoleBranchSummary) and
// compaction entries (RoleCompactionSummary). It is the transcript, not the model's context:
// messages a compaction replaced stay, and context_edit entries are not applied. An invalid
// entry is an [*EntryError].
func (s *Session) Messages() ([]Message, error) {
	var msgs []Message
	for _, e := range s.Branch() {
		var (
			m   *Message
			err error
		)
		switch e.Type {
		case TypeMessage:
			m, err = messageOf(e)
		case TypeCustomMessage:
			m, err = customMessageOf(e)
		case TypeBranchSummary:
			m, err = branchSummaryOf(e)
		case TypeCompaction:
			m, err = compactionOf(e)
		}
		if err != nil {
			return nil, e.invalid(err)
		}
		if m != nil {
			msgs = append(msgs, *m)
		}
	}
	return msgs, nil
}

// agentMessage is pi's AgentMessage, all roles' fields.
type agentMessage struct {
	Role       string          `json:"role"`
	Content    json.RawMessage `json:"content"`
	ToolCallID string          `json:"toolCallId"`
	// bashExecution
	Command            *string `json:"command"`
	Output             string  `json:"output"`
	ExitCode           *int    `json:"exitCode"`
	Cancelled          bool    `json:"cancelled"`
	Truncated          bool    `json:"truncated"`
	FullOutputPath     *string `json:"fullOutputPath"`
	FullOutputError    *string `json:"fullOutputError"`
	ExcludeFromContext bool    `json:"excludeFromContext"`
	// custom
	CustomType string          `json:"customType"`
	Display    bool            `json:"display"`
	Details    json.RawMessage `json:"details"`
	// branchSummary, compactionSummary
	Summary      *string `json:"summary"`
	FromID       *string `json:"fromId"`
	TokensBefore int     `json:"tokensBefore"`
}

func messageOf(e Entry) (*Message, error) {
	var raw json.RawMessage
	if err := e.decodeField("message", &raw); err != nil {
		return nil, err
	}
	var d agentMessage
	if err := json.Unmarshal(raw, &d); err != nil {
		return nil, fmt.Errorf("message: %w", err)
	}
	if d.Role == "" {
		return nil, missing("message.role")
	}
	m := &Message{Role: d.Role, EntryID: e.ID, EntryType: e.Type, At: e.Timestamp, Raw: raw}
	var err error
	switch d.Role {
	case RoleUser, RoleAssistant:
		m.Content, err = contentBlocks(d.Content)
	case RoleToolResult:
		if d.ToolCallID == "" {
			return nil, missing("message.toolCallId")
		}
		m.ToolCallID = d.ToolCallID
		m.Content, err = contentBlocks(d.Content)
	case RoleBashExecution:
		if d.Command == nil {
			return nil, missing("message.command")
		}
		m.Bash = &BashExecution{
			Command: *d.Command, Output: d.Output, ExitCode: d.ExitCode, Cancelled: d.Cancelled, Truncated: d.Truncated,
			FullOutputPath: d.FullOutputPath, FullOutputError: d.FullOutputError, ExcludeFromContext: d.ExcludeFromContext,
		}
	case RoleCustom:
		if d.CustomType == "" {
			return nil, missing("message.customType")
		}
		m.Custom = &CustomMessage{CustomType: d.CustomType, Display: d.Display, Details: nullToNil(d.Details)}
		m.Content, err = contentBlocks(d.Content)
	case RoleBranchSummary:
		if d.Summary == nil {
			return nil, missing("message.summary")
		}
		m.BranchSummary = &BranchSummary{Summary: *d.Summary, FromID: d.FromID}
	case RoleCompactionSummary:
		if d.Summary == nil {
			return nil, missing("message.summary")
		}
		m.Compaction = &CompactionSummary{Summary: *d.Summary, TokensBefore: d.TokensBefore}
	}
	if err != nil {
		return nil, fmt.Errorf("message.content: %w", err)
	}
	return m, nil
}

func customMessageOf(e Entry) (*Message, error) {
	var d struct {
		Content json.RawMessage `json:"content"`
		Display bool            `json:"display"`
		Details json.RawMessage `json:"details"`
	}
	if err := json.Unmarshal(e.Raw, &d); err != nil {
		return nil, err
	}
	content, err := contentBlocks(d.Content)
	if err != nil {
		return nil, fmt.Errorf("content: %w", err)
	}
	return &Message{
		Role: RoleCustom, EntryID: e.ID, EntryType: e.Type, At: e.Timestamp, Content: content, Raw: e.Raw,
		Custom: &CustomMessage{CustomType: e.CustomType, Display: d.Display, Details: nullToNil(d.Details)},
	}, nil
}

// summaryEntry is the fields branch_summary and compaction entries share.
type summaryEntry struct {
	Summary  *string         `json:"summary"`
	FromHook bool            `json:"fromHook"`
	Usage    *Usage          `json:"usage"`
	Details  json.RawMessage `json:"details"`
}

func branchSummaryOf(e Entry) (*Message, error) {
	var d struct {
		summaryEntry
		FromID *string `json:"fromId"`
	}
	if err := json.Unmarshal(e.Raw, &d); err != nil {
		return nil, err
	}
	if d.Summary == nil {
		return nil, missing("summary")
	}
	return &Message{
		Role: RoleBranchSummary, EntryID: e.ID, EntryType: e.Type, At: e.Timestamp, Raw: e.Raw,
		BranchSummary: &BranchSummary{Summary: *d.Summary, FromID: d.FromID, FromHook: d.FromHook, Usage: d.Usage, Details: nullToNil(d.Details)},
	}, nil
}

func compactionOf(e Entry) (*Message, error) {
	var d struct {
		summaryEntry
		FirstKeptEntryID string `json:"firstKeptEntryId"`
		TokensBefore     int    `json:"tokensBefore"`
	}
	if err := json.Unmarshal(e.Raw, &d); err != nil {
		return nil, err
	}
	if d.Summary == nil {
		return nil, missing("summary")
	}
	return &Message{
		Role: RoleCompactionSummary, EntryID: e.ID, EntryType: e.Type, At: e.Timestamp, Raw: e.Raw,
		Compaction: &CompactionSummary{
			Summary: *d.Summary, FirstKeptEntryID: d.FirstKeptEntryID, TokensBefore: d.TokensBefore,
			FromHook: d.FromHook, Usage: d.Usage, Details: nullToNil(d.Details),
		},
	}, nil
}

// contentBlocks reads message content: a string (one text block) or a list of blocks, of which
// the text and image blocks are kept. Missing content is nil.
func contentBlocks(content json.RawMessage) ([]ContentBlock, error) {
	if nullToNil(content) == nil {
		return nil, nil
	}
	var s string
	if json.Unmarshal(content, &s) == nil {
		return []ContentBlock{{Type: "text", Text: &s}}, nil
	}
	var blocks []ContentBlock
	if err := json.Unmarshal(content, &blocks); err != nil {
		return nil, err
	}
	var kept []ContentBlock
	for _, b := range blocks {
		switch {
		case b.Type == "text" && b.Text == nil:
			return nil, errors.New("text block without text")
		case b.Type == "image" && (b.Data == nil || b.MimeType == nil):
			return nil, errors.New("image block without data or mimeType")
		case b.Type == "text" || b.Type == "image":
			kept = append(kept, b)
		}
	}
	return kept, nil
}
