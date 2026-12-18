import type { ReactNode } from "react";

/**
 * Animated show/hide for accordion rows: grid rows go 0fr -> 1fr, so the height
 * animates without measuring. inert keeps a closed panel out of the tab order.
 */
export default function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      inert={!open}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
