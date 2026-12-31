# System Architecture

**Status:** Proposed baseline

## 1. High-level components

1. **Frontend:** Admin and developer web dashboards.
2. **Backend/API:** Authentication, authorization, environment orchestration, project metadata, port allocation, and audit operations.
3. **Docker adapter:** The only component permitted to communicate with the host Docker Engine.
4. **Environment images:** Approved Ubuntu/Debian-based images containing the tools needed to start an inner Docker daemon and provide developer access.
5. **Inner Docker daemon:** Runs inside each developer environment and manages that developer's application containers.
6. **Gateway:** Routes approved HTTP/HTTPS application traffic to the correct environment/application.
7. **Cloudflare Tunnel:** Provides outbound-origin remote connectivity from the host to Cloudflare.
8. **Database:** Stores users, projects, environments, port allocations, routes, and audit events.

## 2. Control plane vs workload plane

### Control plane
Ojiver frontend, backend, database, Docker adapter, gateway configuration manager, and tunnel integration.

### Workload plane
Developer environment containers and the application containers managed by each environment's inner Docker daemon.

The backend controls the host Docker Engine. Developers must not receive host Docker socket access.

## 3. Provisioning sequence

1. API validates developer and project ownership.
2. API validates requested resource limits and allowed image profile.
3. API creates an environment row in `REQUESTED`.
4. Provisioning worker changes state to `PROVISIONING`.
5. Docker adapter pulls/uses the pinned image.
6. Docker adapter creates the environment with a unique name and labels.
7. Container starts with its inner daemon.
8. Readiness worker checks daemon health and required services.
9. Network manager registers private connectivity and developer access route.
10. State changes to `READY`; developer receives connection details.

On failure, state becomes `FAILED`, error details are recorded, and compensating cleanup removes resources created by the failed attempt.

## 4. Lifecycle state machine

`REQUESTED -> PROVISIONING -> READY`

Other transitions:
- `PROVISIONING -> FAILED`
- `READY -> STOPPING -> STOPPED`
- `STOPPED -> PROVISIONING/STARTING -> READY`
- `READY/STOPPED/FAILED -> DELETING -> DELETED`

Use explicit transition validation. Do not infer state only from a cached database value; reconcile with Docker runtime state.

## 5. Environment identity

Each environment receives:
- Stable Ojiver environment UUID.
- Unique Docker container name, e.g. `ojiver-env-<short-id>`.
- Docker labels for environment ID, developer ID, project ID, and Ojiver ownership.
- Dedicated network membership.
- Dedicated inner Docker daemon data volume.
- A route/access identity independent of the container's current IP.

Never use a container IP as a durable public identity.

## 6. Failure handling

- Docker Engine unavailable: fail provisioning with retryable infrastructure error.
- Image pull failure: preserve diagnostic and allow retry.
- Inner daemon unhealthy: do not mark ready; stop or clean up safely.
- Port allocation conflict: retry allocation transactionally.
- Gateway reload failure: retain previous working config and mark route provisioning failed.
- Cloudflare disconnected: show remote access unavailable while keeping local environment state separate.
- Container removed outside Ojiver: reconciliation marks environment missing and offers repair/recreate workflow.

## 7. Observability

Use structured logs with request ID, environment ID, developer ID, and operation ID. Never log tokens, passwords, private keys, or tunnel credentials.
