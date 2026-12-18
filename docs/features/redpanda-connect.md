---
title: Redpanda Connect on Kubernetes
path: /docs/features/redpanda-connect
---

# Redpanda Connect on Kubernetes

Console can create, edit, start, stop and delete [Redpanda Connect](https://docs.redpanda.com/connect/home/)
pipelines that run on Kubernetes. Pipelines are `Pipeline` resources (`cluster.redpanda.com/v1alpha2`)
that the [Redpanda Operator](https://github.com/redpanda-data/operator-enterprise) deploys. You get the
same pipeline experience as Redpanda Cloud: the visual editor and pipeline diagram, drafts, the
component catalog, live linting, templates, secrets, logs and throughput.

The `Pipeline` resources are the source of truth. A pipeline applied with `kubectl` or a GitOps tool
shows up in Console, and what you change in Console is visible to those tools.

This is an enterprise feature. Console needs an enterprise license, and so does the Redpanda Operator to
run pipelines.

## Architecture

Console does not talk to Kubernetes. It forwards pipeline and secret calls to the Redpanda Operator's
**pipeline API** (`redpanda-operator pipeline-api`), a small service from the operator image that runs
next to Console with its own service account. The pipeline API reads and writes the `Pipeline` resources
and the pipelines' Kubernetes Secrets, and the operator's Connect controller turns the resources into
pods.

```text
browser ──> Console ──(token + user)──> operator pipeline API ──> Kubernetes API <── operator controller
            authorizes the user           verifies the token        Pipeline, Secret,    runs the pods
                                          own service account       TokenReview
```

- Console authorizes every call with its own RBAC (`viewer` to see pipelines, `admin` to change them;
  see [Security](#security)), then forwards it with its token and the user's name, which the pipeline
  API records as a pipeline's creator. Console forwards no browser headers.
- Console's token is a projected token of its service account, issued for the pipeline API's audience
  (`redpanda-pipeline-api`). The kubelet replaces it before it expires, and the pipeline API asks
  Kubernetes about it with a TokenReview and accepts only the service accounts in its `serviceAccounts`.
  A Console outside the cluster uses a shared token instead.
- The pipeline API gets a `ClusterIP` Service and a NetworkPolicy that admits only Console.
- The pipeline API is part of the Redpanda Operator and ships in the operator image, so its mapping to
  the `Pipeline` CRD and its component catalog change together with the CRD and the default Connect
  image. For a `Console` resource with `spec.pipelines`, the operator deploys it next to Console and
  configures Console; see [Deploy with the Redpanda Operator](#deploy-with-the-redpanda-operator). For a
  Console installed otherwise, such as with its Helm chart, [deploy it yourself](#deploy-the-pipeline-api-yourself).

> **Preview.** None of this is released yet. To try it:
>
> - **Redpanda Operator and pipeline API:** build an operator image from the branch `UX-190/pipeline-api`
>   of redpanda-data/operator-enterprise (redpanda-data/operator-enterprise#2155) with `task build:image`
>   in the repository's `nix develop` shell. It tags `localhost/redpanda-operator:dev`; load that into
>   your cluster, for example with `k3d image import`, and install the operator chart from the same
>   branch with `--set image.repository=localhost/redpanda-operator --set image.tag=dev`, so the operator
>   deploys the pipeline API from the same image.
> - **Console Enterprise:** redpanda-data/console-enterprise#858. A push to its branch that changes the
>   backend or frontend builds `redpandadata/console-unstable:UX-190-self-hosted-rpcn-<short commit>` once
>   the run's `docker-build-branch` deployment is approved.
> - **Upgrading from an earlier preview**, which used only a shared token: give the pipeline API's Role
>   `patch` on pipelines instead of `update`, and either keep both sides on the shared `token` or move
>   both to service accounts. A Console that still sends the shared token to a pipeline API with only
>   `serviceAccounts` is refused with `not a service account token for the pipeline API`.

Each part has one job, which is also where to look when something breaks:

| Part | Owns | Does not |
|---|---|---|
| Console | Login, RBAC (`admin` to change pipelines), the UI | Talk to Kubernetes; it has no Kubernetes client at all |
| Pipeline API (Redpanda Operator) | The dataplane pipeline and secret API on `Pipeline` resources: mapping, validation (component catalog, lint, the superuser check), Kubernetes Secrets, pod logs | Log users in or authorize them; it verifies Console's token and trusts the user Console forwards |
| Connect controller (Redpanda Operator) | Running pipelines: Deployments, the lint init container, cluster binding, status | Know about Console |

The pipeline API serves the component list, config schema and lint, as Cloud's pipeline service
does, so they match the Connect image pipelines run and the components it turns off.

### Troubleshooting

Console's messages start with "the Redpanda Operator's pipeline API":

- **`… at <address> is unreachable`**: the pipeline API pod, its Service, or the NetworkPolicy. A pod that
  is not ready has no endpoints, so check its readiness first (see below). Console's
  `redpandaConnect.kubernetes.address` must match the Service, as `host:port` with an optional `http://`
  or `https://` and no path.
- **`… rejected Console's token; check …`**: the pipeline API logs why, as `rejected a call` with a
  `reason`:
  - `not a service account token for the pipeline API`: the token is not for the
    `redpanda-pipeline-api` audience, `tokenFilepath` names another file, or Console sends a shared token
    to a pipeline API with only `serviceAccounts`.
  - `neither the pipeline API's token nor a service account token for it`: the same, with both `token`
    and `serviceAccounts` set on the pipeline API.
  - `not a token of one of the pipeline API's serviceAccounts`, or `<user> is not one of the pipeline
    API's serviceAccounts`: Console runs as a service account the pipeline API does not list.
  - `the token is not for the pipeline API's audience redpanda-pipeline-api`: Kubernetes did not issue
    it for that audience.
  - `the token is not bound to a pod`: the token came from `kubectl create token` or the TokenRequest API
    without a pod; the pipeline API accepts only projected tokens.
  - `the service account token has expired`: Console kept sending an old token because it could not read
    `tokenFilepath`; Console logs `failed to read redpandaConnect.kubernetes.tokenFilepath`.
  - `Kubernetes did not authenticate the token`, followed by Kubernetes' reason, such as a deleted pod.
  - `rejected a call without a bearer token`: Console sent no token, for example because the token file
    is empty.
  - With only a shared token configured, `rejected a call without the pipeline API's token`: the two
    tokens differ.
- **`the pipeline API could not verify the token with Kubernetes; see its log`**: the pipeline API's
  TokenReview failed, for example because the Kubernetes API was unavailable; its log has the error.
  Console's next call tries again.
- **`the pipeline API is verifying too many new tokens; try again`**: more than ten new tokens a second
  reached the pipeline API, which logs `refused to verify new tokens beyond the rate limit`. Console's own
  token is new only every few minutes, so something else is presenting tokens.
- **`… refused Console: <reason>`**: with the pipeline API's `tls.clientCaFile` set, Console sent no client
  certificate (`tls.certFilepath`); otherwise the pipeline API's own service account lacks a permission
  from its Role, which the reason names, or an admission webhook or policy of the Kubernetes API refused
  the change, which the reason then says. A reason of `the pipeline API cannot verify service account
  tokens: its service account may not create tokenreviews` means the ClusterRoleBinding that lets it
  create TokenReviews went away after the pod became ready.
- **`Console does not trust the certificate of the Redpanda Operator's pipeline API at …`**:
  `redpandaConnect.kubernetes.tls.caFilepath` does not hold the CA that signed the pipeline API's
  certificate, or the certificate does not name the address's hostname.
- **`remote error: tls: unknown certificate authority`** or **`bad certificate`**: Console's client
  certificate is not signed by the pipeline API's `tls.clientCaFile`.
- **The pipeline API pod is not ready**: its log says why (`not ready`), usually the Role, a missing
  `Pipeline` CRD, with the secret store on, a Role without the `secrets` rule, or, with `serviceAccounts`,
  the missing ClusterRole that lets it create TokenReviews.
- **A `Console` resource with `spec.pipelines`**: its `PipelineAPIDeployed` condition says whether the
  operator deployed the pipeline API, and why not
  (`kubectl get console <name> -o jsonpath='{.status.conditions}'`).
- **`the Kubernetes API rejected the pipeline API's service account credentials`**: the pipeline API's
  own service account token, not Console's.
- **Who changed a pipeline**: the pipeline API logs every change with the Console user (`pipeline api
  call`, `principal`). Reads are logged too with `logLevel: debug`; failures on the API's side, and calls
  with a wrong token, at warn.
- **A pipeline does not start**: its logs in Console include the lint init container, and
  `kubectl describe rpcn <id>` shows the operator's conditions.
- **Pipelines show no logs, or no crash loops**: the pipeline API logs `pipeline states and logs are
  incomplete until the pipeline API's service account may get and list pods and get pods/log`, at most
  once a minute, when its Role lacks the `pods` or `pods/log` rule.

## Requirements

- The Redpanda Operator with the pipeline API, which no release has yet (see the Preview note), with
  its Connect controller and an enterprise license. From a checkout of the operator branch, with the
  image built there and the license in a Secret:

  ```bash
  kubectl -n redpanda create secret generic redpanda-license --from-file=license=./redpanda.license
  helm upgrade --install redpanda-operator ./operator/chart -n redpanda \
    --set image.repository=localhost/redpanda-operator --set image.tag=dev \
    --set crds.enabled=true \
    --set connectController.enabled=true \
    --set enterprise.licenseSecretRef.name=redpanda-license \
    --set enterprise.licenseSecretRef.key=license \
    --set connectController.image.repository=docker.redpanda.com/redpandadata/connect \
    --set connectController.image.tag=4.124.0
  ```

  The `connectController.image` settings make pipelines run the Connect version the pipeline API's
  catalog and lint describe; operator releases from before the pipeline API default to an older one.

- The pipeline API, running with a service account that may manage pipelines in the
  pipelines' namespace (see [RBAC](#rbac)). The operator deploys it for a `Console` resource with
  `spec.pipelines`.
- Console with an enterprise license, [authentication](#security) enabled, and your user bound to the
  `admin` role in `authorization.roleBindings` to change pipelines. Console needs no Kubernetes
  permissions. It must run as its own service account, not the namespace's default one: pipelines run
  as that one unless they name another, and a pipeline that can mount a token for the pipeline API's
  audience could then call the pipeline API as Console.

## Deploy with the Redpanda Operator

For a `Console` resource, set `spec.pipelines`. The `Console` must be in the namespace of its Redpanda
cluster, which is where pipelines run, and the operator must run its Connect controller:

```yaml
apiVersion: cluster.redpanda.com/v1alpha2
kind: Console
metadata:
  name: redpanda
  namespace: redpanda
spec:
  cluster:
    clusterRef: {name: redpanda}
  pipelines:
    enabled: true
    # The User resource new pipelines authenticate as. On a cluster with SASL, new pipelines are
    # refused without it, unless allowBootstrapUser is true.
    userRef: {name: connect-pipelines}
    # allowBootstrapUser: false
    # The number of pipeline API pods, spread across nodes where possible. More keep Console's pipeline
    # pages available when a node fails.
    # replicas: 1
    # The pipeline API's container resources. Setting them replaces the defaults, which are these:
    # resources:
    #   requests: {cpu: 50m, memory: 64Mi}
    #   limits: {memory: 256Mi}
  # While in preview, the Console Enterprise image from the branch (see the Preview note):
  # image: {repository: redpandadata/console-unstable, tag: UX-190-self-hosted-rpcn-<short commit>}
  # Plus Console's own settings: its license, a login in config.authentication (basic or OIDC; the
  # operator checks it is on), and an admin role binding in config.authorization.roleBindings for
  # the users who change pipelines. Leave config.redpandaConnect and config.secretStore unset: the
  # operator sets them.
```

The operator then:

- deploys the pipeline API from its own image as `<console>-pipeline-api`: a ServiceAccount, a Role and
  RoleBinding with the permissions in [RBAC](#rbac), a ConfigMap with its config, a Deployment with
  `replicas` pods spread across nodes, a Service and a NetworkPolicy that admits only Console;
- generates a self-signed certificate for the pipeline API's Service, valid for 10 years, in the Secret
  `<console>-pipeline-api-tls`. The pipeline API serves TLS with it, and Console trusts only it for this
  connection. The operator replaces it 30 days before it expires, or when you delete the Secret, and then
  restarts both;
- creates a ClusterRole and ClusterRoleBinding, `redpanda-pipeline-api:<namespace>:<console>`, that let it
  create TokenReviews;
- configures the pipeline API with the cluster reference, the User, the Schema Registry address of the
  cluster's Service, which pipelines get as `${REDPANDA_SCHEMA_REGISTRY_URL}`, the Kubernetes secret
  store, and Console's service account as the only caller;
- sets Console's `redpandaConnect.kubernetes`, with an `https://` address, and `secretStore.kubernetes`,
  and mounts a projected token of Console's service account for the pipeline API, and the certificate.

The `PipelineAPIDeployed` condition on the `Console` is `True` once this is done and a pipeline API pod is
available. It is `False`, with a message, for these reasons; for all but `PermissionsFailed` and
`NotReady`, the operator deploys nothing:

- `ConnectControllerDisabled`: the operator does not run its Connect controller. Also set after
  `spec.pipelines` is turned off while the Connect controller is off: see below.
- `UnsupportedCluster`: no `cluster.clusterRef` to a Redpanda in the Console's namespace.
- `UnsupportedServiceAccount`: Console runs as the `default` service account.
- `ConflictingConfig`: `config` sets `redpandaConnect` or `secretStore`.
- `AuthenticationRequired`: neither `config.authentication.basic.enabled` nor
  `config.authentication.oidc.enabled` is true (or set to `true` in `extraEnv` as
  `AUTHENTICATION_BASIC_ENABLED` or `AUTHENTICATION_OIDC_ENABLED`); Console would refuse to start.
- `Invalid`: for example a `userRef` that is not a valid name, or `resources` the Kubernetes API would
  refuse for a container.
- `PermissionsFailed`: the operator could not create the ClusterRole and ClusterRoleBinding for
  TokenReviews, or delete them once `spec.pipelines` is off; the message says why. A deployed pipeline
  API cannot verify Console until they exist.
- `NotReady`: no pipeline API pod is available yet, for example because its image cannot be pulled; its
  Deployment's pods say why.

Turning `spec.pipelines` off, or deleting the `Console`, removes all of it; `Pipeline` resources and
pipeline secrets stay. Turn `spec.pipelines` off before you turn off the Connect controller: an operator
without it does not watch the pipeline API's Role, RoleBinding, NetworkPolicy, ClusterRole and
ClusterRoleBinding, so it leaves them until the Connect controller runs again. Deleting the `Console`
removes them with or without it.

## Deploy the pipeline API yourself

For a Console installed otherwise, such as with its Helm chart, deploy the pipeline API yourself and give
Console a projected token of its service account. These are Console Helm chart values:

```yaml
extraVolumes:
  - name: pipeline-api-token
    projected:
      sources:
        # The kubelet replaces the token before it expires. The API server's minimum is 600 seconds.
        - serviceAccountToken: {audience: redpanda-pipeline-api, expirationSeconds: 600, path: token}
extraVolumeMounts:
  - {name: pipeline-api-token, mountPath: /var/run/secrets/redpanda.com/pipeline-api, readOnly: true}
config:
  redpandaConnect:
    kubernetes:
      enabled: true
      # The pipeline API's Service.
      address: redpanda-connect-api.redpanda.svc:8080
      # Read for every call. The pipeline API's serviceAccounts must name Console's service account,
      # usually <release>-console with the Console chart; check with
      # kubectl get deploy <console> -o jsonpath='{..serviceAccountName}'. Console refuses the
      # service account token Kubernetes mounts for its own API, which is not for this audience.
      tokenFilepath: /var/run/secrets/redpanda.com/pipeline-api/token
      # For a Console outside the cluster, the pipeline API's shared token instead, at least 32
      # characters, for example from the REDPANDACONNECT_KUBERNETES_TOKEN environment variable.
      # token: <shared token>
    # When the pipeline API serves TLS. An https:// address needs this, and an http:// one refuses it.
    # Without TLS, Console logs a warning at startup unless the address is a loopback one: its token
    # would cross the network in clear.
    # tls:
    #   enabled: true
    #   caFilepath: /etc/tls/ca.crt
    #   # A client certificate, when the pipeline API sets tls.clientCaFile:
    #   # certFilepath: /etc/tls/tls.crt
    #   # keyFilepath: /etc/tls/tls.key

  # Optional: pipeline secrets, which the pipeline API keeps as Kubernetes Secrets in the pipelines'
  # namespace. Console offers them only while the pipeline API serves them. The Kubernetes secret
  # store holds pipeline secrets only, so it cannot be combined with secretStore.kafkaConnect or
  # another store, and its name prefix is set on the pipeline API.
  secretStore:
    enabled: true
    kubernetes:
      enabled: true
```

Console reads `redpandaConnect` and `secretStore` at startup only: a config reload keeps the running
values for them, and logs a warning, so that the admin role and the forwarding never disagree.

The pipeline API reads its config file from `--config` (or `CONFIG_FILEPATH`):

```yaml
listen: ":8080"
# The service accounts that may call the API, with a projected token Kubernetes issued them for
# tokenAudience, verified with a TokenReview. The namespace defaults to the pipelines'; set it for a
# Console in another namespace.
serviceAccounts:
  - name: redpanda-console
    # namespace: console
# tokenAudience: redpanda-pipeline-api
# For a Console outside the cluster: a shared token, at least 32 characters.
# REDPANDA_CONNECT_API_TOKEN overrides it, so it can come from a Secret.
# token: <shared token>
kubernetes:
  # Namespace of the Pipeline resources. Defaults to the namespace the pipeline API runs in.
  namespace: redpanda
  # Redpanda resource that new pipelines bind to, so the operator configures their brokers, TLS
  # and SASL. Defaults to the only Redpanda resource in the namespace.
  # clusterRef: redpanda
  # User resource that new pipelines authenticate as. Without it they would use the cluster's
  # bootstrap superuser, so on a cluster with SASL new pipelines are refused unless
  # allowBootstrapUser is set.
  # userRef: connect-pipelines
  # allowBootstrapUser: false
  # Value of ${REDPANDA_SCHEMA_REGISTRY_URL}, which the editor and templates fill in for Schema
  # Registry. Without it, pipelines that use the variable are rejected.
  # https, since the Redpanda chart turns on TLS by default; http on a listener without TLS.
  schemaRegistryUrl: https://redpanda.redpanda.svc.cluster.local:8081
  # Outside a cluster, the pipeline API uses $KUBECONFIG or ~/.kube/config. Both can be overridden:
  # kubeconfig: /path/to/kubeconfig
  # context: my-cluster
secretStore:
  # Console offers secrets when its secretStore.kubernetes is enabled and this is too.
  enabled: true
  # Prefix of the secret IDs pipelines reference.
  # secretNamePrefix: ""
# debug, info, warn or error. At debug the access log also shows reads, such as who listed secrets.
logLevel: info
components:
  # Offer every component and Bloblang function, including those that run programs or read the pod's
  # files (see Security). Off by default.
  allowAll: false
# Reread when the files change, so a renewed certificate is served without a restart.
# tls:
#   enabled: true
#   certFile: /etc/tls/tls.crt
#   keyFile: /etc/tls/tls.key
#   # Require a client certificate signed by this CA, such as Console's tls.certFilepath, on every
#   # call but the probes:
#   # clientCaFile: /etc/tls/client-ca.crt
```

A deployment of the pipeline API. Create its Role, ClusterRole and config first: apply them from
[RBAC](#rbac), and save the config above as `pipeline-api.yaml` and run
`kubectl -n redpanda create configmap redpanda-connect-api --from-file=config.yaml=pipeline-api.yaml`.
The Deployment reads the `config.yaml` key.

```yaml
apiVersion: v1
kind: ServiceAccount
metadata: {name: redpanda-connect-api, namespace: redpanda}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: {name: redpanda-connect-api, namespace: redpanda}
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: redpanda-connect-api}
subjects: [{kind: ServiceAccount, name: redpanda-connect-api, namespace: redpanda}]
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: redpanda-connect-api, namespace: redpanda}
spec:
  selector: {matchLabels: {app: redpanda-connect-api}}
  template:
    metadata: {labels: {app: redpanda-connect-api}}
    spec:
      serviceAccountName: redpanda-connect-api
      containers:
        - name: api
          # The image built from the operator branch; see the Preview note.
          image: localhost/redpanda-operator:dev
          command: ["/redpanda-operator", "pipeline-api", "--config", "/etc/pipeline-api/config.yaml"]
          ports: [{name: http, containerPort: 8080}]
          # /readyz fails until the API has listed Pipelines, the pipeline Secrets with the secret
          # store on, and created a TokenReview once, so a missing CRD, Role or ClusterRole keeps a new
          # pod out of service; after that, a Kubernetes API outage shows on each call instead. With
          # tls.enabled, add `scheme: HTTPS` to both. The check makes up to three Kubernetes API calls.
          readinessProbe: {httpGet: {path: /readyz, port: http}, timeoutSeconds: 5}
          livenessProbe: {httpGet: {path: /healthz, port: http}}
          volumeMounts: [{name: config, mountPath: /etc/pipeline-api}]
      volumes: [{name: config, configMap: {name: redpanda-connect-api}}]
---
apiVersion: v1
kind: Service
metadata: {name: redpanda-connect-api, namespace: redpanda}
spec:
  selector: {app: redpanda-connect-api}
  ports: [{name: http, port: 8080, targetPort: http}]
---
# Only Console reaches the pipeline API. With Console in another namespace, add a namespaceSelector
# for that namespace to the same `from` entry, and its namespace to the API's serviceAccounts.
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: redpanda-connect-api, namespace: redpanda}
spec:
  podSelector: {matchLabels: {app: redpanda-connect-api}}
  policyTypes: [Ingress]
  ingress:
    - from: [{podSelector: {matchLabels: {app.kubernetes.io/name: console}}}]
      ports: [{port: 8080}]
```

## How pipelines map to Pipeline resources

| Console | `Pipeline` resource |
|---|---|
| ID | `metadata.name`, generated from the display name with a random suffix |
| Name, description, tags | `spec.displayName`, `spec.description`, `spec.tags` |
| Compute units | `spec.resources`; one unit is 100m CPU and 400MB of memory, as in Redpanda Cloud |
| Stop and start | `spec.paused`; see [Pipelines that end](#pipelines-that-end) |
| Draft | `spec.paused: true` plus the `console.redpanda.com/draft` annotation; the operator runs no pods for it |
| Created by | the `console.redpanda.com/created-by` annotation |
| Last updated | the latest change to the resource by any field manager, including `kubectl` and GitOps tools |
| State | the operator's phase and conditions, plus the pods: lint failures, crash loops and unschedulable pods are errors with a message |

Console only writes the fields above. Everything else, such as replicas, scheduling, plugins and your
own `valueSources`, is kept when you edit a pipeline in Console.

### Pipelines that end

The operator runs a pipeline as a Deployment, and a Deployment restarts a pod whose Connect process
exits. A pipeline whose inputs end, such as one with `read_until` or a `generate` input with a `count`,
therefore runs again from the start after it finishes, with Kubernetes' restart backoff, instead of
stopping. Each run can write its data again. Console does not offer stop conditions on Kubernetes for this
reason; stop such a pipeline yourself once it is done.

### Secrets and contextual variables

Pipelines reference secrets as `${secrets.NAME}` and use the contextual variables of Redpanda Cloud,
such as `${REDPANDA_BROKERS}`, so templates and configurations written for Cloud work unchanged, apart
from the `tls` blocks described below. The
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
cannot provide, the operator's `RPK_*` variables on a pipeline with no cluster binding, and a
`${CONSOLE_SECRET_NAME}` written directly. Other variables, such as `${HOSTNAME}`, are left to the pod.

The operator merges the cluster's TLS settings only into a top-level `input.redpanda`, `output.redpanda`
and the shared `redpanda:` block, and only where the block sets no `tls` of its own. A configuration from
Cloud often has `tls: {enabled: true}` there, which keeps the cluster's CA out, so Connect fails with
`x509: certificate signed by unknown authority` on a cluster with a private CA; remove that `tls` to use
the cluster's settings. A `redpanda` component that Console inserts anywhere else, such as inside a
`broker`, `switch`, `fallback` or `read_until`, or as a resource, gets
`tls: {enabled: ${RPK_TLS_ENABLED:false}, root_cas_file: ${RPK_TLS_ROOT_CAS_FILE:}}` from the variables
the operator sets; add the same to one you write there yourself. Components whose brokers you name,
such as `kafka_franz` or `redpanda_migrator`, get `tls: {enabled: true}`, which trusts the system CAs:
they usually connect to another cluster. To point one at the bound cluster, set
`seed_brokers: [${REDPANDA_BROKERS}]` and that same `tls`. On a cluster that requires client
certificates, add `client_certs: [{cert_file: ${RPK_TLS_CERT_FILE}, key_file: ${RPK_TLS_KEY_FILE}}]`
yourself: Console cannot tell whether the cluster needs them, and empty paths would break clusters that
do not.

The operator sets no TLS for Schema Registry. On a cluster whose Schema Registry uses a private CA, add
`tls: {root_cas_file: ${RPK_TLS_ROOT_CAS_FILE:}}` to the `schema_registry_encode` and
`schema_registry_decode` processors, and also `enabled: ${RPK_TLS_ENABLED:false}` to the
`schema_registry` input and output. That file is the CA of the cluster's Kafka API, which the Redpanda
chart also signs Schema Registry's certificate with by default.

### Components and templates

The component catalog, the editor's schema and linting come from the pipeline API, and follow the Connect
version the operator deploys by default (4.124 on the operator branch; a test there fails if the two drift
apart). That is the full component set, including enterprise components such as
the CDC inputs, which run on the license the operator passes to pipeline pods, except the components that
run programs or read the pod's files (see [Security](#security)). A template is offered only when the
catalog has its components.

Console does not know components from another `spec.image` or from `spec.rpcPlugins`, so saving a pipeline
that uses them fails linting. Manage such a pipeline with `kubectl`.

The operator creates no Service for a pipeline. A pipeline that listens, such as the HTTP template on port
8080 (Connect's own server keeps 4195), needs one that selects `app.kubernetes.io/instance: <pipeline id>`.

### GitOps

Console's edits reach a `Pipeline` resource through the pipeline API, like any other client's, with the
`redpanda-console` field manager. A GitOps tool that owns the resource reverts Console's changes on its
next sync, so manage a pipeline in one place.

## Logs

The pipeline API reads a pipeline's logs from its pods, including the `lint` init container that checks
the configuration before the pipeline starts, and the previous run of a container that crashed.
Kubernetes removes the pods of a stopped pipeline, so a stopped pipeline has no logs.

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

## Security

A pipeline runs whatever components its configuration names, inside your Kubernetes cluster, with the
pipeline's Kafka identity. Treat changing a pipeline like deploying code. Console and the pipeline API
enforce this:

- **Console's token.** The pipeline API accepts a projected token Kubernetes issued, bound to a pod, to
  one of its `serviceAccounts` for its audience: Console's, which expires within ten minutes and stops
  working within a minute of its pod being deleted. It also accepts its shared `token` when that is set,
  so leave it unset in the cluster. Console still tells the pipeline API which user a call is for, so
  whoever can use Console's service account, such as by reading the Console pod's files or running a pod
  as it, can act as any Console user.
- **Login required.** Console refuses `redpandaConnect.kubernetes` without authentication, because
  Console's RBAC only applies to a logged-in user. `insecureAllowUnauthenticated` exists for local
  development and logs a warning; never set it elsewhere.
- **Admin role to change pipelines.** With `redpandaConnect.kubernetes` on, creating, changing,
  starting, stopping and deleting a pipeline needs the `admin` role, and so does changing a secret when
  the Kubernetes secret store is on, since a secret's value ends up in the pipelines that use it.
  Viewing pipelines and their logs needs `viewer`. Logs can contain message data. The UI still shows
  pipeline actions to users without `admin`; they fail with a permission error.
- **No local programs or files.** Pipelines cannot use what runs programs or reads the pod's files,
  which include its service account token, into messages or queries: the `awk`, `command`, `subprocess`,
  `wasm`, `redpanda_data_transform` and `javascript` processors, the `file`, `csv`, `parquet`,
  `subprocess` and `dynamic` inputs, the `file`, `subprocess` and `dynamic` outputs, the `file` cache,
  the SQL components' `init_files`, the Ollama processors' `download_url`, and the `file()` and
  `file_rel()` functions. The editor does not offer them, and saving or starting a pipeline rejects
  them, also when a secret or variable value would add them; so does changing or creating a secret that a
  running pipeline uses. YAML anchors, aliases and merge keys (`<<`) are refused too, because the checks
  cannot see through them, and so are keys set more than once in a mapping, of which Connect uses only
  the last, and Connect's `http.debug_endpoints`, which serves the configuration, secret values included,
  without authentication. The pipeline API's `components.allowAll` turns all of this off.
  Fields that load certificates and keys, such as `tls.root_cas_file`, still read the pod's files to
  connect.
- **No superuser by default.** On a cluster that may use SASL, creating or starting a pipeline without a
  `userRef`, or changing the configuration of a running one, is refused unless the pipeline API sets
  `kubernetes.userRef` or `allowBootstrapUser`. Give that User only the ACLs pipelines need: a pipeline
  can read its own credentials and send them anywhere its configuration can reach.
- **Secrets.** A pipeline can use any secret in the store, and a pipeline that logs a secret shows it to
  everyone who can view pipelines.

These checks run when Console saves or starts a pipeline or changes a secret; they are not a sandbox.
Whoever can write `Pipeline` resources or Secrets in the namespace directly can run anything the Connect
image can. The isolation comes from the namespace hardening below.

The pipeline API's service account can read every Secret in the pipelines' namespace, because Kubernetes
cannot limit `list` to the store's own. Console itself has no Kubernetes access.

Harden the pipelines' namespace:

- A NetworkPolicy for the pipeline pods (`app.kubernetes.io/name: redpanda-connect`) that allows only the
  brokers, Schema Registry and the systems pipelines connect to, and blocks the cloud metadata endpoint
  (`169.254.169.254`) and the Kubernetes API.
- `automountServiceAccountToken: false` on the namespace's default ServiceAccount, which pipelines use
  unless `spec.serviceAccountName` names another. Without it, every pipeline pod has that account's token.
- A ResourceQuota and LimitRange, so pipelines cannot starve the brokers. Keep the brokers on their own
  nodes. A `Pipeline` must be in its Redpanda cluster's namespace, so this is the brokers' namespace too:
  the `restricted` Pod Security Standard does not fit it, since the Redpanda chart's tuning init container
  is privileged by default.
- Custom roles with the `dataplane_secret_*` permissions can still change secrets; grant them as you
  would `admin`.

## RBAC

The pipeline API's service account needs these permissions in the pipelines' namespace, and, with
`serviceAccounts`, permission to create TokenReviews. Drop the `secrets` rule if you do not use the
Kubernetes secret store. Console needs no Kubernetes permissions. The operator creates the same for a
`Console` with `spec.pipelines`.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: redpanda-connect-api
  namespace: redpanda
rules:
  - apiGroups: [cluster.redpanda.com]
    resources: [pipelines]
    verbs: [get, list, create, patch, delete]
  - apiGroups: [cluster.redpanda.com]
    resources: [redpandas]
    verbs: [get, list]
  - apiGroups: [""]
    resources: [pods]
    verbs: [get, list]
  - apiGroups: [""]
    resources: [pods/log]
    verbs: [get]
  - apiGroups: [""]
    resources: [secrets]
    verbs: [get, list, create, update, delete]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: redpanda-connect-api-tokenreviews
rules:
  - apiGroups: [authentication.k8s.io]
    resources: [tokenreviews]
    verbs: [create]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: redpanda-connect-api-tokenreviews
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: redpanda-connect-api-tokenreviews}
subjects: [{kind: ServiceAccount, name: redpanda-connect-api, namespace: redpanda}]
```

Access to pipelines in Console follows Console's own [RBAC](https://docs.redpanda.com/streaming/current/manage/security/authorization/rbac/):
viewing pipelines and their logs needs the `viewer` role, and changing them, or a secret in the
Kubernetes secret store, needs `admin` (see [Security](#security)).
