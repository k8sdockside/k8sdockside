package kube

import (
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func TestCrashesOf(t *testing.T) {
	at := metav1.NewTime(time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC))
	ended := func(reason string, code int32) corev1.ContainerState {
		return corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{Reason: reason, ExitCode: code, FinishedAt: at}}
	}
	running := corev1.ContainerState{Running: &corev1.ContainerStateRunning{}}
	looping := corev1.ContainerState{Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff"}}

	got := crashesOf([]corev1.Pod{{
		ObjectMeta: metav1.ObjectMeta{Namespace: "shop", Name: "web"},
		Status: corev1.PodStatus{
			InitContainerStatuses: []corev1.ContainerStatus{
				{Name: "migrated", State: ended("Completed", 0)},
				{Name: "failed", State: ended("Error", 1)},
			},
			ContainerStatuses: []corev1.ContainerStatus{
				{Name: "healthy", State: running},
				{Name: "back", State: running, LastTerminationState: ended("OOMKilled", 137), RestartCount: 3},
				{Name: "looping", State: looping, LastTerminationState: ended("Error", 2)},
			},
		},
	}})

	want := []Crash{
		{Container: "failed", Reason: "Error", ExitCode: 1, State: "Error"},
		{Container: "back", Reason: "OOMKilled", ExitCode: 137, State: "Running", Previous: true, Restarts: 3},
		{Container: "looping", Reason: "Error", ExitCode: 2, State: "CrashLoopBackOff", Previous: true},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d crashes, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		want[i].Namespace, want[i].Pod, want[i].At, want[i].at = "shop", "web", "2026-01-01T10:00:00Z", at.Time
		if got[i] != want[i] {
			t.Errorf("crash %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}
