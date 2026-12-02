import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";

export type DropdownOption = { value: string; label: string };

type Props = {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
};

export function CustomDropdown({ value, options, onChange, ariaLabel, icon, className = "", disabled = false, placeholder = "Choose…" }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = options.find(option => option.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    rootRef.current?.querySelector<HTMLButtonElement>(".pil-dropdown-option.active")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>(".pil-dropdown-option") ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1 + items.length) % items.length
      : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  return <div className={`pil-dropdown ${className}`} ref={rootRef}>
    <button ref={triggerRef} type="button" className="pil-dropdown-trigger" aria-label={ariaLabel}
      aria-haspopup="listbox" aria-expanded={open} disabled={disabled}
      onClick={() => setOpen(current => !current)}
      onKeyDown={event => { if (event.key === "ArrowDown" && !open) { event.preventDefault(); setOpen(true); } }}>
      {icon}<span>{selected?.label ?? placeholder}</span><ChevronDown size={13} className={open ? "is-open" : ""}/>
    </button>
    {open && <div className="pil-dropdown-menu" role="listbox" aria-label={ariaLabel} onKeyDown={handleMenuKeyDown}>
      {options.map(option => <button type="button" role="option" aria-selected={option.value === value}
        className={`pil-dropdown-option${option.value === value ? " active" : ""}`} key={option.value}
        onClick={() => { onChange(option.value); setOpen(false); }}>
        <span>{option.label}</span>{option.value === value && <Check size={13}/>}
      </button>)}
    </div>}
  </div>;
}
