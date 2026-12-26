export function providerIconSvg(provider, size = 15) {
  const p = String(provider || '').toLowerCase();
  if (p === 'gemini') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs><linearGradient id="gemGrad_${size}" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#3B82F6"/><stop offset="50%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#10B981"/>
      </linearGradient></defs>
      <path d="M12 2C12.9 7.4 16.6 11.1 22 12C16.6 12.9 12.9 16.6 12 22C11.1 16.6 7.4 12.9 2 12C7.4 11.1 11.1 7.4 12 2Z" fill="url(#gemGrad_${size})"/>
    </svg>`;
  }
  if (p === 'claude') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g stroke="#E07A48" stroke-width="2.1" stroke-linecap="round">
        <line x1="12" y1="2.5" x2="12" y2="21.5"/>
        <line x1="2.5" y1="12" x2="21.5" y2="12"/>
        <line x1="5.2" y1="5.2" x2="18.8" y2="18.8"/>
        <line x1="18.8" y1="5.2" x2="5.2" y2="18.8"/>
      </g>
    </svg>`;
  }
  if (p === 'openai') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="#10B981" stroke-width="2"/>
      <path d="M12 5.5v13M5.5 12h13" stroke="#10B981" stroke-width="1.6" stroke-linecap="round" opacity="0.75"/>
    </svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7" stroke="#94A3B8" stroke-width="2"/></svg>`;
}
