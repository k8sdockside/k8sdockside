package kube

import (
	"errors"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func withStatus(statuses ...map[string]any) []unstructured.Unstructured {
	var out []unstructured.Unstructured
	for _, status := range statuses {
		out = append(out, unstructured.Unstructured{Object: map[string]any{"status": status}})
	}
	return out
}

func jobThat(condition string) map[string]any {
	return map[string]any{"conditions": []any{map[string]any{"type": condition, "status": "True"}}}
}

func TestJobStat(t *testing.T) {
	complete, failed, running := jobThat("Complete"), jobThat("Failed"), map[string]any{"active": int64(1)}
	for name, c := range map[string]struct {
		jobs []unstructured.Unstructured
		err  error
		want Stat
	}{
		"running and completed": {withStatus(running, complete, complete), nil, Stat{Ready: 1, Total: 3, Tone: "ok", Note: "2 completed"}},
		"all completed":         {withStatus(complete), nil, Stat{Total: 1, Tone: "ok", Note: "1 completed"}},
		"one failed":            {withStatus(running, complete, failed), nil, Stat{Ready: 1, Total: 3, Tone: "error", Note: "1 failed, 1 completed"}},
		"none":                  {nil, nil, Stat{Tone: "muted"}},
		"not allowed":           {nil, errors.New("forbidden"), Stat{Tone: "muted", Note: "could not be read"}},
	} {
		c.want.Label, c.want.Kind = "Jobs", KindJobs
		if got := jobStat(c.jobs, c.err); got != c.want {
			t.Errorf("%s: %+v, want %+v", name, got, c.want)
		}
	}
}

func TestPodStat(t *testing.T) {
	running, done := map[string]any{"phase": "Running"}, map[string]any{"phase": "Succeeded"}
	for name, c := range map[string]struct {
		pods []unstructured.Unstructured
		want Stat
	}{
		"a completed pod is not missing": {withStatus(running, running, done), Stat{Ready: 2, Total: 2, Tone: "ok", Note: "1 completed"}},
		"a pending pod is worth a look":  {withStatus(running, map[string]any{"phase": "Pending"}), Stat{Ready: 1, Total: 2, Tone: "warn"}},
		"a failed pod is trouble":        {withStatus(running, map[string]any{"phase": "Failed"}), Stat{Ready: 1, Total: 2, Tone: "error"}},
	} {
		c.want.Label, c.want.Kind = "Pods", KindPods
		if got := podStat(c.pods, podTrouble(c.pods)); got != c.want {
			t.Errorf("%s: %+v, want %+v", name, got, c.want)
		}
	}
}

func TestClaimStat(t *testing.T) {
	bound, pending, lost := map[string]any{"phase": "Bound"}, map[string]any{"phase": "Pending"}, map[string]any{"phase": "Lost"}
	if got := claimStat(withStatus(bound, pending), nil); got.Tone != "warn" || got.Ready != 1 || got.Total != 2 {
		t.Errorf("a pending claim: %+v", got)
	}
	if got := claimStat(withStatus(bound, lost), nil); got.Tone != "error" || got.Note != "1 lost" {
		t.Errorf("a lost claim: %+v", got)
	}
}

func TestDaemonsReady(t *testing.T) {
	sets := withStatus(
		map[string]any{"numberReady": int64(3), "desiredNumberScheduled": int64(3)},
		map[string]any{"numberReady": int64(2), "desiredNumberScheduled": int64(3)},
	)
	if got := countStat("Daemon Sets", KindDaemonSets, sets, nil, daemonsReady); got.Ready != 1 || got.Tone != "warn" {
		t.Errorf("one of two daemon sets short: %+v", got)
	}
}
