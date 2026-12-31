# Backend Architecture

## Responsibilities

- Authentication and role checks.
- Developer/project/environment ownership.
- Environment request validation.
- Provisioning orchestration and state transitions.
- Host Docker Engine communication through a dedicated adapter.
- Inner Docker health checks.
- Port allocation and gateway route management.
- Application discovery/status where supported.
- Audit events and operational logs.

## Suggested service boundaries

- `AuthService`
- `DeveloperService`
- `ProjectService`
- `EnvironmentService`
- `ProvisioningService`
- `DockerHostAdapter`
- `EnvironmentHealthService`
- `PortAllocationService`
- `GatewayRouteService`
- `TunnelStatusService`
- `AuditService`

## Docker adapter rules

- Use the official Docker SDK for Python or direct Engine API behind one interface.
- Configure the host Docker endpoint from deployment configuration.
- Do not accept arbitrary Docker API paths or arbitrary container options from the frontend.
- Apply an allowlist of image profiles, capabilities, mounts, networks, and resource limits.
- Attach Ojiver ownership labels to every managed host container and volume.
- Never expose the Docker socket to the frontend or developer environment.
- Time out operations and handle Docker daemon errors explicitly.

## Provisioning worker

Provisioning should run as a background job rather than blocking an HTTP request. API returns an operation/environment ID; frontend polls or receives updates. Job execution must be idempotent and safe to retry.

## Security

Every environment operation must check:
1. User is authenticated.
2. User is admin or owns the target environment.
3. Requested operation is valid for current state.
4. Resource is an Ojiver-managed resource, verified by labels and database mapping.

Do not trust a developer-supplied container ID, image name, host port, or route target without validating it against database records and policy.
