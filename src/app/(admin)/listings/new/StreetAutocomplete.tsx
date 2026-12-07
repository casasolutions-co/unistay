'use client';

import { useEffect, useId, useState } from 'react';

// Same shape as the student app's Place (src/lib/places.ts there).
export type Place = {
  label: string; kind: 'address' | 'street' | 'area' | 'city';
  street: string; houseNumber: string; postcode: string; city: string; lat: number; lng: number;
};

/**
 * The CASA form's "Street name" input, with address suggestions — the same
 * component as the student app's listing form. Picking one fills street,
 * number, city and postcode (all stay editable); typing without picking
 * behaves like a plain input.
 */
export default function StreetAutocomplete({ value, city, onChange, onPick, className, style }: {
  value: string;
  city: string;
  onChange: (v: string) => void;
  onPick: (p: Place) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState<Place[]>([]);
  const listId = useId();
  // Bias towards the city already entered, if any.
  const q = `${value} ${city}`.trim();
  const active = open && value.trim().length >= 3;

  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/places?${new URLSearchParams({ q, mode: 'address' })}`, { signal: ctrl.signal })
        .then(r => r.json())
        .then(setPlaces)
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, active]);

  const shown = active ? places : [];

  return (
    <>
      <input
        type="text"
        placeholder="Start typing the street…"
        value={value}
        autoComplete="off"
        role="combobox"
        aria-controls={listId}
        aria-expanded={shown.length > 0}
        aria-autocomplete="list"
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
        className={className}
        style={style}
      />
      {shown.length > 0 && (
        <div id={listId} role="listbox" style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 200, background: '#fff', border: '1.5px solid #e6e2ef', borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,.12)', overflow: 'hidden' }}>
          {shown.map(p => (
            <button key={p.label} type="button" role="option" aria-selected={false}
              // mousedown + preventDefault so the input's blur doesn't close the list first
              onMouseDown={e => { e.preventDefault(); onPick(p); setOpen(false); }}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 600, color: '#1c1530', textAlign: 'left', fontFamily: 'inherit' }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8f6ff'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'none'; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9a94a8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }} aria-hidden="true">
                <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" />
              </svg>
              {p.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
