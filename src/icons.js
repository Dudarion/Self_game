const paths = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m0-15a3.5 3.5 0 0 1 0 6.5m2 3a5 5 0 0 1 4 5V20"/>',
  hash: '<path d="M10 3 6 21M18 3l-4 18M4 9h17M3 15h17"/>',
  sound: '<path d="M11 4 5.5 9H2v6h3.5l5.5 5zm5 4c2.4 2 2.4 6 0 8m3-11c4 4 4 10 0 14"/>',
  mute: '<path d="M11 4 5.5 9H2v6h3.5l5.5 5zm5 5 6 6m0-6-6 6"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4.5M12 17h.01"/>',
  arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>',
  back: '<path d="M21 12H4m6-6-6 6 6 6"/>',
  screen: '<rect x="2" y="3" width="20" height="14" rx="2.5"/><path d="M8 21h8m-4-4v4"/>',
  wifi: '<path d="M2 8a16 16 0 0 1 20 0M5.5 12a11 11 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 20h.01"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
  check: '<path d="m3.5 12.5 5.5 5.4 11.5-12"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2"/>',
  upload: '<path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M7 8l5-5 5 5m-5-5v12"/>',
  download: '<path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M7 10l5 5 5-5M12 3v12"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
  expand: '<path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/>',
  shrink: '<path d="M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"/>',
  cup: '<path d="M6 3h12v5c0 4-2 7-6 7s-6-3-6-7zm0 2H2c0 4 1 6 5 6m11-6h4c0 4-1 6-5 6m-5 4v5m-4 1h8"/>',
  play: '<path d="M6 4v16l14-8Z" fill="currentColor"/>',
  leave: '<path d="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m-1-9h12m-5-5 5 5-5 5"/>',
};

export function icon(name, size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}
