(function () {
  'use strict';

  const input = document.getElementById('yaml-input');
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const scoreBox = document.getElementById('score-box');
  const scoreNum = document.getElementById('score-num');
  const typeLabel = document.getElementById('type-label');
  const countsEl = document.getElementById('counts');
  const findingsList = document.getElementById('findings-list');
  const diffView = document.getElementById('diff-view');
  const hardenedView = document.getElementById('hardened-view');
  const toastEl = document.getElementById('toast');

  let lastResult = null;
  let activeTab = 'findings';
  let activeSeverity = 'all';

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function render() {
    const raw = input.value;
    const res = window.YamlGuard.auditManifest(raw);
    lastResult = res;

    scoreNum.textContent = res.type === 'empty' ? '--' : String(res.score);
    scoreBox.className = 'score-box ' + (
      res.type === 'empty' ? '' :
      res.score >= 80 ? 'score-good' :
      res.score >= 50 ? 'score-warn' : 'score-bad'
    );

    const typeNames = {
      compose: 'Docker Compose',
      kubernetes: 'Kubernetes YAML',
      mixed: 'Compose + Kubernetes',
      unknown: 'YAML (not Compose/K8s)',
      empty: 'Paste or drop a YAML file'
    };
    typeLabel.textContent = `${typeNames[res.type] || res.type}${res.docCount > 1 ? ` (${res.docCount} docs)` : ''}`;

    countsEl.innerHTML = [
      ['critical', 'Critical'],
      ['high', 'High'],
      ['medium', 'Medium'],
      ['low', 'Low']
    ].map(([k, label]) =>
      `<button type="button" class="badge sev-${k}" data-filter="${k}" style="opacity:${activeSeverity === 'all' || activeSeverity === k ? 1 : 0.45}">${res.counts[k]} ${label}</button>`
    ).join('') + (activeSeverity !== 'all' ? `<button type="button" data-filter="all" style="font-size:0.75rem;padding:3px 8px;">Show all</button>` : '');

    // Findings list
    const visible = activeSeverity === 'all'
      ? res.findings
      : res.findings.filter((f) => f.severity === activeSeverity);

    if (res.type === 'empty') {
      findingsList.innerHTML = `<div class="empty-state">Paste a <code>docker-compose.yml</code> or Kubernetes manifest, or load one of the examples above. Nothing leaves your browser.</div>`;
    } else if (res.type === 'unknown') {
      findingsList.innerHTML = `<div class="empty-state">Could not detect a <code>services:</code> block (Docker Compose) or <code>apiVersion</code>/<code>kind</code> (Kubernetes). Check indentation and try again.</div>`;
    } else if (!visible.length) {
      findingsList.innerHTML = `<div class="empty-state">No findings${activeSeverity !== 'all' ? ` for severity "${activeSeverity}"` : ''}. Solid baseline!</div>`;
    } else {
      findingsList.innerHTML = visible.map((f) => `
        <article class="finding">
          <div class="finding-head">
            <span class="badge sev-${f.severity}">${f.severity}</span>
            <span class="rule-id">${escapeHtml(f.id)}</span>
            <span class="scope-tag">${escapeHtml(f.scope)}</span>
            ${f.autoFixable ? '<span class="rule-id" style="color:#86efac;">auto-fixable</span>' : ''}
          </div>
          <div class="finding-title">${escapeHtml(f.title)}</div>
          <p>${escapeHtml(f.detail)}</p>
          <p class="fix"><strong>Fix:</strong> ${escapeHtml(f.fix)}</p>
        </article>
      `).join('');
    }

    // Diff view
    const changed = res.diff.some((d) => d.type !== 'same');
    if (!changed) {
      diffView.innerHTML = `<span class="diff-line diff-same"># No automatic patches needed or manifest not recognized.</span>`;
    } else {
      diffView.innerHTML = res.diff.map((d) => {
        const prefix = d.type === 'add' ? '+ ' : d.type === 'del' ? '- ' : '  ';
        return `<span class="diff-line diff-${d.type}">${escapeHtml(prefix + d.text)}</span>`;
      }).join('');
    }

    // Hardened view
    hardenedView.textContent = res.hardened || '';
  }

  function switchTab(name) {
    activeTab = name;
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === name);
    });
    document.getElementById('panel-findings').classList.toggle('hidden', name !== 'findings');
    document.getElementById('panel-diff').classList.toggle('hidden', name !== 'diff');
    document.getElementById('panel-hardened').classList.toggle('hidden', name !== 'hardened');
  }

  // Events
  input.addEventListener('input', render);

  countsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    const f = btn.dataset.filter;
    activeSeverity = activeSeverity === f ? 'all' : f;
    render();
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btn-example-compose').addEventListener('click', () => {
    input.value = window.YamlGuard.EXAMPLES.compose;
    activeSeverity = 'all';
    render();
  });

  document.getElementById('btn-example-k8s').addEventListener('click', () => {
    input.value = window.YamlGuard.EXAMPLES.kubernetes;
    activeSeverity = 'all';
    render();
  });

  document.getElementById('btn-clear').addEventListener('click', () => {
    input.value = '';
    activeSeverity = 'all';
    render();
  });

  document.getElementById('btn-upload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      input.value = String(reader.result || '');
      activeSeverity = 'all';
      render();
      showToast(`Loaded ${file.name} locally`);
    };
    reader.readAsText(file);
    fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((ev) => {
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      input.value = String(reader.result || '');
      activeSeverity = 'all';
      render();
      showToast(`Loaded ${file.name} locally`);
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-copy-hardened').addEventListener('click', async () => {
    if (!lastResult || !lastResult.hardened) return;
    await navigator.clipboard.writeText(lastResult.hardened);
    showToast('Hardened YAML copied');
  });

  document.getElementById('btn-download-hardened').addEventListener('click', () => {
    if (!lastResult || !lastResult.hardened) return;
    const blob = new Blob([lastResult.hardened], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = lastResult.type === 'kubernetes' ? 'hardened-manifest.yaml' : 'docker-compose.hardened.yml';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded hardened YAML');
  });

  document.getElementById('btn-copy-md').addEventListener('click', async () => {
    if (!lastResult) return;
    await navigator.clipboard.writeText(window.YamlGuard.toMarkdownReport(lastResult));
    showToast('Markdown report copied');
  });

  // Boot with Compose example
  input.value = window.YamlGuard.EXAMPLES.compose;
  render();
})();
