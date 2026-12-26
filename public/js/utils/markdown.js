import { escapeHtml } from '../services/api.js';

function renderInline(raw) {
  // 1. Protect inline code spans first so *, _, ~, and links inside code aren't formatted
  const codeSpans = [];
  let text = String(raw ?? '').replace(/``([^`]+)``|`([^`\n]+)`/g, (_, dbl, sgl) => {
    const idx = codeSpans.length;
    codeSpans.push(escapeHtml(dbl ?? sgl ?? ''));
    return `\u0001CODE_${idx}\u0001`;
  });

  // 2. Escape remaining HTML
  text = escapeHtml(text);

  // 3. Markdown links [label](url) — protect them from bare-URL auto-linking
  const links = [];
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    const idx = links.length;
    links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return `\u0001LINK_${idx}\u0001`;
  });

  // 4. Bare URLs
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, url) => {
    return `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });

  // 5. Bold+Italic, Bold, Italic, Strikethrough (word-boundary safe for underscores so snake_case stays intact)
  text = text
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(.+?)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\n]+?)_(?=[^\w]|$)/g, '$1<em>$2</em>');

  // 6. Restore links & inline code spans
  text = text.replace(/\u0001LINK_(\d+)\u0001/g, (_, i) => links[Number(i)] || '');
  text = text.replace(/\u0001CODE_(\d+)\u0001/g, (_, i) => `<code>${codeSpans[Number(i)] ?? ''}</code>`);
  return text;
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}

export function renderMarkdown(raw, { streaming = false } = {}) {
  let text = String(raw ?? '').replace(/\r\n/g, '\n');

  if (streaming) {
    // Gracefully close an in-progress fenced code block so it renders cleanly while streaming
    const fenceMatches = text.match(/^[ \t]*```/gm) || [];
    if (fenceMatches.length % 2 === 1) {
      text += '\n```';
    }
  }

  // Extract fenced code blocks (supports optional language & CRLF)
  const codeBlocks = [];
  const withPlaceholders = text.replace(/^[ \t]*```([a-zA-Z0-9_+#.-]*)[ \t]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
    return `\n\u0000CODEBLOCK_${idx}\u0000\n`;
  });

  const lines = withPlaceholders.split('\n');
  const html = [];
  let listType = null; // 'ul' | 'ol' | null
  let inBlockquote = false;

  const closeList = () => {
    if (listType) {
      html.push(listType === 'ol' ? '</ol>' : '</ul>');
      listType = null;
    }
  };
  const closeBlockquote = () => {
    if (inBlockquote) {
      html.push('</blockquote>');
      inBlockquote = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1. Code block placeholder
    const cbMatch = line.trim().match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (cbMatch) {
      closeList();
      closeBlockquote();
      const cb = codeBlocks[Number(cbMatch[1])];
      html.push(
        `<div class="code-block"><div class="code-block-head"><span>${escapeHtml(cb.lang)}</span><button class="btn sm ghost" data-copy-code="${cbMatch[1]}">Copy</button></div><pre><code>${escapeHtml(cb.code)}</code></pre></div>`
      );
      continue;
    }

    // 2. Horizontal rule (---, ----, ***, ___)
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
      closeList();
      closeBlockquote();
      html.push('<hr>');
      continue;
    }

    // 3. GFM Table (header row followed by separator row)
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList();
      closeBlockquote();
      const headers = splitTableRow(line);
      const sepCells = splitTableRow(lines[i + 1]);
      const aligns = sepCells.map(c => {
        if (c.startsWith(':') && c.endsWith(':')) return 'center';
        if (c.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      i--; // step back so outer loop increments cleanly

      const ths = headers.map((h, ci) => `<th style="text-align:${aligns[ci] || 'left'}">${renderInline(h)}</th>`).join('');
      const trs = bodyRows.map(row => {
        const tds = headers.map((_, ci) => `<td style="text-align:${aligns[ci] || 'left'}">${renderInline(row[ci] ?? '')}</td>`).join('');
        return `<tr>${tds}</tr>`;
      }).join('');
      html.push(`<div class="md-table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // 4. Headings (# through ######)
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      closeList();
      closeBlockquote();
      const level = headingMatch[1].length;
      html.push(`<h${level}>${renderInline(headingMatch[2])}</h${level}>`);
      continue;
    }

    // 5. Blockquote (> ...)
    const bqMatch = line.match(/^\s*>\s?(.*)$/);
    if (bqMatch) {
      closeList();
      if (!inBlockquote) {
        html.push('<blockquote>');
        inBlockquote = true;
      }
      if (bqMatch[1].trim() === '') html.push('<br>');
      else html.push(`<p>${renderInline(bqMatch[1])}</p>`);
      continue;
    }
    closeBlockquote();

    // 6. Task list (- [x] / - [ ])
    const taskMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      if (listType !== 'ul') {
        closeList();
        html.push('<ul class="md-task-list">');
        listType = 'ul';
      }
      const checked = taskMatch[1].toLowerCase() === 'x' ? 'checked' : '';
      html.push(`<li class="md-task-item"><input type="checkbox" disabled ${checked}><span>${renderInline(taskMatch[2])}</span></li>`);
      continue;
    }

    // 7. Unordered list (-, *, +)
    const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        closeList();
        html.push('<ul>');
        listType = 'ul';
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    // 8. Ordered list (1. / 1))
    const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        closeList();
        html.push('<ol>');
        listType = 'ol';
      }
      html.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();

    // 9. Empty line or paragraph
    if (line.trim() === '') {
      continue;
    }
    html.push(`<p>${renderInline(line)}</p>`);
  }

  closeList();
  closeBlockquote();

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
