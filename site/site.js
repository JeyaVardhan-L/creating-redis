// Everything here is an extra. The pages read fine without it.
const root = document.documentElement;
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window */ } },
};

// Light and dark
const toggle = document.querySelector('[data-theme-toggle]');
const label = () => { toggle.textContent = root.dataset.theme === 'dark' ? 'Light' : 'Dark'; toggle.setAttribute('aria-label', `Switch to ${toggle.textContent.toLowerCase()} colours`); };
toggle.hidden = false;
label();
toggle.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  store.set('kvlab-theme', root.dataset.theme);
  label();
});

// Copy buttons
for (const button of document.querySelectorAll('.copy')) {
  if (!navigator.clipboard) continue;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.parentElement.querySelector('pre').textContent.trimEnd());
      button.textContent = 'Copied';
    } catch { button.textContent = 'Failed'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  });
}

// Which lessons are done. Kept in this browser only.
const done = new Set(JSON.parse(store.get('kvlab-done') || '[]'));
const mark = () => {
  for (const spot of document.querySelectorAll('[data-done]')) spot.textContent = done.has(spot.dataset.done) ? 'Done' : '';
};
mark();
const finish = document.querySelector('[data-finish]');
if (finish) {
  const id = finish.dataset.finish;
  const show = () => { finish.textContent = done.has(id) ? 'Mark as not done' : 'Mark as done'; };
  finish.hidden = false;
  show();
  finish.addEventListener('click', () => {
    if (!done.delete(id)) done.add(id);
    store.set('kvlab-done', JSON.stringify([...done]));
    show();
    mark();
  });
}

// The wire tool: a command in, its bytes out
const field = document.querySelector('#command');
if (field) {
  const body = document.querySelector('#wire-rows');
  const sum = document.querySelector('#wire-sum');
  const size = (text) => new TextEncoder().encode(text).length;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const draw = () => {
    const words = [...field.value.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
    const rows = words.length ? [[`*${words.length}\\r\\n`, `${plural(words.length, 'value')} to come`]] : [];
    let total = words.length ? size(`*${words.length}`) + 2 : 0;
    for (const word of words) {
      const n = size(word);
      rows.push([`$${n}\\r\\n`, `the next value has ${plural(n, 'byte')}`], [`${word}\\r\\n`, n ? 'the value' : 'an empty value']);
      total += size(`$${n}`) + 2 + n + 2;
    }
    body.replaceChildren(...rows.map((cells) => {
      const row = document.createElement('tr');
      row.append(...cells.map((text) => { const cell = document.createElement('td'); cell.textContent = text; return cell; }));
      return row;
    }));
    sum.textContent = words.length ? `${plural(total, 'byte')} in all. \\r\\n is two bytes.` : 'Type a command to see its bytes.';
  };
  field.disabled = false;
  field.addEventListener('input', draw);
  draw();
}
