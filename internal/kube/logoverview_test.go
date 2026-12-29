package kube

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func TestLogLevel(t *testing.T) {
	for text, want := range map[string]string{
		`{"level":"error","msg":"no"}`:                            LevelError,
		`{"ts":1,"severity": "WARNING","msg":"x"}`:                LevelWarn,
		`{"level":30,"msg":"pino"}`:                               LevelInfo,
		`{"level":"info","msg":"saw an ERROR counter"}`:           LevelInfo,
		`time="2026-01-01" level=warning msg="slow"`:              LevelWarn,
		`E0102 15:04:05.678901       1 reflector.go:1] failed`:    LevelError,
		`I0102 15:04:05.678901       1 main.go:1] ERROR budget`:   LevelInfo,
		`2026-01-01 10:00:00 ERROR com.example.App - broke`:       LevelError,
		`2026/01/01 10:00:00 [error] 7#7: *1 connect() failed`:    LevelError,
		`[INFO] plugin/reload: Running`:                           LevelInfo,
		`2026-01-01 10:00:00 UTC [1] FATAL:  role does not exist`: LevelError,
		`panic: runtime error: index out of range`:                LevelError,
		`DEBUG: cache miss`:                                       LevelDebug,
		`10.0.0.1 - - "GET /error HTTP/1.1" 200`:                  "",
		`no errors were found`:                                    "",
		``:                                                        "",
	} {
		if got := logLevel(text); got != want {
			t.Errorf("logLevel(%q) = %q, want %q", text, got, want)
		}
	}
}

func opener(logs map[string]string) func(context.Context, logSource) (io.ReadCloser, error) {
	return func(_ context.Context, src logSource) (io.ReadCloser, error) {
		body, ok := logs[src.pod]
		if !ok {
			return nil, errors.New("forbidden")
		}
		return io.NopCloser(strings.NewReader(body)), nil
	}
}

// Lines from different containers come out in the order they were written, and
// a container that cannot be read is named rather than failing the rest.
func TestGatherMergesByTimeAndReportsFailures(t *testing.T) {
	var o LogOverview
	o.gather(t.Context(), []logSource{{"a", "one", "app", 0}, {"b", "two", "app", 0}, {"b", "shut", "app", 0}}, logBounds{tail: overviewTail, lines: overviewLines}, opener(map[string]string{
		"one": "2026-01-01T10:00:00.1Z first\n2026-01-01T10:00:02Z \x1b[31mERROR\x1b[0m third\n",
		"two": "2026-01-01T10:00:00.15Z second\nnot a stamped line\n",
	}))

	var got []string
	for _, e := range o.Entries {
		got = append(got, e.Pod+":"+e.Text)
	}
	if want := "one:first two:second one:ERROR third"; strings.Join(got, " ") != want {
		t.Errorf("entries = %v, want %q", got, want)
	}
	if o.Entries[2].Level != LevelError {
		t.Errorf("a coloured ERROR was read as %q", o.Entries[2].Level)
	}
	if o.Containers != 2 || len(o.Failed) != 1 || o.Failed[0].Pod != "shut" {
		t.Errorf("read %d containers with failures %v, want two read and one failed", o.Containers, o.Failed)
	}
}

// Past the limit the oldest lines go, and the overview says so.
func TestGatherKeepsTheNewestLines(t *testing.T) {
	start := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	logs := map[string]string{}
	var sources []logSource
	line := 0
	for pod := range overviewLines/int(overviewTail) + 5 {
		var body strings.Builder
		for range overviewTail {
			fmt.Fprintf(&body, "%s line %d\n", start.Add(time.Duration(line)*time.Millisecond).Format(time.RFC3339Nano), line)
			line++
		}
		name := fmt.Sprintf("pod-%d", pod)
		logs[name] = body.String()
		sources = append(sources, logSource{pod: name})
	}

	var o LogOverview
	o.gather(t.Context(), sources, logBounds{tail: overviewTail, lines: overviewLines}, opener(logs))
	if len(o.Entries) != overviewLines || !o.Truncated {
		t.Fatalf("kept %d entries, truncated %v", len(o.Entries), o.Truncated)
	}
	if last := o.Entries[len(o.Entries)-1].Text; last != fmt.Sprintf("line %d", line-1) {
		t.Errorf("the newest entry is %q", last)
	}
	if o.Partial != len(sources) {
		t.Errorf("partial = %d, want every container", o.Partial)
	}
}

// The dashboard's few lines are the newest of the whole cluster, not a few of
// each container.
func TestGatherKeepsToTheBoundsItIsGiven(t *testing.T) {
	var o LogOverview
	o.gather(t.Context(), []logSource{{pod: "old"}, {pod: "new"}}, logBounds{tail: 2, lines: 2}, opener(map[string]string{
		"old": "2026-01-01T10:00:00Z a\n2026-01-01T10:00:01Z b\n",
		"new": "2026-01-01T10:00:02Z c\n2026-01-01T10:00:03Z d\n",
	}))
	if len(o.Entries) != 2 || o.Entries[0].Text != "c" || o.Entries[1].Text != "d" {
		t.Errorf("entries = %v, want the two newest", o.Entries)
	}
}

// One level is picked out before the total is cut, or a chatty container's info
// lines would push out the errors that were asked for.
func TestGatherKeepsOneLevel(t *testing.T) {
	var o LogOverview
	o.gather(t.Context(), []logSource{{pod: "app"}}, logBounds{tail: 3, lines: 1, level: LevelError}, opener(map[string]string{
		"app": "2026-01-01T10:00:00Z ERROR broke\n2026-01-01T10:00:01Z INFO a\n2026-01-01T10:00:02Z INFO b\n",
	}))
	if len(o.Entries) != 1 || o.Entries[0].Text != "ERROR broke" {
		t.Errorf("entries = %v, want the error alone", o.Entries)
	}
	if o.Partial != 1 {
		t.Errorf("partial = %d, want the container counted by what was read of it", o.Partial)
	}
}

func TestLogSources(t *testing.T) {
	pod := func(name string, st corev1.ContainerStatus) corev1.Pod {
		st.Name = "app"
		return corev1.Pod{
			ObjectMeta: metav1.ObjectMeta{Namespace: "ns", Name: name},
			Status:     corev1.PodStatus{ContainerStatuses: []corev1.ContainerStatus{st}},
		}
	}
	waiting := corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{}}
	got := logSourcesOf([]corev1.Pod{
		pod("running", corev1.ContainerStatus{State: corev1.ContainerState{Running: &corev1.ContainerStateRunning{}}}),
		pod("starting", corev1.ContainerStatus{State: waiting}),
		pod("crashing", corev1.ContainerStatus{
			State:                waiting,
			LastTerminationState: corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{}},
			RestartCount:         9,
		}),
	})
	if len(got) != 2 {
		t.Fatalf("sources = %v, want the running and the crashing one", got)
	}
	picked, skipped := pickSources(got, 1)
	if len(picked) != 1 || picked[0].pod != "crashing" || skipped != 1 {
		t.Errorf("picked %v and skipped %d, want the crashing one first", picked, skipped)
	}
}
