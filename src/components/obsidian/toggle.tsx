/*
 * Adapted from ObsidianUI (https://obsidianui.dev)
 * MIT License — Copyright (c) 2026 ObsidianUI
 */

import { cn } from "@/lib/utils";

function Toggle({
  className,
  checked,
  onCheckedChange,
  label,
}: {
  className?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        checked ? "bg-[#3ddc7a]/20 text-[#3ddc7a] border border-[#3ddc7a]/40" : "bg-white/[0.04] text-muted-foreground border border-white/[0.08]",
        className,
      )}
    >
      <span
        className={cn(
          "relative inline-flex size-4 shrink-0 rounded-full bg-white transition-colors duration-200",
          checked ? "translate-x-4" : "translate-x-0",
        )}
      >
        <span
          className={cn(
            "inline-block size-2 rounded-full bg-current",
            checked ? "bg-[#3ddc7a]" : "bg-white border border-white/60",
          )}
        />
      </span>
      {label && <span className="text-xs">{label}</span>}
    </button>
  );
}

export { Toggle };
