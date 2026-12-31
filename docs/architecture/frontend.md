# Frontend Architecture

## Main views

### Authentication
- Sign in/out.
- Role-aware navigation.

### Developer dashboard
- List owned environments.
- Request environment.
- View provisioning progress and errors.
- View OS profile, project, resources, state, SSH instructions, and application URLs.
- Start/stop/restart/delete own environment.
- View application status and logs where available.

### Admin dashboard
- Overview of host capacity and Ojiver service health.
- All developers and projects.
- All environments and lifecycle states.
- Environment details and access routes.
- Port allocations and application status.
- Start/stop/restart/delete actions.
- Audit history.

## UI rules

- Always show environment state clearly.
- Distinguish environment status from Cloudflare tunnel status and application status.
- Do not display secrets after initial issuance.
- Confirm destructive actions.
- Show provisioning operation progress and actionable errors.
- Never let frontend role checks replace backend authorization.

## Suggested frontend structure

```text
src/
  app/
  components/
  features/
    auth/
    developers/
    projects/
    environments/
    applications/
    admin/
  services/
  types/
```
