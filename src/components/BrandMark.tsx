export function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        aria-hidden="true"
        className="inline-flex items-end gap-[2.5px] size-7 p-[6px] rounded-[8px] bg-gradient-to-br from-[#27292e] to-[#16171b] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),inset_0_0_0_1px_rgba(255,255,255,0.1),0_4px_12px_rgba(0,0,0,0.45)]"
      >
        <i className="block w-[3.5px] h-[6px] rounded-[1.5px] bg-[#3ddc7a]" />
        <i className="block w-[3.5px] h-[10px] rounded-[1.5px] bg-white/90" />
        <i className="block w-[3.5px] h-[15px] rounded-[1.5px] bg-white/65" />
      </span>
      <span className="text-[1.05rem] font-semibold tracking-[-0.02em] text-foreground">Levels</span>
    </span>
  )
}
