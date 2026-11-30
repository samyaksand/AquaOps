# AquaOps

A pipeline fails and there isn't enough water for everyone. Who gets it first, and what does each choice cost?

AquaOps is a simulated urban water-allocation platform. It models a city's reservoirs, treatment plants, pipelines, and demand points, runs an allocation engine over a chosen strategy, and computes the trade-offs a human still has to decide between, instead of recommending a policy.

**Live demo:** [aquaops.samyaksand.com](https://aquaops.samyaksand.com)

![Decision Analysis: Pareto trade-off chart and selected-candidate detail](docs/images/decision-analysis.png)

The chart above comes from scoring every weight combination in the Balanced strategy's grid against the normal network: 13 weight combinations, only 3 distinct outcomes. One part of the network is the actual bottleneck, so most of that grid converges on the same few allocations. The trade-off is real, it's just narrower than the search space suggests, and AquaOps shows that instead of hiding it behind one score.

---

## See AquaOps in action

### Scenario Lab

![Scenario Lab: choosing and configuring a disruption scenario](docs/images/scenario-lab.png)

An operator selects a disruption type from the network's own modeled assets, names the scenario, tunes its magnitude, and reallocates. The engine computes the consequence immediately.

### Scenario comparison

![Scenario comparison: two scenario runs compared on the same metrics](docs/images/scenario-comparison.png)

Two independently run scenarios, compared directly on delivered supply, unmet demand, coverage, and critical-facility coverage, with the computed delta between them.

---

## The model

The seeded city, Rivertown, has 13 nodes (3 reservoirs, 2 treatment plants, 4 demand zones, 4 critical facilities) connected by 11 pipelines, plus 3 tankers for backup delivery.

Four strategies decide the same network differently:

| Strategy | Orders demand by |
|---|---|
| Population First | total people served |
| Critical Infrastructure First | hospitals and schools first |
| Efficiency First | minimizing transit loss |
| Balanced | a weighted mix of the three criteria above |

Same supply, same pipeline capacities, same transit losses: different orderings produce different winners and losers.

A scenario disrupts one part of the network before a strategy runs over it: reduce reservoir supply, reduce treatment capacity, reduce pipeline capacity, take a pipeline offline, change zone demand, change facility demand, or take a tanker out of service.

### Why not just one score?

Because collapsing five competing goals into one number hides which ones you gave up. Every candidate allocation AquaOps generates is scored on five objectives, each normalized to [0, 1] where higher is always better:

- **Critical-facility coverage**: fraction of critical facilities fully served
- **Population served**: fraction of total population meeting minimum demand
- **Unmet demand** (inverted): 1 minus the fraction of total demand left unmet
- **Logistics efficiency**: delivered volume against transit loss
- **Equity**: 1 minus the population-weighted mean absolute deviation of each demand point's satisfaction ratio from the population-weighted mean satisfaction

That last one is the least obvious. Take two allocations that deliver the same total volume: in one, every zone gets the same fractional share of its demand, and equity scores high. In the other, some zones are fully served while others get nothing, and equity scores low, even though the total delivered is identical. A single aggregate score can't tell those two outcomes apart.

AquaOps generates candidates by running the real allocation engine across a fixed grid of Balanced-strategy weight triples (the one weighted lever the engine exposes), then filters for Pareto-optimal ones: allocations where no other candidate improves one objective without making another worse. It never names a "best" candidate, only which ones can't be beaten on every measure at once.

---

## Interface

A Critical Infrastructure First allocation, shown in both themes. Every critical facility, including both schools in the network, is fully served.

**Dark mode**

![Network map, dark theme, critical facilities fully served](docs/images/network-schools-dark.png)

**Light mode**

![Network map, light theme, critical facilities fully served](docs/images/network-schools-light.png)

---

## Design decisions

**The domain core is pure.** `allocation`, `scenario`, and `decision` engines import nothing from FastAPI, the database, Kafka, or Redis. They take a network state and a strategy, return a computed result. Most of the 271 backend tests run against this core directly, with no infrastructure spun up at all, which is what makes "the allocation is deterministic" testable rather than assumed.

**Kafka relays results across backend processes, and it's optional.** A worker process consumes Kafka events and republishes them on a Redis pub/sub channel, so a result computed by one backend process still reaches WebSocket clients connected to another. With a single backend process, as in the current production deployment, there's no second process to reach, so a WebSocket command just broadcasts its result directly. `KAFKA_ENABLED=false` skips connecting to a broker entirely; the worker, topics, and schemas stay in the codebase unremoved.

**Redis caches computed results, never the network itself.** The current network state is always read fresh from Postgres on every request. Redis holds a short-TTL cache of the last allocation/scenario outcome and carries the pub/sub relay described above, infrastructure the backend already treats as best-effort: losing it degrades to no cross-process relay, never a failed request.

**PostGIS stores the network's geography.** Reservoirs, pipelines, and demand zones have geographic coordinates, read straight from PostGIS for the map. Geography never enters the allocation domain, which has no geometry fields by design: where something is and how much water it needs are separate concerns.

---

## Limitations

Rivertown is a simulated city, not a real one. AquaOps has not been validated against real infrastructure or real operational data, and it doesn't claim to replace a human decision-maker (it produces evidence for one). Production currently runs on a single VPS; it hasn't been load-tested at any real scale.

## What's next

- **A tracing backend.** OpenTelemetry spans already export over OTLP; no collector (Jaeger/Tempo) is deployed yet, so traces currently land on console output.
- **Tanker dispatch state.** `idle`/`en_route`/`maintenance` and route data already exist on the tanker model but aren't exposed through the API or the map yet.
- **Load testing.** Not yet built.

---

## Architecture

![AquaOps technical architecture](docs/images/aquaops-architecture.svg)

```
React/TypeScript  -->  FastAPI (HTTP + WebSocket)
                              |
                              | calls as a library
                              v
                  allocation / scenario / decision
                       (pure domain engines)

FastAPI  -->  PostgreSQL/PostGIS   (network state, read on every request)
FastAPI  -->  Redis                (result cache, cross-process pub/sub relay)
```

Production: a single VPS running Caddy (plain HTTP reverse proxy; the hosting provider's own edge terminates HTTPS), the built frontend behind nginx, the FastAPI backend, and Redis, with Supabase as the managed Postgres/PostGIS instance.

## Run locally

```bash
git clone https://github.com/samyaksand/AquaOps.git
cd AquaOps

python -m venv backend/.venv
source backend/.venv/Scripts/activate   # or source backend/.venv/bin/activate on Linux/macOS
pip install -r backend/requirements.txt

cd frontend && npm install && cd ..
```

On Windows, `.\start-dev.ps1` runs the full sequence below in one PowerShell window. On macOS/Linux, run it manually:

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d
cd backend
alembic upgrade head
python -m app.db.seed
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 &
cd ../frontend
npm run dev
```

Frontend at `http://localhost:5173`, backend at `http://127.0.0.1:8000`.

## Deployment

The single-VPS production setup (Caddy, Docker Compose, Supabase, backup/recovery) is documented in [`infrastructure/docker/PRODUCTION.md`](infrastructure/docker/PRODUCTION.md). Kubernetes manifests and a Helm chart for an alternative cluster deployment, with the full Kafka event-relay pipeline and Prometheus/Grafana, are under `infrastructure/kubernetes/` and `infrastructure/helm/aquaops/`.

## Tests

```bash
cd backend && pytest
cd frontend && npx tsc --noEmit && npm run build
```

271 backend tests cover the domain engines, API routes, and database adapters; a handful of adapter/cache tests skip when Postgres/Redis/Kafka aren't running locally. Frontend changes are verified against the running app with Playwright during development rather than through a checked-in test suite.

## License

MIT. See [LICENSE](LICENSE).
