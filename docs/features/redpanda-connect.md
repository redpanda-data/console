---
title: Redpanda Connect on Kubernetes
path: /docs/features/redpanda-connect
---

# Redpanda Connect on Kubernetes

Console can create, edit, start, stop and delete [Redpanda Connect](https://docs.redpanda.com/connect/home/)
pipelines that run on Kubernetes. Pipelines are `Pipeline` resources (`cluster.redpanda.com/v1alpha2`)
that the [Redpanda Operator](https://github.com/redpanda-data/redpanda-operator) deploys. You get the
same pipeline experience as Redpanda Cloud: the visual editor and pipeline diagram, drafts, the
component catalog, live linting, templates, secrets, logs and throughput.

The `Pipeline` resources are the source of truth. A pipeline applied with `kubectl` or a GitOps tool
shows up in Console, and what you change in Console is visible to those tools.

This is an enterprise feature. Console needs an enterprise license, and so does the Redpanda Operator to
run pipelines.

## Requirements

- Redpanda Operator 26.3 or later, with the Connect controller enabled:

  ```bash
  helm upgrade --install redpanda-operator redpanda/operator \
    --set crds.enabled=true \
    --set connectController.enabled=true \
    --set enterprise.licenseSecretRef.name=redpanda-license \
    --set enterprise.licenseSecretRef.key=license
  ```

- Console with an enterprise license, running with a Kubernetes service account that may manage
  pipelines in the pipelines' namespace (see [RBAC](#rbac)), or a kubeconfig.

## Configuration

```yaml
redpandaConnect:
  kubernetes:
    enabled: true
    # Namespace of the Pipeline resources. Defaults to the namespace Console runs in.
    namespace: redpanda
    # Redpanda resource that new pipelines bind to, so the operator configures their brokers, TLS
    # and SASL. Defaults to the only Redpanda resource in the namespace.
    # clusterRef: redpanda
    # User resource that new pipelines authenticate as. Without it they use the cluster's bootstrap user.
    # userRef: connect-pipelines
    # Value of ${REDPANDA_SCHEMA_REGISTRY_URL}. Defaults to the first of schemaRegistry.urls.
    # schemaRegistryUrl: http://redpanda.redpanda.svc.cluster.local:8081
    # Outside a cluster, Console uses $KUBECONFIG or ~/.kube/config. Both can be overridden:
    # kubeconfig: /path/to/kubeconfig
    # context: my-cluster

# Optional: store pipeline secrets as Kubernetes Secrets in the same namespace.
secretStore:
  enabled: true
  kubernetes:
    enabled: true
```

## How pipelines map to Pipeline resources

| Console | `Pipeline` resource |
|---|---|
| ID | `metadata.name`, generated from the display name with a random suffix |
| Name, description, tags | `spec.displayName`, `spec.description`, `spec.tags` |
| Compute units | `spec.resources`; one unit is 100m CPU and 400MB of memory, as in Redpanda Cloud |
| Stop and start | `spec.paused` |
| Draft | `spec.paused: true` plus the `console.redpanda.com/draft` annotation; the operator runs no pods for it |
| Created by | the `console.redpanda.com/created-by` annotation |
| Last updated | the latest change to the resource by any field manager, including `kubectl` and GitOps tools |
| State | the operator's phase and conditions, plus the pods: lint failures, crash loops and unschedulable pods are errors with a message |

Console only writes the fields above. Everything else, such as replicas, scheduling, plugins and your
own `valueSources`, is kept when you edit a pipeline in Console.

### Secrets and contextual variables

Pipelines reference secrets as `${secrets.NAME}` and use the contextual variables of Redpanda Cloud,
such as `${REDPANDA_BROKERS}`, so templates and configurations written for Cloud work unchanged. The
operator runs Connect without a secrets provider, so Console provides the values through
`spec.valueSources`:

- `${secrets.NAME}` is stored as `${CONSOLE_SECRET_NAME}`, with a `valueSources` entry that reads the
  Kubernetes Secret holding `NAME`. Secret values never pass through the pipeline configuration.
- `${REDPANDA_BROKERS}` is stored as `${RPK_BROKERS}`, which the operator sets to the brokers of the
  bound cluster.
- `REDPANDA_PIPELINE_ID`, `REDPANDA_PIPELINE_NAME`, `REDPANDA_ID` and `REDPANDA_SCHEMA_REGISTRY_URL`
  become inline `valueSources`.

The `console.redpanda.com/managed-value-sources` annotation lists what Console manages, so reading a
pipeline reverses exactly those rewrites and leaves values you declared yourself alone.
`${REDPANDA_REGION}` has no self-hosted value.

Saving or starting a pipeline rejects the variables its pod will not have: a `${secrets.NAME}` with no
secret (pipelines read secrets only from the Kubernetes secret store), a contextual variable Console
cannot provide, and the operator's `RPK_*` variables on a pipeline with no cluster binding. Other
variables, such as `${HOSTNAME}`, are left to the pod.

The operator merges the cluster's TLS settings only into a top-level `input.redpanda`, `output.redpanda`
and the shared `redpanda:` block. For other components, such as `kafka_franz`, Console generates
`tls: {enabled: ${RPK_TLS_ENABLED:false}, root_cas_file: ${RPK_TLS_ROOT_CAS_FILE:}}` from the
variables the operator sets.

### Components and templates

The component catalog, the editor's schema and linting follow Redpanda Connect 4.119, the version Redpanda
Operator 26.3 deploys by default. That is the full component set, including enterprise components such as
the CDC inputs, which run on the license the operator passes to pipeline pods. A template is offered only
when the catalog has its components.

Console does not know components from another `spec.image` or from `spec.rpcPlugins`, so saving a pipeline
that uses them fails linting. Manage such a pipeline with `kubectl`.

### GitOps

Console edits a `Pipeline` resource like any other client, with the `redpanda-console` field manager. A
GitOps tool that owns the resource reverts Console's changes on its next sync, so manage a pipeline in
one place.

## Logs

Console reads a pipeline's logs from its pods, including the `lint` init container that checks the
configuration before the pipeline starts, and the previous run of a container that crashed. Kubernetes
removes the pods of a stopped pipeline, so a stopped pipeline has no logs.

## Throughput

The pipeline page shows throughput when Console's observability service is configured with a Prometheus
that scrapes the pipeline pods, for example through the PodMonitor the operator creates with
`connectController.monitoring.enabled`. Pipeline pods are named after the pipeline:

```yaml
observability:
  enabled: true
  prometheus:
    address: http://prometheus-operated.monitoring.svc:9090
    queries:
      - name: connect_input_received
        description: Pipeline Input Received
        tags: {component: redpanda-connect}
        legend: Input Received
        promQL: |
          sum(input_received{namespace="redpanda", pod=~"{{ .filters.pipeline_id }}-[a-z0-9]+-[a-z0-9]+"})
        filters:
          - key: pipeline_id
            description: Pipeline ID
            pattern: ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$
      - name: connect_output_sent
        description: Pipeline Output Sent
        tags: {component: redpanda-connect}
        legend: Output Sent
        promQL: |
          sum(output_sent{namespace="redpanda", pod=~"{{ .filters.pipeline_id }}-[a-z0-9]+-[a-z0-9]+"})
        filters:
          - key: pipeline_id
            description: Pipeline ID
            pattern: ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$
```

## RBAC

Console's service account needs these permissions in the pipelines' namespace. Drop the `secrets` rule
if you do not use the Kubernetes secret store.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: redpanda-console-connect
  namespace: redpanda
rules:
  - apiGroups: [cluster.redpanda.com]
    resources: [pipelines]
    verbs: [get, list, watch, create, update, patch, delete]
  - apiGroups: [cluster.redpanda.com]
    resources: [redpandas]
    verbs: [get, list]
  - apiGroups: [""]
    resources: [pods, pods/log]
    verbs: [get, list]
  - apiGroups: [""]
    resources: [secrets]
    verbs: [get, list, create, update, delete]
```

Access to pipelines in Console follows Console's own [RBAC](https://docs.redpanda.com/streaming/current/manage/security/authorization/rbac/):
viewing pipelines and their logs needs view access to Redpanda Connect, and changing them needs edit
access.
