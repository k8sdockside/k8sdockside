package kube

// The dashboard's key numbers: how many of each kind there are, how many are
// as they should be, and whether the rest are something to worry about.
//
// The colour is decided here rather than from ready against total, because the
// two are not the same question: a cluster whose jobs have all finished runs
// none of them, and nothing is wrong with it.

import (
	"fmt"
	"strings"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The tones of a key number.
const (
	toneOK    = "ok"
	toneWarn  = "warn"
	toneError = "error"
	toneMuted = "muted"
)

// newStat is a counter where anything short of the total is worth a look.
func newStat(label, kind string, ready, total int) Stat {
	tone := toneOK
	switch {
	case total == 0:
		tone = toneMuted
	case ready < total:
		tone = toneWarn
	}
	return Stat{Label: label, Kind: kind, Ready: ready, Total: total, Tone: tone}
}

// countStat counts the objects that are ready. A list that could not be read
// says so: a role that may not list one kind still sees the others, and an
// unexplained nought would be taken for there being none.
func countStat(label, kind string, items []unstructured.Unstructured, err error, ready func(*unstructured.Unstructured) bool) Stat {
	if err != nil {
		return unreadStat(label, kind)
	}
	n := 0
	for i := range items {
		if ready(&items[i]) {
			n++
		}
	}
	return newStat(label, kind, n, len(items))
}

func unreadStat(label, kind string) Stat {
	return Stat{Label: label, Kind: kind, Tone: toneMuted, Note: "could not be read"}
}

// replicasReady reports whether a deployment or a stateful set has every
// replica it asks for.
func replicasReady(u *unstructured.Unstructured) bool {
	return nestedInt(u, "status", "readyReplicas") >= nestedInt(u, "spec", "replicas")
}

// daemonsReady reports whether a daemon set runs on every node it should.
func daemonsReady(u *unstructured.Unstructured) bool {
	return nestedInt(u, "status", "numberReady") >= nestedInt(u, "status", "desiredNumberScheduled")
}

// countPods counts the running pods against the ones meant to be running. A
// pod that has completed did what it was for, so it is counted on its own.
func countPods(pods []unstructured.Unstructured) (running, total, completed int) {
	for i := range pods {
		switch nestedString(&pods[i], "status", "phase") {
		case "Succeeded":
			completed++
			continue
		case "Running":
			running++
		}
		total++
	}
	return running, total, completed
}

// podStat is red for exactly the pods the attention panel is red for, so that
// the number and the panel under it agree.
func podStat(pods []unstructured.Unstructured, trouble PodTrouble) Stat {
	running, total, completed := countPods(pods)
	stat := newStat("Pods", KindPods, running, total)
	if trouble.Evicted+trouble.Failed+trouble.CrashLooping > 0 {
		stat.Tone = toneError
	}
	stat.Note = notes(howMany(completed, "completed"))
	return stat
}

// jobStat shows the running jobs of all there are. Only a failed one is
// trouble: a finished job is a success, and one that waits is waiting.
func jobStat(jobs []unstructured.Unstructured, err error) Stat {
	if err != nil {
		return unreadStat("Jobs", KindJobs)
	}
	running, completed, failed := 0, 0, 0
	for i := range jobs {
		switch jobCondition(&jobs[i]).Text {
		case "Running":
			running++
		case "Complete":
			completed++
		case "Failed":
			failed++
		}
	}
	stat := Stat{Label: "Jobs", Kind: KindJobs, Ready: running, Total: len(jobs), Tone: toneOK}
	switch {
	case failed > 0:
		stat.Tone = toneError
	case len(jobs) == 0:
		stat.Tone = toneMuted
	}
	stat.Note = notes(howMany(failed, "failed"), howMany(completed, "completed"))
	return stat
}

// claimStat counts the bound volume claims. A lost one has had its volume
// taken from under it; one that is pending may only be waiting for a pod.
func claimStat(claims []unstructured.Unstructured, err error) Stat {
	lost := 0
	stat := countStat("Volume Claims", KindPVCs, claims, err, func(u *unstructured.Unstructured) bool {
		phase := nestedString(u, "status", "phase")
		if phase == "Lost" {
			lost++
		}
		return phase == "Bound"
	})
	if lost > 0 {
		stat.Tone = toneError
		stat.Note = notes(howMany(lost, "lost"))
	}
	return stat
}

func howMany(n int, what string) string {
	if n == 0 {
		return ""
	}
	return fmt.Sprintf("%d %s", n, what)
}

// notes joins the parts that have something to say.
func notes(parts ...string) string {
	var said []string
	for _, part := range parts {
		if part != "" {
			said = append(said, part)
		}
	}
	return strings.Join(said, ", ")
}
