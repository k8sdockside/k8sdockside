package kube

// Pill is one small rectangle drawn in place of text: a pod's container, with
// its state carried by colour so a screen of pods can be scanned rather than
// read. Label and Detail are what a tooltip and a screen reader get.
type Pill struct {
	Label  string `json:"label"`
	Tone   string `json:"tone"`
	Detail string `json:"detail"`
}

// Tag is one of several statuses a cell holds at once, in its own tone: a node
// that is Ready and cordoned, or Ready and under memory pressure.
type Tag struct {
	Text string `json:"text"`
	Tone string `json:"tone"`
}

// Link is one entry of a cell that can be opened in a browser: a hostname an
// Ingress or an HTTPRoute answers on. URL is empty for an entry that cannot be
// opened -- a wildcard names every host under it and none in particular.
type Link struct {
	Text string `json:"text"`
	URL  string `json:"url"`
}

// Cell is one table cell. Tone lets the frontend colour a value without having
// to know what the value means: "ok", "warn", "error", "info" or "" for plain.
type Cell struct {
	Text string `json:"text"`
	Tone string `json:"tone"`
	// Pills, where a cell is drawn as rectangles rather than written out. Empty
	// for every kind but one, and an empty one renders as Text exactly as
	// before.
	Pills []Pill `json:"pills"`
	// Tags, where a cell says more than one thing and each needs its own
	// colour. Text still carries them joined, as kubectl writes them, for the
	// filter and the sort. Absent for a cell that says one thing.
	Tags []Tag `json:"tags,omitempty"`
	// Links, where a cell lists addresses worth opening in a browser. Text
	// carries the same entries joined with ", ", for the filter and the sort.
	Links []Link `json:"links,omitempty"`
	// At is the moment a time cell stands for, RFC3339, so the window can
	// write it as the user likes dates written -- or show it on hover when the
	// cell reads as an age. Empty for every other cell.
	At string `json:"at,omitempty"`
	// Ref is the object the cell names, for a view to link to. Only an event's
	// involved object carries one.
	Ref *Ref `json:"ref,omitempty"`
	// Sort is compared in place of Text where the two do not share an order.
	// An age reads "3d" but belongs in seconds; a volume reads "500Mi" but
	// belongs in bytes. Sorting the text would put "5m" before "2h" before
	// "3d". Empty means Text is already in the right order.
	Sort string `json:"sort"`
}

// Row is one resource in a listing. Name and Namespace are carried separately
// from Cells because they identify the object for a follow-up Describe call,
// regardless of which columns the kind happens to render.
type Row struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Namespace string `json:"namespace"`
	Cells     []Cell `json:"cells"`
}

// Table is a generic resource listing. Every kind returns this shape so the UI
// renders them all through one component.
type Table struct {
	Kind       string   `json:"kind"`
	Columns    []string `json:"columns"`
	Rows       []Row    `json:"rows"`
	Namespaced bool     `json:"namespaced"`
	Error      string   `json:"error"`
}

// Stat is a ready/total counter on the dashboard. Kind is what it counts, as
// the sidebar names it, so the tile can open that kind's list.
type Stat struct {
	Label string `json:"label"`
	Kind  string `json:"kind"`
	Ready int    `json:"ready"`
	Total int    `json:"total"`
	// Tone is ok, warn, error or muted; see keynumbers.go for what earns which.
	Tone string `json:"tone"`
	// Note is what the two numbers leave out, such as "3 completed".
	Note string `json:"note"`
}

// PodTrouble counts the pods on a cluster that need someone to look at them.
type PodTrouble struct {
	// Evicted pods are left behind by the kubelet as Failed with reason
	// Evicted, and stay until something deletes them.
	Evicted int `json:"evicted"`
	// Failed is every other pod in phase Failed.
	Failed int `json:"failed"`
	// CrashLooping pods have a container that is not coming up on its own:
	// CrashLoopBackOff, an image that cannot be pulled, and the like.
	CrashLooping int `json:"crashLooping"`
	// Restarting is how many pods have restarted a container at all, and
	// Restarts how many restarts they add up to.
	Restarting int `json:"restarting"`
	Restarts   int `json:"restarts"`
	// RestartedRecently is how many of those restarted within the last hour.
	// A restart count is a total since the pod was made, so a pod that fell
	// over once a month ago reads the same as one falling over now; this is
	// the number that tells them apart.
	RestartedRecently int `json:"restartedRecently"`
	// LastRestartAt is when the most recent restart of any pod here happened,
	// RFC3339, empty when none has or none is on record. The dashboard holds
	// it against the moment the user dismissed the restart history, so a
	// dismissal lasts until something restarts again.
	LastRestartAt string `json:"lastRestartAt"`
	// Restarted is every pod that has restarted a container, most recent
	// first, so the dashboard's restart history can be narrowed to a period
	// -- the last day, the last week -- without asking the cluster again.
	Restarted []PodRestart `json:"restarted"`
	// Worst is the handful of pods most worth opening, worst first.
	Worst []PodIssue `json:"worst"`
}

// PodRestart is one pod in the restart history.
type PodRestart struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Restarts  int    `json:"restarts"`
	// LastTermination is why a container last stopped, as PodIssue has it.
	LastTermination string `json:"lastTermination"`
	// LastRestartAt is when, RFC3339; empty when the kubelet kept no record.
	LastRestartAt string `json:"lastRestartAt"`
}

// PodIssue is one pod on the dashboard's attention list.
type PodIssue struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	// Trouble is which kind of trouble it is, one of the Trouble* constants.
	// Reason is the words for it, which for a failed pod or one that will not
	// start are the kubelet's and so cannot be told apart by themselves.
	Trouble  string `json:"trouble"`
	Reason   string `json:"reason"`
	Restarts int    `json:"restarts"`
	// Message is what the kubelet said about a failed or evicted pod -- "The
	// node was low on resource: memory" -- empty for the rest.
	Message string `json:"message"`
	// LastTermination is why a container last stopped, as "OOMKilled" or
	// "Error (exit 1)", and LastRestart how long ago that was. Both are
	// empty for a pod that has never restarted.
	LastTermination string `json:"lastTermination"`
	LastRestart     string `json:"lastRestart"`
	// LastRestartAt is the same moment as LastRestart, RFC3339, so the
	// dashboard can tell a restart from before a dismissal from one after.
	LastRestartAt string `json:"lastRestartAt"`
}

// Event is a cluster event as shown on the dashboard and in the events table.
type Event struct {
	Type    string `json:"type"`
	Reason  string `json:"reason"`
	Object  string `json:"object"`
	Message string `json:"message"`
	Age     string `json:"age"`
}

// Overview is the dashboard payload for one context.
type Overview struct {
	ContextID    string   `json:"contextId"`
	Context      string   `json:"context"`
	Cluster      string   `json:"cluster"`
	Server       string   `json:"server"`
	Version      string   `json:"version"`
	Distribution string   `json:"distribution"`
	Namespaces   []string `json:"namespaces"`
	Stats        []Stat   `json:"stats"`
	// Pods is what is wrong with the cluster's pods, beyond the running count
	// the Pods tile already gives: a tile that says 180/240 does not say that
	// fifty of the sixty are evicted.
	Pods PodTrouble `json:"pods"`
	// Events is the same Table the events tab renders, capped to what the
	// dashboard has room for, so both are sorted and sortable by the same code
	// rather than by two implementations that can disagree.
	Events Table  `json:"events"`
	Error  string `json:"error"`
}

// Resource kinds the UI can open a tab for. These strings are the contract
// between the frontend nav catalogue and the table builders in stub.go.
const (
	KindNodes       = "nodes"
	KindNamespaces  = "namespaces"
	KindPods        = "pods"
	KindDeployments = "deployments"
	KindStatefulSet = "statefulsets"
	KindDaemonSets  = "daemonsets"
	KindJobs        = "jobs"
	KindCronJobs    = "cronjobs"
	KindServices    = "services"
	KindIngresses   = "ingresses"
	KindConfigMaps  = "configmaps"
	KindSecrets     = "secrets"
	KindPVCs        = "persistentvolumeclaims"
	KindEvents      = "events"

	// Workload kinds beyond the original set.
	KindReplicaSets            = "replicasets"
	KindReplicationControllers = "replicationcontrollers"
	KindHPAs                   = "horizontalpodautoscalers"

	// Namespace-level configuration and coordination.
	KindResourceQuotas = "resourcequotas"
	KindLimitRanges    = "limitranges"
	KindLeases         = "leases"

	// Scheduling and availability policy.
	KindPDBs            = "poddisruptionbudgets"
	KindPriorityClasses = "priorityclasses"
	KindRuntimeClasses  = "runtimeclasses"

	// Admission control. The policy kinds are much newer than the webhook ones
	// and a cluster may serve neither; that is reported as "does not serve"
	// rather than as a failure.
	KindMutatingWebhooks                  = "mutatingwebhookconfigurations"
	KindValidatingWebhooks                = "validatingwebhookconfigurations"
	KindMutatingAdmissionPolicies         = "mutatingadmissionpolicies"
	KindMutatingAdmissionPolicyBindings   = "mutatingadmissionpolicybindings"
	KindValidatingAdmissionPolicies       = "validatingadmissionpolicies"
	KindValidatingAdmissionPolicyBindings = "validatingadmissionpolicybindings"

	// Networking beyond Services and Ingresses. Endpoints is deprecated as of
	// Kubernetes 1.33 in favour of EndpointSlices, but is still what many
	// clusters and controllers actually carry, so both are offered.
	KindEndpointSlices  = "endpointslices"
	KindEndpoints       = "endpoints"
	KindIngressClasses  = "ingressclasses"
	KindNetworkPolicies = "networkpolicies"

	// Cluster-wide storage, beside the namespaced claims.
	KindStorageClasses = "storageclasses"
	KindPVs            = "persistentvolumes"

	// Who may do what.
	KindServiceAccounts     = "serviceaccounts"
	KindRoles               = "roles"
	KindRoleBindings        = "rolebindings"
	KindClusterRoles        = "clusterroles"
	KindClusterRoleBindings = "clusterrolebindings"

	// Workload bookkeeping: the revisions a StatefulSet or DaemonSet rolls
	// back to, and the pod templates a few controllers keep as objects.
	KindControllerRevisions = "controllerrevisions"
	KindPodTemplates        = "podtemplates"

	// The candidates for a lease, which is how the control plane picks a
	// leader among components of different versions during an upgrade.
	KindLeaseCandidates = "leasecandidates"

	// The ranges Services take their cluster IPs from, and each IP taken.
	KindServiceCIDRs = "servicecidrs"
	KindIPAddresses  = "ipaddresses"

	// How a volume reaches a node: the CSI drivers, what each node runs, the
	// attachments between them, and what a class of volume may be changed to.
	KindVolumeAttachments       = "volumeattachments"
	KindVolumeAttributesClasses = "volumeattributesclasses"
	KindCSIDrivers              = "csidrivers"
	KindCSINodes                = "csinodes"
	KindCSIStorageCapacities    = "csistoragecapacities"

	// Certificates the cluster is asked to sign, and the roots it publishes.
	KindCSRs                   = "certificatesigningrequests"
	KindClusterTrustBundles    = "clustertrustbundles"
	KindPodCertificateRequests = "podcertificaterequests"

	// Gang scheduling, and the eviction API that asks a pod's responders
	// before it evicts. All of these are new and may be switched off.
	KindWorkloads          = "workloads"
	KindPodGroups          = "podgroups"
	KindCompositePodGroups = "compositepodgroups"
	KindEvictionRequests   = "evictionrequests"
	KindEvictions          = "evictions"

	// Dynamic resource allocation: GPUs and other devices, claimed the way a
	// volume is.
	KindDeviceClasses              = "deviceclasses"
	KindResourceClaims             = "resourceclaims"
	KindResourceClaimTemplates     = "resourceclaimtemplates"
	KindResourceSlices             = "resourceslices"
	KindDeviceTaintRules           = "devicetaintrules"
	KindResourcePoolStatusRequests = "resourcepoolstatusrequests"

	// The API server's own configuration: what it aggregates, how it shares
	// its capacity out, and the versions it stores objects at.
	KindAPIServices                 = "apiservices"
	KindFlowSchemas                 = "flowschemas"
	KindPriorityLevelConfigurations = "prioritylevelconfigurations"
	KindStorageVersions             = "storageversions"
	KindStorageVersionMigrations    = "storageversionmigrations"

	// Not a Kubernetes kind: Helm keeps its releases in Secrets, and this one is
	// served by decoding them rather than by watching a resource. See helm.go.
	KindHelmReleases = "helmreleases"
)
