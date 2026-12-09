package sessionparser

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

func TestMetadataReadsTheBranchsThinkingLevels(t *testing.T) {
	s := parseLines(t,
		`{"type":"thinking_level_change","id":"t1","parentId":null,"timestamp":"2026-11-16T06:46:36Z","thinkingLevel":"medium"}`,
		`{"type":"thinking_level_change","id":"x1","parentId":"t1","timestamp":"2026-11-16T06:46:37Z","thinkingLevel":"off"}`,
		`{"type":"thinking_level_change","id":"t2","parentId":"t1","timestamp":"2026-11-16T06:46:38Z","thinkingLevel":"xhigh"}`,
	)
	m, err := s.Metadata()
	if err != nil {
		t.Fatal(err)
	}
	want := []ThinkingLevelChange{
		{Level: "medium", At: time.Date(2026, 11, 16, 6, 46, 36, 0, time.UTC)},
		{Level: "xhigh", At: time.Date(2026, 11, 16, 6, 46, 38, 0, time.UTC)},
	}
	if !reflect.DeepEqual(m.ThinkingLevels, want) {
		t.Errorf("ThinkingLevels = %+v, want %+v", m.ThinkingLevels, want)
	}
}

func TestMetadataReadsTheFilesLabels(t *testing.T) {
	s := parseLines(t,
		`{"type":"message","id":"a","parentId":null,"timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"x"}}`,
		`{"type":"message","id":"b","parentId":"a","timestamp":"2026-11-16T06:46:36Z","message":{"role":"user","content":"y"}}`,
		`{"type":"label","id":"l1","parentId":"b","timestamp":"2026-11-16T06:46:37Z","targetId":"a","label":"start"}`,
		`{"type":"label","id":"l2","parentId":"a","timestamp":"2026-11-16T06:46:38Z","targetId":"b","label":"fix"}`,
		`{"type":"label","id":"l3","parentId":"l1","timestamp":"2026-11-16T06:46:39Z","targetId":"a","label":"begin"}`,
		`{"type":"label","id":"l4","parentId":"l3","timestamp":"2026-11-16T06:46:40Z","targetId":"b"}`,
	)
	m, err := s.Metadata()
	if err != nil {
		t.Fatal(err)
	}
	want := []Label{{TargetID: "a", Label: "begin", At: time.Date(2026, 11, 16, 6, 46, 39, 0, time.UTC)}}
	if !reflect.DeepEqual(m.Labels, want) {
		t.Errorf("Labels = %+v, want %+v", m.Labels, want)
	}
}

func TestMetadataRejectsInvalidThinkingLevelAndLabel(t *testing.T) {
	for name, line := range map[string]string{
		"no level":  `{"type":"thinking_level_change","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z"}`,
		"no target": `{"type":"label","id":"e","parentId":null,"timestamp":"2026-11-16T06:46:36Z","label":"x"}`,
	} {
		t.Run(name, func(t *testing.T) {
			_, err := parseLines(t, line).Metadata()
			var ee *EntryError
			if !errors.As(err, &ee) || ee.ID != "e" {
				t.Errorf("err = %v, want an EntryError for e", err)
			}
		})
	}
}
