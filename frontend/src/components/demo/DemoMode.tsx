import { clsx } from 'clsx'
import {
  ArrowRight,
  ChevronLeft,
  Droplets,
  MousePointerClick,
  PlayCircle,
  Sparkles,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button, IconButton } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/States'
import { useAllocation } from '@/hooks/useAllocation'
import { useDecisionAnalysis } from '@/hooks/useDecisionAnalysis'
import { useScenario } from '@/hooks/useScenario'
import { formatPercent, formatVolume } from '@/lib/format'
import { runAllocation } from '@/lib/api'
import { useAppStore, type ViewId } from '@/store/useAppStore'
import { useDemoStore } from '@/store/useDemoStore'
import { useScenarioStore } from '@/store/useScenarioStore'
import {
  STRATEGY_LABELS,
  type AllocationResult,
  type NetworkState,
  type StrategyName,
} from '@/types/network'

interface DemoStep {
  view: ViewId
  title: string
  body: string
  cta: string
  /** DOM id of the on-page section this step is about; scrolled into view
   * and briefly outlined on arrival. */
  highlightId?: string
  /** Hides the floating card and waits for a real click on this DOM id
   * instead, so the viewer never sees both a demo button and a highlighted
   * real button at once. */
  waitForClick?: { targetId: string; instruction: string }
  /** Fallback for `waitForClick`: advances if the action's result already
   * exists in app state, in case the click listener missed the event. */
  waitForClickFallback?: (state: {
    hasAllocation: boolean
    sidePanelOpen: boolean
  }) => boolean
  /** Shows the body text, scrolls to `highlightId`, then auto-advances. */
  autoAdvanceMs?: number
  /** Waits for any scenario card to be picked (draft list going from empty
   * to non-empty), since several cards are all valid choices. */
  waitForScenarioChoice?: boolean
  /** Calls Decision Analysis's analyze() itself on arrival instead of
   * waiting for a click on "Run Analysis". */
  autoRunAnalysis?: boolean
}

const STEPS: DemoStep[] = [
  {
    view: 'overview',
    title: 'Welcome to AquaOps',
    body: 'AquaOps helps a city decide how to share limited water between reservoirs, hospitals, schools, and neighborhoods - especially when something goes wrong. This is a simulated city, Rivertown.',
    cta: 'Start the walkthrough',
  },
  {
    view: 'network',
    title: 'This is Rivertown',
    body: 'Reservoirs and treatment plants supply water through pipelines to homes and critical facilities like hospitals. Right now the network is in its normal state - nothing has been decided yet.',
    cta: 'Show me around',
    highlightId: 'demo-network-map',
  },
  {
    view: 'network',
    title: 'Open the controls',
    body: 'Click the Controls button on the map to see the allocation strategy and every demand point’s priority.',
    cta: '',
    waitForClick: {
      targetId: 'demo-open-controls',
      instruction: 'Click "Controls" to open the panel',
    },
    waitForClickFallback: (state) => state.sidePanelOpen,
  },
  {
    view: 'network',
    title: 'Who needs water, and how urgently',
    body: 'Each demand point has a priority - critical facilities like hospitals rank above ordinary neighborhoods. Scroll through this list to see how Rivertown’s needs compare.',
    cta: 'Continue',
    highlightId: 'demo-demand-priorities',
    autoAdvanceMs: 3200,
  },
  {
    view: 'network',
    title: 'Run the allocation',
    body: 'Click "Run Allocation" to let the engine decide how today’s supply gets shared.',
    cta: '',
    waitForClick: {
      targetId: 'demo-run-allocation',
      instruction: 'Click "Run Allocation" to continue',
    },
    waitForClickFallback: (state) => state.hasAllocation,
  },
  {
    view: 'network',
    title: 'Reading the result',
    body: 'Green rings mean a facility is fully supplied; red rings mean it isn’t. Hover any node for its numbers, or click it for full detail.',
    cta: 'Introduce a disruption',
    highlightId: 'demo-network-map',
  },
  {
    view: 'scenarios',
    title: 'Choose a disruption',
    body: 'Droughts happen. Pick any scenario card below - try "Reduce reservoir supply" to see what a drought does to the city.',
    cta: '',
    highlightId: 'demo-choose-scenario',
    waitForScenarioChoice: true,
  },
  {
    view: 'scenarios',
    title: 'Configure, then reallocate',
    body: 'Your change is set up here. Adjust it if you like - which asset, how much - or leave it as is, then click "Reallocate" to run the engine against the reduced supply.',
    cta: '',
    highlightId: 'demo-configure-run',
    waitForClick: {
      targetId: 'demo-reallocate',
      instruction: 'Click "Reallocate" to continue',
    },
  },
  {
    view: 'scenarios',
    title: 'See it on the map',
    body: 'The reallocation just ran against the disrupted network. Click "View Network Map" to see exactly which pipelines and demand points were affected.',
    cta: '',
    highlightId: 'demo-configure-run',
    waitForClick: {
      targetId: 'demo-view-updated-map',
      instruction: 'Click "View Network Map" to continue',
    },
  },
  {
    view: 'scenarios',
    title: 'Before vs. after',
    body: 'The comparison below shows exactly what changed: how much less was delivered, and how many facilities dropped below their minimum.',
    cta: 'Compare strategies',
    highlightId: 'demo-scenario-impact',
  },
  {
    view: 'network',
    title: 'Strategies decide differently',
    body: 'We’ll run the same normal network under two different strategies and compare them side by side, right here, so you can see they don’t agree on the best answer.',
    cta: 'Run strategy comparison',
  },
  {
    view: 'network',
    title: 'No single right answer',
    body: 'Here’s what each strategy produced. Different strategies trade off population reach against critical-facility coverage differently - that trade-off is the whole point of Decision Analysis.',
    cta: 'Open Decision Analysis',
  },
  {
    view: 'decision',
    title: 'Explore every trade-off',
    body: 'This is the Pareto frontier - every point is a real allocation the engine produced, and the highlighted ones can’t be improved on one measure without giving up another. Click any point to inspect it, or compare two side by side.',
    cta: 'Finish',
    autoRunAnalysis: true,
  },
]

const COMPARE_STRATEGIES: StrategyName[] = ['population_first', 'critical_infrastructure_first']

export function DemoLaunchButton() {
  const start = useDemoStore((state) => state.start)
  return (
    <button
      type="button"
      onClick={start}
      className="flex items-center gap-2 rounded-lg border border-aqua-500/40 bg-gradient-to-br from-aqua-500/15 to-aqua-500/5 px-3 py-2 text-sm font-medium text-ink transition-colors hover:border-aqua-400/60"
    >
      <Sparkles className="size-4 text-aqua-300" aria-hidden="true" />
      Launch Demo
    </button>
  )
}

export function DemoMode({ network: _network }: { network: NetworkState | null }) {
  const active = useDemoStore((state) => state.active)
  const step = useDemoStore((state) => state.step)
  const stop = useDemoStore((state) => state.stop)
  const next = useDemoStore((state) => state.next)
  const back = useDemoStore((state) => state.back)
  const setView = useAppStore((state) => state.setView)
  const sidePanelCollapsed = useAppStore((state) => state.sidePanelCollapsed)

  const { allocation, loading: allocating } = useAllocation()
  const clearChanges = useScenarioStore((state) => state.clearChanges)
  const scenarioReset = useScenarioStore((state) => state.reset)
  const draftsCount = useScenarioStore((state) => state.drafts.length)
  const { analysis, loading: analyzing, analyze } = useDecisionAnalysis()
  const {
    applying,
    reallocating,
    allocation: scenarioAllocation,
  } = useScenario()

  const [compareResults, setCompareResults] = useState<
    { strategy: StrategyName; allocation: AllocationResult }[] | null
  >(null)
  const [comparing, setComparing] = useState(false)

  const current = STEPS[step]
  const isLastStep = step === STEPS.length - 1

  // Keep the visible nav view in sync with whatever the current step needs.
  useEffect(() => {
    if (active && current) setView(current.view)
  }, [active, step, current, setView])

  // Scrolls the step's target (highlightId or waitForClick's targetId) into
  // view and briefly outlines it, since the real action often changes
  // something off-screen below this fixed card.
  const targetId = current?.highlightId ?? current?.waitForClick?.targetId
  useEffect(() => {
    if (!active || !targetId) return
    const timer = window.setTimeout(() => {
      const el = document.getElementById(targetId)
      if (!el) return
      // Reset the Decision panel's own scroll to top if the target isn't
      // inside it, so an earlier step's scroll position doesn't hide its
      // header on a later step.
      const decisionPanel = document.querySelector(
        '[aria-label="Decision panel"]',
      )
      if (decisionPanel && !decisionPanel.contains(el)) {
        decisionPanel.scrollTo({ top: 0, behavior: 'smooth' })
      }
      // 'nearest' avoids scrolling a target's own small panel's header out
      // of view the way 'center' would.
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      el.classList.remove('demo-spotlight')
      void el.offsetWidth // force reflow so the animation restarts
      el.classList.add('demo-spotlight')
    }, 150)
    return () => window.clearTimeout(timer)
  }, [active, step, targetId])

  // Delegates via closest() on document (capture phase) rather than
  // attaching directly to the target node, which could go stale if the
  // element gets swapped by a re-render.
  useEffect(() => {
    const target = current?.waitForClick
    if (!active || !target) return
    const handleClick = (event: MouseEvent) => {
      const clicked = (event.target as Element | null)?.closest(
        `#${target.targetId}`,
      )
      if (clicked) next()
    }
    document.addEventListener('click', handleClick, true)
    return () => document.removeEventListener('click', handleClick, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, current])

  // Safety net: advances if the click's result already exists in app
  // state, in case the click event itself was somehow missed.
  useEffect(() => {
    const fallback = current?.waitForClickFallback
    if (!active || !fallback) return
    if (fallback({ hasAllocation: !!allocation, sidePanelOpen: !sidePanelCollapsed })) {
      next()
    }
  }, [active, step, current, allocation, sidePanelCollapsed, next])

  // Steps with no action or click just show their point and auto-advance.
  useEffect(() => {
    if (!active || !current?.autoAdvanceMs) return
    const timer = window.setTimeout(() => next(), current.autoAdvanceMs)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, current])

  // Watches the draft list instead of a specific click, since any card is
  // a valid choice here.
  useEffect(() => {
    if (!active || !current?.waitForScenarioChoice) return
    if (draftsCount > 0) next()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, current, draftsCount])

  // This step runs analyze() itself instead of waiting for another click.
  useEffect(() => {
    if (!active || !current?.autoRunAnalysis || analysis) return
    void analyze()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, step, current])

  // Reset demo-driven state when the walkthrough ends, so leaving mid-way
  // never strands the app in a half-built scenario.
  useEffect(() => {
    if (!active) {
      clearChanges()
      scenarioReset()
      setCompareResults(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  if (!active) return null

  const handlePrimary = async () => {
    switch (step) {
      case 9: // Run strategy comparison
        setComparing(true)
        try {
          const results = await Promise.all(
            COMPARE_STRATEGIES.map(async (s) => ({
              strategy: s,
              allocation: await runAllocation(s),
            })),
          )
          setCompareResults(results)
        } finally {
          setComparing(false)
        }
        next()
        return
      case STEPS.length - 1:
        stop()
        return
      default:
        next()
    }
  }

  const primaryBusy = allocating || applying || reallocating || comparing || analyzing
  const waitingForClick = current.waitForClick
  const waitingForChoice = current.waitForScenarioChoice

  // Hides the full card in favor of a small pointer callout while waiting
  // for a real click or scenario choice, so only one affordance shows.
  if (waitingForClick || waitingForChoice) {
    return (
      <div className="fixed bottom-5 left-1/2 z-50 flex items-center gap-2 rounded-full border border-aqua-500/40 bg-depth/98 py-2 pr-3 pl-2 shadow-2xl backdrop-blur">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-aqua-500/15 text-aqua-300">
          <MousePointerClick className="size-3.5" aria-hidden="true" />
        </span>
        <span className="text-[13px] font-medium text-ink">
          {waitingForClick?.instruction ?? 'Click any scenario card to continue'}
        </span>
        <IconButton label="Exit demo" onClick={stop} className="size-6">
          <X className="size-3" />
        </IconButton>
      </div>
    )
  }

  // Decision Analysis: dock bottom-right so the card doesn't cover the
  // Pareto chart.
  const dockBottomRight = current.view === 'decision'
  // "Before vs. after": dock small, to the right, so the map overlay stays
  // visible.
  const dockRight = step === 9
  // "Reading the result": dock bottom-left to avoid the Controls panel.
  const dockBottomLeft = step === 5

  return (
    <div
      className={clsx(
        'fixed z-50',
        dockRight
          ? 'top-1/2 right-5 w-[min(300px,calc(100vw-2.5rem))] -translate-y-1/2'
          : dockBottomRight
            ? 'right-5 bottom-5 w-[min(380px,calc(100vw-2.5rem))]'
            : dockBottomLeft
              ? 'bottom-5 left-5 w-[min(500px,calc(100vw-2.5rem))]'
              : 'bottom-5 left-1/2 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2',
      )}
    >
      <div
        className={clsx(
          'rounded-2xl border border-aqua-500/30 bg-depth/98 shadow-2xl',
          dockRight ? 'p-3' : 'p-4',
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-aqua-500/15 text-aqua-300">
              <Droplets className="size-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[10px] font-medium tracking-wide text-aqua-300 uppercase">
                Demo · Step {step + 1} of {STEPS.length}
              </p>
              <h3 className="text-sm font-semibold text-ink">{current.title}</h3>
            </div>
          </div>
          <IconButton label="Exit demo" onClick={stop} className="size-7">
            <X className="size-3.5" />
          </IconButton>
        </div>

        <p className="mt-2.5 text-[13px] leading-relaxed text-ink-muted">
          {current.body}
        </p>

        {step === 9 && scenarioAllocation ? (
          <DemoBeforeAfter normal={allocation} scenario={scenarioAllocation} />
        ) : null}

        {step === 10 && compareResults ? (
          <DemoStrategyCompare results={compareResults} />
        ) : null}

        <div className="mt-3 flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={back}
            disabled={step === 0}
            icon={<ChevronLeft className="size-3.5" />}
          >
            Back
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void handlePrimary()}
            disabled={primaryBusy}
            icon={
              primaryBusy ? (
                <Spinner className="text-abyss" />
              ) : isLastStep ? (
                <PlayCircle className="size-3.5" />
              ) : (
                <ArrowRight className="size-3.5" />
              )
            }
          >
            {primaryBusy ? 'Working…' : current.cta}
          </Button>
        </div>
      </div>
    </div>
  )
}

function DemoBeforeAfter({
  normal,
  scenario,
}: {
  normal: AllocationResult | null
  scenario: AllocationResult
}) {
  if (!normal) return null
  const deltaSupplied =
    scenario.metrics.total_supplied_m3_per_day - normal.metrics.total_supplied_m3_per_day
  const deltaShortfalls =
    scenario.metrics.minimum_demand_shortfalls.length -
    normal.metrics.minimum_demand_shortfalls.length

  return (
    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-hairline bg-raised/50 p-3 text-xs">
      <div>
        <p className="text-ink-subtle">Delivered, before → after</p>
        <p className="tabular mt-0.5 font-semibold text-ink">
          {formatVolume(normal.metrics.total_supplied_m3_per_day)} → {formatVolume(scenario.metrics.total_supplied_m3_per_day)} m³/day
        </p>
        <p className={clsx('tabular mt-0.5', deltaSupplied < 0 ? 'text-status-critical' : 'text-status-ok')}>
          {deltaSupplied < 0 ? '' : '+'}
          {formatVolume(deltaSupplied)} m³/day
        </p>
      </div>
      <div>
        <p className="text-ink-subtle">Facilities below minimum</p>
        <p className="tabular mt-0.5 font-semibold text-ink">
          {normal.metrics.minimum_demand_shortfalls.length} → {scenario.metrics.minimum_demand_shortfalls.length}
        </p>
        <p className={clsx('tabular mt-0.5', deltaShortfalls > 0 ? 'text-status-critical' : 'text-status-ok')}>
          {deltaShortfalls > 0 ? `+${deltaShortfalls} worse` : 'No change'}
        </p>
      </div>
    </div>
  )
}

function DemoStrategyCompare({
  results,
}: {
  results: { strategy: StrategyName; allocation: AllocationResult }[]
}) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      {results.map(({ strategy, allocation }) => (
        <div
          key={strategy}
          className="rounded-lg border border-hairline bg-raised/50 p-3 text-xs"
        >
          <p className="font-semibold text-ink">{STRATEGY_LABELS[strategy]}</p>
          <p className="tabular mt-1 text-ink-muted">
            {formatPercent(allocation.metrics.demand_coverage_ratio)} coverage
          </p>
          <p className="tabular text-ink-subtle">
            {allocation.metrics.minimum_demand_shortfalls.length} below minimum
          </p>
        </div>
      ))}
    </div>
  )
}
