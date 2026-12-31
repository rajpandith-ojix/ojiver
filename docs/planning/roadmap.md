# Ojiver Roadmap

## Phase 0 — Documentation and decisions
- [ ] Confirm host OS and Docker Engine mode.
- [ ] Confirm trusted-team MVP scope.
- [ ] Review/accept proposed ADRs.
- [ ] Confirm framework and deployment choices.

## Phase 1 — Docker proof of concept
- [ ] Inspect host Docker Engine and API connectivity.
- [ ] Build pinned Ubuntu DinD image.
- [ ] Start one environment through Docker SDK.
- [ ] Verify inner daemon health.
- [ ] Build/run a sample application inside inner Docker.
- [ ] Clean up environment and persistent data safely.
- [ ] Repeat with a second environment using the same internal application port.

## Phase 2 — Backend foundation
- [ ] Create FastAPI project and configuration.
- [ ] Add database and migrations.
- [ ] Add users, projects, environments, profiles, operations.
- [ ] Add Docker host adapter.
- [ ] Add provisioning worker and state machine.
- [ ] Add ownership and admin authorization.

## Phase 3 — Network and remote access
- [ ] Create environment network model.
- [ ] Implement port allocator and conflict tests.
- [ ] Implement gateway route manager.
- [ ] Expose gateway through Quick Tunnel for development.
- [ ] Design named tunnel and Access setup.
- [ ] Implement separate SSH access flow.

## Phase 4 — Frontend
- [ ] Authentication.
- [ ] Developer project/environment screens.
- [ ] Environment request and progress.
- [ ] Admin environment inventory.
- [ ] Application and route views.

## Phase 5 — Hardening and operations
- [ ] Security review of DinD isolation.
- [ ] Resource and storage quotas.
- [ ] Audit logging.
- [ ] Backup/restore.
- [ ] Failure recovery and reconciliation.
- [ ] Monitoring and operational documentation.

## Phase 6 — Pilot
- [ ] Run two-developer end-to-end test.
- [ ] Verify same internal port in separate environments.
- [ ] Verify no cross-developer access.
- [ ] Verify remote application routing.
- [ ] Verify stop/delete cleanup.
