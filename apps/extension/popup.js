// The popup: reads the page you're on, asks your CRM if you know them, and
// lets you add them, log a touch or write a note. Talks only to the CRM
// address you set up, with your API key. Builds every element with textContent,
// never from HTML strings, since names and notes come from web pages and the CRM.

const app = document.getElementById('app');

/** h('p', { class: 'muted' }, 'text', child…) */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function show(...nodes) {
  app.replaceChildren(...nodes.flat().filter(Boolean));
}

const settings = {
  async get() {
    const { server, key } = await chrome.storage.local.get(['server', 'key']);
    return server && key ? { server, key } : null;
  },
  async set(v) {
    await chrome.storage.local.set(v);
  },
  async clear() {
    await chrome.storage.local.remove(['server', 'key']);
  },
};

class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function api(cfg, method, path, body) {
  let res;
  try {
    res = await fetch(`${cfg.server}/api/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.key}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      `Can’t reach your CRM at ${cfg.server}. Is it running, and is this computer on the same network or tailnet?`,
      0,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(data.error || `The CRM answered ${res.status}.`, res.status, data);
  return data;
}

function cleanServer(input) {
  let s = input.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
}

// ─── Reading the page ────────────────────────────────────────────────────────

/** Runs inside the page. Must be self-contained. */
function readPage() {
  const meta = (p) =>
    document.querySelector(`meta[property="${p}"],meta[name="${p}"]`)?.content?.trim() || '';
  const text = (sel) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
  const out = {
    url: location.href,
    title: document.title,
    name: '',
    title_: '',
    company: '',
    email: '',
    link: location.origin + location.pathname,
    selection: String(getSelection() || '')
      .trim()
      .slice(0, 2000),
    kind: 'page',
  };
  const host = location.hostname.replace(/^www\./, '');
  if (host.endsWith('linkedin.com') && /^\/in\/[^/]+/.test(location.pathname)) {
    out.kind = 'linkedin';
    out.link = `https://www.linkedin.com${location.pathname.split('/').slice(0, 3).join('/')}`;
    out.name = text('main h1') || meta('og:title').split(/ [|–-] /)[0];
    const headline = text('main .text-body-medium') || meta('og:description');
    const m = headline.match(/^(.*?)\s+(?:at|@)\s+(.+)$/i);
    if (m) {
      out.title_ = m[1].trim();
      out.company = m[2].split(/[|·,]/)[0].trim();
    } else out.title_ = headline.slice(0, 120);
  } else if (host === 'github.com' && /^\/[^/]+\/?$/.test(location.pathname)) {
    out.kind = 'github';
    out.name = text('.vcard-fullname') || text('[itemprop="name"]');
    out.company = text('[itemprop="worksFor"]').replace(/^@/, '');
  } else if (
    (host === 'x.com' || host === 'twitter.com') &&
    /^\/[^/]+\/?$/.test(location.pathname)
  ) {
    out.kind = 'x';
    out.name = meta('og:title').split(' (')[0];
  }
  const mail = document.querySelector('a[href^="mailto:"]');
  if (mail) out.email = decodeURIComponent(mail.getAttribute('href').slice(7).split('?')[0]);
  return out;
}

async function currentPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || '')) return null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPage,
    });
    return res?.result ?? null;
  } catch {
    return {
      url: tab.url,
      title: tab.title,
      link: tab.url.split(/[?#]/)[0],
      name: '',
      kind: 'page',
    };
  }
}

// ─── Screens ─────────────────────────────────────────────────────────────────

function setupScreen(error) {
  const server = h('input', {
    id: 'server',
    placeholder: 'http://crm.local:3100',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const key = h('input', {
    id: 'key',
    placeholder: 'crm_…',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const msg = h('p', { class: 'err small', role: 'alert' }, error || '');
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Connect');
  const form = h(
    'form',
    {
      class: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        msg.textContent = '';
        const origin = cleanServer(server.value);
        if (!origin) return (msg.textContent = 'Enter your CRM’s address.');
        if (!key.value.trim().startsWith('crm_')) {
          return (msg.textContent = 'Paste an API key from Settings → Integrations.');
        }
        btn.disabled = true;
        try {
          const ok = await chrome.permissions.request({ origins: [`${origin}/*`] });
          if (!ok) throw new ApiError('The extension needs permission to talk to your CRM.', 0);
          const cfg = { server: origin, key: key.value.trim() };
          await api(cfg, 'GET', 'me');
          await settings.set(cfg);
          main();
        } catch (err) {
          msg.textContent = err.message;
          btn.disabled = false;
        }
      },
    },
    h('h1', {}, 'Connect your CRM'),
    h(
      'p',
      { class: 'muted small' },
      'In your CRM, open Settings → Integrations, make a key called “Browser extension”, and paste it here with the address you open the CRM at.',
    ),
    h('label', { for: 'server' }, 'CRM address', server),
    h('label', { for: 'key' }, 'API key', key),
    btn,
    msg,
  );
  show(form);
  server.focus();
}

function footer(cfg) {
  return h(
    'div',
    { class: 'row spread small muted' },
    h('a', { href: cfg.server, target: '_blank' }, 'Open CRM'),
    h(
      'button',
      {
        type: 'button',
        onclick: async () => {
          await settings.clear();
          setupScreen();
        },
      },
      'Disconnect',
    ),
  );
}

const TOUCH_KINDS = [
  ['social', 'Messaged'],
  ['email', 'Emailed'],
  ['call', 'Called'],
  ['meet', 'Met'],
];

function personScreen(cfg, person, page, flash) {
  const status = h('p', { class: 'small', role: 'status' }, flash || '');
  const setStatus = (text, ok = true) => {
    status.textContent = text;
    status.className = `small ${ok ? 'ok' : 'err'}`;
  };
  let kind = page?.kind === 'linkedin' ? 'social' : 'call';
  const chips = TOUCH_KINDS.map(([k, label]) =>
    h(
      'button',
      {
        type: 'button',
        class: 'chip',
        'aria-pressed': String(k === kind),
        onclick: (e) => {
          kind = k;
          for (const c of chips) c.setAttribute('aria-pressed', String(c === e.currentTarget));
        },
      },
      label,
    ),
  );
  const note = h('textarea', { id: 'note', placeholder: 'What about? (optional)' });
  const run = async (btn, fn) => {
    btn.disabled = true;
    try {
      await fn();
    } catch (err) {
      setStatus(err.message, false);
    } finally {
      btn.disabled = false;
    }
  };
  const logBtn = h('button', { type: 'button', class: 'primary' }, 'Log touch');
  logBtn.addEventListener('click', () =>
    run(logBtn, async () => {
      await api(cfg, 'POST', `people/${person.id}/touches`, { kind, note: note.value });
      note.value = '';
      const fresh = await api(cfg, 'GET', `people/${person.id}`);
      personScreen(cfg, fresh, page, `Logged with ${person.firstName}.`);
    }),
  );
  const noteBtn = h('button', { type: 'button' }, 'Save as note');
  noteBtn.addEventListener('click', () =>
    run(noteBtn, async () => {
      if (!note.value.trim()) return setStatus('Write the note first.', false);
      await api(cfg, 'POST', `people/${person.id}/notes`, { body: note.value });
      note.value = '';
      setStatus('Note saved.');
    }),
  );
  const last = person.lastTouchAt
    ? `Last in touch ${new Date(person.lastTouchAt).toLocaleDateString()}`
    : 'No touches yet';
  const health =
    person.health === 'due'
      ? ' · due for a check-in'
      : person.health === 'soon'
        ? ' · due soon'
        : '';
  show(
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'row spread' },
        h('h1', {}, person.name),
        h(
          'a',
          { href: `${cfg.server}/people/${person.id}`, target: '_blank', class: 'small' },
          'Open',
        ),
      ),
      person.title || person.company
        ? h('p', { class: 'muted' }, [person.title, person.company].filter(Boolean).join(' at '))
        : null,
      h('p', { class: 'small' }, last + health),
      person.tags?.length
        ? h(
            'div',
            { class: 'row' },
            person.tags.map((t) => h('span', { class: 'tag' }, t)),
          )
        : null,
      person.talkingPoints?.length
        ? [
            h('h2', {}, 'Bring up'),
            h(
              'ul',
              { class: 'small' },
              person.talkingPoints.map((p) => h('li', {}, p.body)),
            ),
          ]
        : null,
      person.reminders?.length
        ? [
            h('h2', {}, 'Reminders'),
            h(
              'ul',
              { class: 'small' },
              person.reminders.slice(0, 3).map((r) => h('li', {}, `${r.title} (${r.dueOn})`)),
            ),
          ]
        : null,
      person.notes?.[0]
        ? [
            h('h2', {}, 'Latest note'),
            h('p', { class: 'small' }, person.notes[0].body.slice(0, 280)),
          ]
        : null,
    ),
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'row', role: 'group', 'aria-label': 'What happened' }, chips),
      note,
      h('div', { class: 'row' }, logBtn, noteBtn),
      status,
    ),
    footer(cfg),
  );
}

function addScreen(cfg, page, candidates) {
  const field = (id, label, value) => {
    const input = h('input', { id, value: value || '', autocomplete: 'off' });
    return { input, el: h('label', { for: id }, label, input) };
  };
  const name = field('name', 'Name', page?.name || '');
  const title = field('title', 'Title', page?.title_);
  const company = field('company', 'Company', page?.company);
  const email = field('email', 'Email', page?.email);
  const tags = field('tags', 'Tags (comma separated)', '');
  const note = h('textarea', { id: 'add-note', placeholder: 'How you know them (optional)' });
  if (page?.selection) note.value = page.selection;
  const msg = h('p', { class: 'small err', role: 'alert' });
  const btn = h('button', { class: 'primary', type: 'submit' }, 'Add to CRM');

  const linkTo = (c) => {
    const b = h('button', { type: 'button' }, `This is ${c.name}`);
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await api(cfg, 'PATCH', `people/${c.id}`, {
          addLink: page?.kind !== 'page' ? page?.link : undefined,
          addEmail: page?.email || undefined,
        });
        const p = await api(cfg, 'GET', `people/${c.id}`);
        personScreen(cfg, p, page, 'Linked this page to them.');
      } catch (err) {
        msg.textContent = err.message;
        b.disabled = false;
      }
    });
    return b;
  };

  show(
    candidates?.length
      ? h(
          'div',
          { class: 'card' },
          h('p', { class: 'small' }, 'Someone with this name is already in your CRM:'),
          h('div', { class: 'row' }, candidates.slice(0, 3).map(linkTo)),
        )
      : null,
    h(
      'form',
      {
        class: 'card',
        onsubmit: async (e) => {
          e.preventDefault();
          msg.textContent = '';
          btn.disabled = true;
          try {
            const p = await api(cfg, 'POST', 'people', {
              name: name.input.value,
              title: title.input.value,
              company: company.input.value,
              email: email.input.value,
              link: page?.kind !== 'page' ? page?.link : '',
              note: note.value,
              tags: tags.input.value,
            });
            personScreen(cfg, p, page, p.created ? `Added ${p.name}.` : `Updated ${p.name}.`);
          } catch (err) {
            msg.textContent = err.message;
            btn.disabled = false;
          }
        },
      },
      h('h1', {}, page?.name ? 'Not in your CRM yet' : 'Add someone'),
      name.el,
      h('div', { class: 'grid2' }, title.el, company.el),
      email.el,
      tags.el,
      h('label', { for: 'add-note' }, 'Note', note),
      btn,
      msg,
    ),
    footer(cfg),
  );
  name.input.focus();
}

async function main() {
  const cfg = await settings.get();
  if (!cfg) return setupScreen();
  const page = await currentPage();
  try {
    const q = new URLSearchParams();
    if (page?.kind && page.kind !== 'page' && page.link) q.set('link', page.link);
    if (page?.email) q.set('email', page.email);
    if (page?.name) q.set('name', page.name);
    if ([...q].length) {
      const found = await api(cfg, 'GET', `people/lookup?${q}`);
      if (found.person) return personScreen(cfg, found.person, page);
      return addScreen(cfg, page, found.candidates);
    }
    await api(cfg, 'GET', 'me');
    addScreen(cfg, page, []);
  } catch (err) {
    if (err.status === 401) return setupScreen(err.message);
    show(h('p', { class: 'err' }, err.message), footer(cfg));
  }
}

main();
