# Road limits and speeding — AB#87

## Current state

TomTom is the optional prototype adapter and is disabled by default.
The backend has been tested with a configured evaluation key. Live adapter
checks returned 70 km/h on the public Netherlands example and 80 km/h on an
11-point synthetic Hespeler Road trace. These checks establish access and
parsing on those sections; they do not establish measured phone accuracy,
posted-sign agreement or broad Canadian coverage. AB#87 remains In Progress.

The rule-based startup path from PR #51 now calls the adapter when explicitly
enabled. Automatic execution is provided by PR #52; assessment display is in
PR #53. The standalone adapter and detector do not calculate an overall score.
Missing preparation or coverage still produces an insufficient assessment.

## Provider feasibility (checked 2026-11-22)

| Candidate | Findings | Decision |
| --- | --- | --- |
| Google Roads | Its speed-limit service requires an Asset Tracking license. A normal map key does not establish access. | No assumed access. |
| TomTom Maps Snap to Roads | Trace matching supplies road attributes including maximum speed limits and match confidence. Published pricing lists 2,500 free monthly requests; actual account entitlement must be checked. | Implement optional adapter; verify locally before activation. |
| TomTom Orbis Snap to Roads | Published introduction currently limits coverage to the USA. | Do not substitute its endpoint for Canadian tests. |
| OSRM | Route-speed annotations describe routing/travel speeds; they must not be treated as verified posted road limits. | No speed-limit fallback. |

Official references:
- https://developers.google.com/maps/documentation/roads/speed-limits
- https://docs.tomtom.com/pricing
- https://docs.tomtom.com/snap-to-roads-api/documentation/product-information/introduction
- https://docs.tomtom.com/snap-to-roads-api/documentation/snap-to-roads-api/synchronous-snap-to-roads
- https://docs.tomtom.com/snap-to-roads-api/documentation/tomtom-orbis-maps/v1/product-information/introduction
- https://project-osrm.org/docs/v26.6.1/http.html

Map coverage alone does not prove speed-limit coverage. Before enabling, check
Cambridge/Kitchener/Waterloo roads against posted signs using ordinary safe
recordings, including parallel roads, ramps and limit changes. Record known vs
unknown coverage, account quota and response behavior. Do not generate speeding
on public roads for testing; use synthetic speed values.

## Access, attribution and retention gate

The account holder must review the applicable developer/API agreement, required
TomTom and third-party attribution, and permission to retain road attributes or
derived events alongside trips. These account-specific permissions have **not**
been confirmed. Do not infer caching rights from a navigation SDK's cache docs
or from a generic website agreement. Do not enable persistence or public display
until the applicable requirements are recorded.

Reference entry points:
- https://docs.tomtom.com/ (account and product terms)
- https://www.tomtom.com/en-ca/legal/terms-of-use/ (notes that additional product terms may apply)
- https://download.tomtom.com/open/legal/third-party-product-terms-eula-2026-06.pdf

This implementation does not cache or persist provider responses. The transient
assessment includes source information for a future permitted display/storage
integration. Request/response contents, exact traces, provider errors and keys
are not logged. Sending saved GPS traces to a provider must be covered by the
app's disclosed data flow before production activation.

## Configuration and use

Store the key in backend environment configuration only:

```dotenv
TOMTOM_SPEED_LIMITS_ENABLED=false
TOMTOM_API_KEY=
```

Never use an `EXPO_PUBLIC_` variable for this key, commit it, paste it into chat,
or include request URLs in error logs. Creating a key does not enable live
scoring by itself. After account/coverage checks, a backend caller may create
one provider instance with `createConfiguredSpeedLimitProvider()` and call
`assessSpeeding(savedTrip, provider)`. Only authenticated, owned, finalized trips
may reach that caller; this PR adds no externally callable endpoint.

The fixed HTTPS POST endpoint is `https://api.tomtom.com/snapToRoads/1`.
Requests send GPS coordinates and original timestamps; redirects are rejected.
Each batch has at most 250 points and ten kilometres of observed displacement,
with one overlapping point at bounded batch seams. Poor fixes and GPS gaps over
five seconds break the trace. Single-point segments remain unknown. Observed
path length is a batching heuristic, not a guarantee of reconstructed road
length; provider rejections remain unknown.

The default per-assessment budget is 50 sequential calls, with eight seconds per
request and a two-MiB response ceiling. No automatic retries occur. The first
HTTP/network/timeout error stops later requests. Rate-limit responses return
`rate_limited`; other failures return safe reasons. The request budget does not
enforce monthly/account-wide usage or QPS across workers. Before activation,
add shared request scheduling/account budget controls for the intended worker
concurrency; use provider-side quotas as well. No paid overage is authorized.

## Matching and event rules

A known limit requires a matched road, confidence at least 0.9, a projected
point within 20 metres, a positive maximum limit in kmph or mph, and GPS accuracy
at most 30 metres. mph converts by 1.609344 without rounding. These confidence
and distance settings are conservative prototype choices, not proof of the
correct road. Missing, malformed, recommended-only, off-road, ferry and
uncertain matches remain unknown. Conflicting batch-seam roads/limits are
unknown. There is no universal default limit and no routing-speed substitution.

The detector binds limits to normalized GPS timestamps. Evidence older than
five minutes since retrieval, or with a future retrieval timestamp, is unknown.
Retrieval freshness does not prove the underlying map's real-world freshness.
A verified data-version/historical-limit policy is still needed for production.

For each adjacent GPS pair, require known accuracy/speed, at most five seconds
between samples and the same known road/limit at both ends. Road/limit crossings
are unknown for that interval; qualification restarts on the new road. Require
both endpoint speeds to exceed limit + 5 km/h continuously for at least five
seconds. Three fully observed seconds at/below that tolerance end an episode.
Short dips keep one episode but do not add speeding seconds. Crossing intervals
are not counted as speeding. Event times delimit observed speeding, excluding
recovery padding; events include peak speed, road limit, road ID and location.

Coverage uses intervals, never counts: total trip time, usable GPS time, known
limit time, unknown time, and usable moving/known moving time. A moving interval
requires positive GPS speed at both endpoints. Its ratio is null with no moving
time. Unobserved trip edges, gaps and road crossings receive no coverage.
`covered` means full speed-limit interval coverage only; it does not establish
overall score eligibility or validate motion data. The future calculator must
apply the other AB#85 eligibility checks.

## Verification and remaining work

`backend/test/speeding.test.ts` uses synthetic provider responses and input.
It does not test a live account. Tests cover thresholds, durations, recovery,
changes, gaps, units, ambiguous matches, batch seams, disabled configuration,
request budget, timeout, failures and malformed/oversized responses.

Live smoke checks on 2026-11-23 also composed the actual adapter and detector.
Against returned 80 km/h limits, synthetic 85 km/h produced no event and
90 km/h produced two events totaling 16 seconds. Known moving coverage was
16/20 seconds; road-ID crossing intervals remained unknown. No trip was saved.

Remaining acceptance: broader Canadian coverage and posted signs, applicable
licensing/attribution/retention confirmation, account-wide scheduling, historical
map policy, physical-phone accuracy and final dashboard integration.

Each request now has a deadline covering response headers and body reading,
even if a transport ignores cancellation. Late results cannot update returned
limits. At a batch overlap both observations must be known and agree; a later
known match cannot erase an earlier uncertain match.

This PR is stacked on PR #48, not the separate motion detector PR #49. After
#48 merges, retarget to main. The proposed rules are in PR #47.
