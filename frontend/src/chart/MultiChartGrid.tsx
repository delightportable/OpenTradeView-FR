import { useAppStore } from "../store/useAppStore";
import type { SplitMode } from "../types/market";
import { ChartContainer } from "./ChartContainer";

const GRID_CLASS_MAP: Record<SplitMode, string> = {
  "1": "grid-cols-1 grid-rows-1",
  "2h": "grid-cols-1 md:grid-cols-2 md:grid-rows-1",
  "2v": "grid-cols-1 grid-rows-2",
  "3": "grid-cols-1 md:grid-cols-2 md:grid-rows-2",
  "4": "grid-cols-1 sm:grid-cols-2 md:grid-rows-2",
  "6": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 lg:grid-rows-2",
  "8": "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 lg:grid-rows-2",
};

export function MultiChartGrid() {
  const splitMode = useAppStore((s) => s.splitMode);
  const panes = useAppStore((s) => s.panes);

  return (
    <div
      className={`relative flex-1 min-w-0 h-full grid gap-[1px] bg-[var(--tv-border)] ${
        splitMode === "1" ? "overflow-hidden" : "overflow-y-auto md:overflow-hidden"
      } ${GRID_CLASS_MAP[splitMode]}`}
    >
      {panes.map((pane, idx) => (
        <div
          key={pane.id}
          className={`min-w-0 ${splitMode === "1" ? "min-h-0" : "min-h-[260px] md:min-h-0"} ${
            splitMode === "3" && idx === 0 ? "md:row-span-2" : ""
          }`}
        >
          <ChartContainer paneId={pane.id} />
        </div>
      ))}
    </div>
  );
}
