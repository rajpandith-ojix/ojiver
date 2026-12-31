# Product Requirements Document — Ojiver

**Status:** Draft baseline  
**Product:** Ojiver  
**Purpose:** Self-hosted developer environment provisioning and management

## 1. Problem

A team has one physical PC/server with Docker already installed. Developers need separately managed Linux-based environments where they can deploy applications without manually configuring a server for every project.

## 2. Product goal

Ojiver provides a web interface and backend service to:
- Accept environment requests from developers.
- Create Linux userspace environments through the host Docker Engine.
- Provide each environment with a preconfigured inner Docker daemon.
- Give developers controlled remote access.
- Route application traffic without cross-environment port collisions.
- Let an administrator see and manage all environments, their developers, and project details.

## 3. Primary actors

### Administrator
- Views all developers and environments.
- Creates, starts, stops, restarts, and deletes environments.
- Views project details, resource usage, ports, and application status.
- Revokes access and reviews audit history.

### Developer
- Requests an environment for a project.
- Views only their own environments.
- Connects using an assigned remote access method.
- Uses the inner Docker daemon to build and run applications.
- Views their application status, logs, and URLs.

## 4. Core user journey

1. Developer signs in.
2. Developer submits project name, OS image/profile, CPU, memory, and storage request.
3. Ojiver validates permissions and available host capacity.
4. Ojiver creates an environment record in `PROVISIONING`.
5. Ojiver asks the host Docker Engine to create the environment from an approved image.
6. The environment starts its inner Docker daemon.
7. Ojiver performs readiness checks and configures developer access.
8. Ojiver allocates remote routes/ports and registers them.
9. Environment becomes `READY`.
10. Developer connects and deploys applications using inner Docker.
11. Ojiver discovers/tracks application containers and routes approved ports.
12. Administrator can manage the environment and inspect project ownership.

## 5. MVP functional requirements

### Identity and ownership
- `FR-001`: Support administrator and developer roles.
- `FR-002`: Every environment must have one owning developer and project metadata.
- `FR-003`: Developers can list and operate only their own environments.
- `FR-004`: Administrators can list and manage all environments.

### Environment lifecycle
- `FR-010`: Create an environment from an approved OS/DinD image profile.
- `FR-011`: Apply CPU and memory limits and record requested storage.
- `FR-012`: Start, stop, restart, inspect, and delete environments.
- `FR-013`: Track states: `REQUESTED`, `PROVISIONING`, `READY`, `STOPPING`, `STOPPED`, `FAILED`, `DELETING`, `DELETED`.
- `FR-014`: Do not report `READY` until the inner Docker daemon and required access checks pass.
- `FR-015`: Capture provisioning errors and allow safe retry.

### Docker integration
- `FR-020`: Communicate with the host Docker Engine through a backend-only Docker adapter.
- `FR-021`: Use approved, versioned environment images.
- `FR-022`: Start and health-check an inner Docker daemon.
- `FR-023`: Never mount the host Docker socket into developer environments.
- `FR-024`: Developers use only their environment's inner Docker daemon.

### Networking and remote access
- `FR-030`: Give each environment a unique remote identity/route.
- `FR-031`: Allow repeated internal ports across separate environments.
- `FR-032`: Prevent duplicate external host port allocations.
- `FR-033`: Route application requests through a controlled gateway.
- `FR-034`: Keep inner Docker daemon APIs private.
- `FR-035`: Support Cloudflare Quick Tunnel for development and document its temporary URL limitations.
- `FR-036`: Design stable remote access using a named Cloudflare Tunnel and Access policies for production-like use.
- `FR-037`: Treat SSH and HTTP application access as separate routing protocols/configurations.

### Administration and observability
- `FR-040`: Show developer name, project, OS profile, state, creation time, resource requests, and access details.
- `FR-041`: Show application containers and their status where discoverable.
- `FR-042`: Show assigned external ports/routes.
- `FR-043`: Record lifecycle and administrative actions in an audit log.
- `FR-044`: Display Docker/provisioning errors without exposing secrets.

## 6. Non-functional requirements

- `NFR-001`: Enforce authorization server-side on every resource operation.
- `NFR-002`: Isolate developer environments and their data.
- `NFR-003`: Avoid host port collisions.
- `NFR-004`: Make provisioning idempotent or safely recoverable after partial failure.
- `NFR-005`: Keep secrets out of logs and source control.
- `NFR-006`: Provide actionable logs for provisioning and routing failures.
- `NFR-007`: Support a single-host deployment initially.
- `NFR-008`: Document host resource limits and reserve capacity for the host and Ojiver services.

## 7. Explicit MVP boundaries

- Initial use is for a small, trusted development team.
- Environments are Docker containers with Linux userspace, not full VMs; they share the host kernel.
- Standard privileged DinD is not considered a strong multi-tenant security boundary.
- No public signup or untrusted customer tenancy in the initial MVP.
- No Kubernetes cluster or multi-host scheduler in the initial MVP.
- No guarantee of permanent Quick Tunnel URLs.
- No public exposure of Docker daemon APIs.

## 8. Acceptance criteria for first end-to-end demo

- Admin can see a developer and a requested project.
- Developer can request one Ubuntu-based environment.
- Ojiver creates it through the host Docker Engine.
- Inner Docker daemon passes a health check.
- Developer can build and run a sample app using the inner daemon.
- A second environment can use the same internal app port without collision.
- Gateway routes each app to the correct environment.
- Admin can stop and delete an environment.
- Cleanup removes its route and port allocation without affecting another developer.
