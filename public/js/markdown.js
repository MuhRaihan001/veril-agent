import { escapeHtml } from './api.js';

export function renderMarkdown(raw) {
  const text = String(raw ?? '');
  const codeBlocks = [];
  const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const lines = withPlaceholders.split('\n');
  const html = [];
  let inList = false;

  const inline = (s) => escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  for (const line of lines) {
    const cbMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (cbMatch) {
      if (inList) { html.push('</ul>'); inList = false; }
      const cb = codeBlocks[Number(cbMatch[1])];
      html.push(
        `<div class="code-block"><div class="code-block-head"><span>${escapeHtml(cb.lang)}</span><button class="btn sm ghost" data-copy-code="${cbMatch[1]}">Copy</button></div><pre><code>${escapeHtml(cb.code)}</code></pre></div>`
      );
      continue;
    }

    const h3 = line.match(/^###\s+(.+)/);
    const h2 = line.match(/^##\s+(.+)/);
    const h1 = line.match(/^#\s+(.+)/);
    const ul = line.match(/^\s*[-*]\s+(.+)/);
    const bq = line.match(/^>\s*(.+)/);

    if (ul) {
      if (!inList) { html.push('<ul>'); inList = true; }
      html.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }
    if (inList) { html.push('</ul>'); inList = false; }

    if (h1) html.push(`<h1>${inline(h1[1])}</h1>`);
    else if (h2) html.push(`<h2>${inline(h2[1])}</h2>`);
    else if (h3) html.push(`<h3>${inline(h3[1])}</h3>`);
    else if (bq) html.push(`<blockquote>${inline(bq[1])}</blockquote>`);
    else if (line.trim() === '') html.push('');
    else html.push(`<p>${inline(line)}</p>`);
  }
  if (inList) html.push('</ul>');

  const wrapper = document.createElement('div');
  wrapper.className = 'md';
  wrapper.innerHTML = html.join('\n');
  wrapper.querySelectorAll('[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cb = codeBlocks[Number(btn.dataset.copyCode)];
      navigator.clipboard?.writeText(cb.code).then(() => {
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
      });
    });
  });
  return wrapper;
}
