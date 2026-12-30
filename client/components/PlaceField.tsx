import type { Place as Found } from "@config/live";
import { MODE_LABEL } from "@config/network";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Place } from "../lib/store";
import { useApp } from "../lib/store";
import { Icon, ModeIcon } from "./Icons";

type Option = { key: string; name: string; detail: string; place: Place; mode?: "path" | "ferry" | "rail" };

export function PlaceField({ label, value, onPick, autoFocus, placeholder }: {
  label: string; value: Place | null; onPick: (p: Place) => void; autoFocus?: boolean; placeholder: string;
}) {
  const { net } = useApp();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ q: string; places: Found[]; failed: boolean }>({ q: "", places: [], failed: false });
  const q = (text ?? "").trim().toLowerCase();
  const open = text !== null;

  useEffect(() => {
    if (q.length < 3) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/places?q=${encodeURIComponent(q)}`, { signal: stop.signal });
        if (!res.ok) throw new Error();
        setFound({ q, places: ((await res.json()) as { places: Found[] }).places, failed: false });
      } catch {
        if (!stop.signal.aborted) setFound({ q, places: [], failed: true });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [q]);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const stations: Option[] = [...(net?.stops.values() ?? [])]
    .filter((s) => s.mode !== "bus" && (q ? s.name.toLowerCase().includes(q) : s.mode === "path"))
    .slice(0, q ? 5 : 13)
    .map((s) => ({
      key: s.id, name: s.name, detail: `${MODE_LABEL[s.mode]} · ${s.side === "ny" ? "New York" : "New Jersey"}`,
      mode: s.mode as Option["mode"], place: { lat: s.lat, lon: s.lon, label: s.name, kind: "picked" },
    }));
  const options: Option[] = [
    ...stations,
    ...(q.length >= 3 ? found.places : []).map((p, i) => ({
      key: `p${i}`, name: p.name, detail: p.detail, place: { lat: p.lat, lon: p.lon, label: p.name, kind: "picked" as const },
    })),
  ];
  const searching = q.length >= 3 && found.q !== q;
  const pick = (o?: Option) => {
    if (!o) return;
    setText(null);
    onPick(o.place);
    input.current?.blur();
  };

  return (
    <div class="place" onFocusOut={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setText(null)}>
      <label for={id}>{label}</label>
      <input ref={input} id={id} type="text" role="combobox" autocomplete="off" enterkeyhint="search" placeholder={placeholder}
        aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && options[active] ? `${id}-${active}` : undefined}
        value={text ?? (value ? (value.kind === "gps" ? "Your location" : value.label) : "")}
        onFocus={() => { setText(""); setActive(0); }}
        onInput={(e) => { setText(e.currentTarget.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((active + (e.key === "ArrowDown" ? 1 : options.length - 1)) % Math.max(1, options.length));
          } else if (e.key === "Enter" && (!searching || options[active]?.mode)) pick(options[active]);
          else if (e.key === "Escape") input.current?.blur();
        }} />
      {open ? (
        <ul class="place__list" id={`${id}-list`} role="listbox" aria-label={label}>
          {options.map((o, i) => (
            <li key={o.key} id={`${id}-${i}`} role="option" aria-selected={i === active} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
              {o.mode ? <ModeIcon mode={o.mode} /> : <Icon name="search" size={20} />}
              <span class="row__text"><span>{o.name}</span><span class="muted">{o.detail}</span></span>
            </li>
          ))}
          {searching ? <li class="place__note">Searching…</li> : null}
          {!searching && q.length >= 3 && found.failed ? <li class="place__note">Address search isn't working right now. Station names still work.</li> : null}
          {!searching && q.length >= 3 && !options.length && !found.failed ? <li class="place__note">No match near Jersey City or Manhattan.</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
