import { clsx } from 'clsx'
import { Eye, PanelRightClose, PanelRightOpen, X } from 'lucide-react'
import { useEffect } from 'react'

import { Header } from '@/components/layout/Header'
import { Sidebar } from '@/components/layout/Sidebar'
import { Badge } from '@/components/ui/Badge'
import { Button, IconButton } from '@/components/ui/Button'
import { DecisionPanel } from '@/components/workspace/DecisionPanel'
import { MapWorkspace } from '@/components/workspace/MapWorkspace'
import { MetricsBar } from '@/components/workspace/MetricsBar'
import { OverviewView } from '@/components/workspace/OverviewView'
import { ScenarioLabView } from '@/components/scenario/ScenarioLabView'
import { DecisionAnalysisView } from '@/components/decision/DecisionAnalysisView'
import { DemoMode } from '@/components/demo/DemoMode'
import { useAllocation } from '@/hooks/useAllocation'
import { useNetwork } from '@/hooks/useNetwork'
import { useRealtime } from '@/hooks/useRealtime'
import { useAppStore } from '@/store/useAppStore'

/**
 * The dashboard frame: sidebar, header, map workspace, and metrics strip.
 *
 * On Network/Strategies, the controls panel is an absolutely-positioned
 * overlay drawer over the map (never a flex sibling), so opening it never
 * shrinks or re-fits the network. Scenarios and Decision Analysis instead
 * replace the map/panel split with a full-width page each. "Inspect on Map"
 * from Decision Analysis sets `inspectedAllocation` and switches to Network.
 */
export function AppShell() {
  const { network, error, loading, refresh } = useNetwork()
  const { allocation: normalAllocation } = useAllocation()
  const { status: realtimeStatus } = useRealtime()
  const view = useAppStore((state) => state.view)
  const setView = useAppStore((state) => state.setView)

  const inspectedAllocation = useAppStore((state) => state.inspectedAllocation)
  const inspectedCandidateId = useAppStore(
    (state) => state.inspectedCandidateId,
  )
  const clearInspectedAllocation = useAppStore(
    (state) => state.clearInspectedAllocation,
  )

  const sidePanelCollapsed = useAppStore((state) => state.sidePanelCollapsed)
  const toggleSidePanel = useAppStore((state) => state.toggleSidePanel)

  const inOverviewView = view === 'overview'
  const inScenarioView = view === 'scenarios'
  const inDecisionView = view === 'decision'
  const inStrategiesView = view === 'strategies'

  // Auto-open the Controls panel so Strategies looks distinct from
  // Network at rest, and close it again on the way out.
  useEffect(() => {
    if (inStrategiesView && sidePanelCollapsed) toggleSidePanel()
    if (!inStrategiesView && view === 'network' && !sidePanelCollapsed) toggleSidePanel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inStrategiesView, view])
  const showingInspected = !inScenarioView && inspectedAllocation !== null

  const displayedNetwork = network
  const displayedAllocation = showingInspected ? inspectedAllocation : normalAllocation

  if (inScenarioView) {
    return (
      <div className="flex h-screen overflow-hidden bg-abyss">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            connected={network !== null && error === null}
            loading={loading}
            onRefresh={() => void refresh()}
            realtimeStatus={realtimeStatus}
          />
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            <ScenarioLabView
              network={network}
              normalAllocation={normalAllocation}
              loading={loading}
              error={error}
              onRetry={() => void refresh()}
              onOpenDecisionAnalysis={() => setView('decision')}
            />
          </main>
        </div>
        <DemoMode network={network} />
      </div>
    )
  }

  if (inDecisionView) {
    return (
      <div className="flex h-screen overflow-hidden bg-abyss">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            connected={network !== null && error === null}
            loading={loading}
            onRefresh={() => void refresh()}
            realtimeStatus={realtimeStatus}
          />
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            <DecisionAnalysisView
              network={network}
              onInspectOnMap={() => setView('network')}
            />
          </main>
        </div>
        <DemoMode network={network} />
      </div>
    )
  }

  if (inOverviewView) {
    return (
      <div className="flex h-screen overflow-hidden bg-abyss">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            connected={network !== null && error === null}
            loading={loading}
            onRefresh={() => void refresh()}
            realtimeStatus={realtimeStatus}
          />
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            <OverviewView
              network={network}
              loading={loading}
              error={error}
              onRetry={() => void refresh()}
            />
          </main>
        </div>
        <DemoMode network={network} />
      </div>
    )
  }

  return (
    <div className="flex h-screen overflow-hidden bg-abyss">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header
          connected={network !== null && error === null}
          loading={loading}
          onRefresh={() => void refresh()}
          realtimeStatus={realtimeStatus}
        />
        {/* No overflow-y-auto: a scrollable flex container lets its
            flex-growing children fall back to content/min size instead of
            filling it, starving the map box of height. MetricsBar caps and
            scrolls itself instead. */}
        {/* `relative` lives on this <main>, not the inner map-box wrapper,
            so the Controls panel's `absolute h-full` anchors to the full
            height rather than being clipped to the (often shorter) map box. */}
        <main className="relative flex min-h-0 flex-1 flex-col gap-3 p-3">
          {showingInspected ? (
            <InspectedBanner
              candidateId={inspectedCandidateId}
              onClear={clearInspectedAllocation}
            />
          ) : null}
          <div className="flex min-h-100 flex-1 flex-col">
            <MapWorkspace
              network={displayedNetwork}
              loading={loading}
              error={error}
              onRetry={() => void refresh()}
              allocation={displayedAllocation}
            />
          </div>

          {/* Overlay, never a layout sibling: opening it must not shrink
              the map's own box. */}
          {!sidePanelCollapsed ? (
            <button
              type="button"
              aria-label="Close controls panel"
              onClick={toggleSidePanel}
              className="absolute inset-0 z-10 bg-abyss/30"
            />
          ) : null}

          <button
            id="demo-open-controls"
            type="button"
            onClick={toggleSidePanel}
            className={
              sidePanelCollapsed
                ? 'absolute top-16 right-6 z-20 flex items-center gap-2 rounded-xl border border-hairline bg-depth/95 px-3 py-2 text-ink-muted shadow-lg backdrop-blur transition-colors hover:text-ink'
                : 'hidden'
            }
            aria-label="Open controls panel"
          >
            <PanelRightOpen className="size-4" />
            <span className="text-xs font-medium">Controls</span>
          </button>

          <aside
            className={clsx(
              'absolute top-3 right-3 bottom-3 z-20 flex w-full max-w-sm flex-col gap-2 transition-transform duration-200 ease-out',
              sidePanelCollapsed ? 'translate-x-[calc(100%+0.75rem)]' : 'translate-x-0',
            )}
          >
            <div className="flex min-h-0 flex-1 flex-col gap-4 rounded-2xl border border-hairline bg-depth/98 p-4 shadow-2xl backdrop-blur">
              <Button
                size="sm"
                variant="ghost"
                onClick={toggleSidePanel}
                icon={<PanelRightClose className="size-3.5" />}
                className="self-end"
              >
                Hide panel
              </Button>
              <DecisionPanel network={network} />
            </div>
          </aside>
          <MetricsBar network={displayedNetwork} allocation={displayedAllocation} />
        </main>
      </div>
      <DemoMode network={network} />
    </div>
  )
}

function InspectedBanner({
  candidateId,
  onClear,
}: {
  candidateId: string | null
  onClear: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-aqua-500/30 bg-aqua-500/10 px-3 py-2">
      <div className="flex items-center gap-2">
        <Eye className="size-3.5 text-aqua-300" aria-hidden="true" />
        <Badge tone="info">Inspecting</Badge>
        <span className="text-[11px] text-ink-muted">
          {candidateId
            ? candidateId.replace('candidate-', 'Decision Analysis option ')
            : 'a selected decision'}{' '}
          - not the live allocation
        </span>
      </div>
      <IconButton label="Stop inspecting" onClick={onClear} className="size-6">
        <X className="size-3.5" />
      </IconButton>
    </div>
  )
}
