# Scheduling module

The reusable module lives in `server/scheduling` and `client/src/components/scheduling`. Reign's adapter in `server/reign-scheduling.ts` injects the tenant, session authorization and rate limiter. The standalone OpenAPI contract is in `openapi.yaml` for import into Scalar and the LaunchWorx API gateway.

## Integration

1. Apply the versioned SQL migration using the host's migration runner.
2. Construct `SchedulingStore(pool, trustedTenantId)` with a PostgreSQL pool. Mount `schedulingRouter(store, authorizationMiddleware, bookingRateLimiter)` under the desired API prefix. Tenant identity must come from trusted server configuration or authenticated routing.
3. Import `Scheduler` with its endpoint prefix. Use booking mode publicly and management mode within an authenticated workspace. Styles are scoped to `sw-scheduler`.
4. Configure the gateway's authentication, CSRF protections, rate limits and tenant isolation. Import the OpenAPI contract into Scalar and adjust its server URL to the gateway route. Scalar displays the contract; the host gateway handles routing.

## Behavior

Admins create appointment types with fixed durations and IANA timezones, then publish explicit availability windows. Customers select a day and time and receive a booking reference. Resource-scoped database locks serialize booking and window changes, preventing overlapping confirmed reservations through this API. Request UUIDs support safe retries. Staff can cancel bookings and withdraw windows. Existing bookings remain when a window is withdrawn.

## Boundaries

This initial version uses explicit windows. Recurring hours, travel buffers, multi-resource appointments, customer self-service rescheduling, email delivery, external calendar sync and SACI chat retrieval of live slots remain unimplemented. The host must configure a real authentication and authorization policy. Reign currently uses administrator-only management. Booking contact data stays in the host database and is never returned by public availability endpoints.

## Verification

Use a dedicated test database and run the host's migration and CI suites. Before staging deployment, back up the database and verify concurrent bookings, timezone transitions and tenant isolation. Review privacy and retention settings for booking contact data. The feature branch depends on the Reign SACI context-library branch.
