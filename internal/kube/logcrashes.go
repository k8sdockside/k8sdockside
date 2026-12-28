package kube

// Containers that went down, and what they said on the way.
//
// A container that restarts starts a new log, so what explains the crash is
// not in the log everybody opens first but in the one before it. This lists
// who crashed, from the pods' own status, and reads that earlier log when one
// of them is looked at.

import (
	"cmp"
	"context"
	"io"
	"slices"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// crashTail is how many lines are read from the end of a crashed run.
const crashTail int64 = 200

// Crash is one container's most recent end that was not a clean finish, or
// that it was restarted after.
type Crash struct {
	Namespace string `json:"namespace"`
	Pod       string `json:"pod"`
	Container string `json:"container"`
	Restarts  int32  `json:"restarts"`
	// Reason and ExitCode are how the run ended: "OOMKilled" and 137, say.
	Reason   string `json:"reason"`
	ExitCode int32  `json:"exitCode"`
	// Message is what the kubelet or the container itself added, if anything.
	Message string `json:"message"`
	// At is when the run ended, or empty when the cluster does not say.
	At string `json:"at"`
	// State is what the container is doing now: "Running", or why it is not.
	State string `json:"state"`
	// Previous says the run's log is the one before the current one.
	Previous bool `json:"previous"`

	at time.Time
}

// Crashes lists the containers in the given namespaces, or in the whole
// cluster when there are none, that have crashed or restarted, newest first.
func (w *Watcher) Crashes(kc Context, namespaces []string) ([]Crash, error) {
	out := []Crash{}
	err := w.withClient(kc, func(c *clusterClient) error {
		ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
		defer cancel()
		within := namespaces
		if len(within) == 0 {
			within = []string{metav1.NamespaceAll}
		}
		for _, ns := range within {
			pods, err := c.typed.CoreV1().Pods(ns).List(ctx, metav1.ListOptions{})
			if err != nil {
				return err
			}
			out = append(out, crashesOf(pods.Items)...)
		}
		return nil
	})
	slices.SortStableFunc(out, func(a, b Crash) int { return b.at.Compare(a.at) })
	return out, err
}

func crashesOf(pods []corev1.Pod) []Crash {
	var out []Crash
	for i := range pods {
		pod := &pods[i]
		for _, st := range slices.Concat(pod.Status.InitContainerStatuses, pod.Status.ContainerStatuses) {
			ended, previous := st.State.Terminated, false
			if ended == nil || ended.ExitCode == 0 {
				ended, previous = st.LastTerminationState.Terminated, true
			}
			if ended == nil {
				continue
			}
			crash := Crash{
				Namespace: pod.Namespace,
				Pod:       pod.Name,
				Container: st.Name,
				Restarts:  st.RestartCount,
				Reason:    ended.Reason,
				ExitCode:  ended.ExitCode,
				Message:   ended.Message,
				State:     stateNow(st.State),
				Previous:  previous,
				at:        ended.FinishedAt.Time,
			}
			if !crash.at.IsZero() {
				crash.At = crash.at.UTC().Format(time.RFC3339)
			}
			out = append(out, crash)
		}
	}
	return out
}

// stateNow is a container's present state in a word.
func stateNow(s corev1.ContainerState) string {
	switch {
	case s.Running != nil:
		return "Running"
	case s.Waiting != nil:
		return cmp.Or(s.Waiting.Reason, "Waiting")
	case s.Terminated != nil:
		return cmp.Or(s.Terminated.Reason, "Terminated")
	}
	return "Unknown"
}

// CrashLog reads the last lines of a crashed run. The node keeps only the one
// run before the current, and drops it with the pod, so there may be nothing.
func (w *Watcher) CrashLog(kc Context, namespace, pod, container string, previous bool) ([]LogEntry, error) {
	out := []LogEntry{}
	err := w.withClient(kc, func(c *clusterClient) error {
		ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
		defer cancel()
		entries, err := readEntries(ctx, logSource{namespace: namespace, pod: pod, container: container},
			func(ctx context.Context, src logSource) (io.ReadCloser, error) {
				return c.typed.CoreV1().Pods(src.namespace).GetLogs(src.pod, &corev1.PodLogOptions{
					Container:  src.container,
					Previous:   previous,
					Timestamps: true,
					TailLines:  ptr(crashTail),
				}).Stream(ctx)
			})
		out = append(out, entries...)
		return err
	})
	return out, err
}
