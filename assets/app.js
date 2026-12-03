(function () {
  'use strict';

  const { traditional, agentic, results } = window.SCENARIOS;
  const REAL_SECONDS_PER_SIM_SECOND = 0.4;
  const SPEEDS = [0.5, 1, 1.5, 2];
  const CITY_KEY = 'sf-demo-city';
  const view = document.getElementById('view');
  const modalRoot = document.getElementById('modal-root');
  let activeSims = [];

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children)) {
      if (child == null) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    copilot: ['M3 6.5C3 4 5 2.5 8 2.5s5 1.5 5 4v1.2l1.2.9c.5.4.8 1 .8 1.6v1.3c0 .5-.3 1-.8 1.3C12.6 13.9 10.4 14.5 8 14.5s-4.6-.6-6.2-1.7c-.5-.3-.8-.8-.8-1.3V10.2c0-.6.3-1.2.8-1.6L3 7.7V6.5Z', 'M5.5 8.2v1.6M10.5 8.2v1.6', 'M4.5 5.5c.8-.6 2-.6 2.6.2M11.5 5.5c-.8-.6-2-.6-2.6.2'],
    actions: ['M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1Z', 'M6.5 5.3v5.4L10.8 8 6.5 5.3Z'],
    ghas: ['M8 1.2 2.5 3v4c0 3.4 2.3 6.1 5.5 7.6 3.2-1.5 5.5-4.2 5.5-7.6V3L8 1.2Z', 'M5.5 8l1.8 1.8L10.8 6.3']
  };
  const icon = (name, cls = '') => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', `gh-icon ${cls}`.trim());
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name]) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  };
  const PRODUCTS = {
    copilot: { short: 'Copilot', name: 'GitHub Copilot', icon: 'copilot' },
    actions: { short: 'Actions', name: 'GitHub Actions', icon: 'actions' },
    ghas: { short: 'GHAS', name: 'GitHub Advanced Security', icon: 'ghas' }
  };

  const fmt = (seconds) => {
    const s = Math.max(0, Math.round(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  const getCity = () => localStorage.getItem(CITY_KEY) || 'London';
  const setCity = (city) => localStorage.setItem(CITY_KEY, city);

  // Mirrors the spec produced by the Spec Agent: required, 1-100 chars, XSS safe.
  function validateCity(raw) {
    const city = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!city) return { ok: false, error: 'City is required.' };
    if (city.length > 100) return { ok: false, error: 'City must be 100 characters or fewer.' };
    if (!/^[\p{L}\p{M}0-9 .,'-]+$/u.test(city)) return { ok: false, error: 'City contains unsupported characters.' };
    return { ok: true, city };
  }

  /* ───────────────────────── Simulator ───────────────────────── */

  class Simulator {
    constructor(scenario, options = {}) {
      this.s = scenario;
      this.opts = options;
      this.speed = 1;
      this.runId = 0;
      this.totalMs = scenario.target * REAL_SECONDS_PER_SIM_SECOND * 1000;
      const weights = scenario.steps.reduce((sum, st) => sum + (st.phase ? 0 : (st.w || 1)), 0);
      this.msPerWeight = this.totalMs / weights;
      this.root = this.build();
      this.reset();
    }

    build() {
      const s = this.s;
      this.clockEl = el('span', { class: 'sim-clock', 'aria-label': 'Elapsed simulated time' }, '⏱ 00:00');
      this.speedBtns = SPEEDS.map((sp) =>
        el('button', { class: 'speed', type: 'button', 'aria-pressed': String(sp === 1), onclick: () => this.setSpeed(sp, true) }, `${sp}x`));
      this.pills = s.phases.map((p) =>
        el('span', { class: `pill pill--${p.loop}`, 'data-phase': p.id, title: `${p.loop === 'inner' ? 'Inner' : 'Outer'} loop${p.agent ? ' · ' + p.agent : ''}` },
          [el('span', { 'aria-hidden': 'true' }, p.icon), ' ', p.label.toUpperCase()]));
      this.statEls = {};
      const stat = (key, label, cls) => {
        this.statEls[key] = el('b', { class: cls || '' });
        return el('span', {}, [`${label}: `, this.statEls[key]]);
      };
      const stats = [stat('files', 'Files'), stat('tests', 'Tests'), stat('coverage', 'Coverage'), stat('image', 'Image Size'), stat('vulns', 'Vulnerabilities')];
      if (s.showCost) stats.push(stat('cost', 'Cost', 'cost'));
      this.body = el('div', { class: 'sim-body', role: 'log', 'aria-live': 'polite' });
      this.startBtn = el('button', { class: `btn btn-start btn-${s.id}`, type: 'button', onclick: () => this.start() }, s.startLabel);
      this.railEls = {};
      const rail = s.platform ? el('div', { class: 'gh-rail', 'aria-label': 'GitHub platform status' }, Object.entries(PRODUCTS).map(([key, p]) => {
        this.railEls[key] = el('span', { class: 'gh-rail-status' });
        return el('div', { class: `gh-tile gh-tile--${key}`, 'data-state': 'idle' }, [icon(p.icon), el('span', { class: 'gh-tile-text' }, [el('b', { title: p.name }, [el('span', { class: 'full' }, p.name), el('span', { class: 'short' }, p.short)]), this.railEls[key]])]);
      })) : null;
      return el('section', { class: `sim sim--${s.id}`, 'aria-label': `${s.title} simulator` }, [
        el('div', { class: 'sim-titlebar' }, [
          el('span', { class: 'dots', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]),
          el('span', { class: 'host' }, s.host)
        ]),
        el('div', { class: 'sim-header' }, [
          el('span', { class: `badge badge-${s.id}` }, s.title.toUpperCase()),
          el('span', { class: 'sim-sub' }, s.subtitle),
          el('span', { class: 'spacer' }),
          this.clockEl,
          el('div', { class: 'speeds', role: 'group', 'aria-label': 'Playback speed' }, this.speedBtns)
        ]),
        el('div', { class: 'sim-phases' }, this.pills),
        el('div', { class: 'sim-stats' }, stats),
        rail,
        this.body,
        this.opts.hideStart ? null : el('div', { class: 'sim-footer' }, this.startBtn)
      ]);
    }

    setSpeed(sp, broadcast) {
      this.speed = sp;
      this.speedBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === sp)));
      if (broadcast && this.opts.onSpeed) this.opts.onSpeed(sp);
    }

    reset() {
      this.runId++;
      this.running = false;
      this.done = false;
      this.elapsed = 0;
      this.innerEnd = null;
      this.stats = { files: 0, tests: 0, coverage: '—', image: '—', vulns: '—', cost: 0 };
      this.renderStats();
      for (const key of Object.keys(this.railEls)) this.applyRail({ [key]: ['idle', 'Waiting'] });
      this.clockEl.textContent = '⏱ 00:00';
      this.clockEl.classList.remove('is-done');
      this.pills.forEach((p) => p.classList.remove('is-active', 'is-done'));
      this.body.replaceChildren(el('div', { class: 'sim-empty' }, [
        el('div', { class: 'sim-empty-icon', 'aria-hidden': 'true' }, this.s.icon),
        el('h3', {}, `${this.s.emptyTitle}`),
        el('p', {}, this.s.emptyText)
      ]));
      this.startBtn.disabled = false;
      this.startBtn.textContent = this.s.startLabel;
    }

    renderStats() {
      const st = this.stats;
      this.statEls.files.textContent = st.files;
      this.statEls.tests.textContent = st.tests;
      this.statEls.coverage.textContent = st.coverage;
      this.statEls.image.textContent = st.image;
      this.statEls.vulns.textContent = st.vulns;
      if (this.statEls.cost) this.statEls.cost.textContent = `$${st.cost.toFixed(2)}`;
    }

    applyStat(delta) {
      for (const [k, v] of Object.entries(delta)) {
        if (typeof v === 'number') this.stats[k] = +(this.stats[k] + v).toFixed(2);
        else this.stats[k] = v;
      }
      this.renderStats();
    }

    applyRail(update) {
      for (const [key, [state, text]] of Object.entries(update)) {
        const status = this.railEls[key];
        if (!status) continue;
        status.textContent = text;
        status.parentElement.parentElement.dataset.state = state;
      }
    }

    simSeconds() {
      return Math.min(this.s.target, this.elapsed / (REAL_SECONDS_PER_SIM_SECOND * 1000));
    }

    tick(id) {
      // Interval + wall-clock delta keeps playback accurate even when the tab is throttled.
      let last = performance.now();
      const timer = setInterval(() => {
        if (id !== this.runId || !this.running) { clearInterval(timer); return; }
        const now = performance.now();
        this.elapsed += (now - last) * this.speed;
        last = now;
        this.clockEl.textContent = `⏱ ${fmt(this.simSeconds())}`;
        for (const w of this.waiters.splice(0)) {
          if (w.onProgress) w.onProgress(this.elapsed);
          if (this.elapsed >= w.at) w.resolve(); else this.waiters.push(w);
        }
      }, 30);
    }

    waitUntil(at, onProgress) {
      return new Promise((resolve) => this.waiters.push({ at, resolve, onProgress }));
    }

    scroll() {
      this.body.scrollTop = this.body.scrollHeight;
    }

    async start() {
      this.reset();
      const id = this.runId;
      this.running = true;
      this.waiters = [];
      this.startBtn.disabled = true;
      this.startBtn.textContent = 'Running…';
      this.body.replaceChildren();
      this.tick(id);
      let cursor = 0;
      let activePill = null;
      for (const step of this.s.steps) {
        if (id !== this.runId) return;
        if (step.phase) {
          if (activePill) activePill.classList.replace('is-active', 'is-done');
          activePill = this.pills.find((p) => p.dataset.phase === step.phase);
          activePill.classList.add('is-active');
          const phase = this.s.phases.find((p) => p.id === step.phase);
          if (phase.loop === 'outer' && this.innerEnd == null) this.innerEnd = this.simSeconds();
          continue;
        }
        const dur = (step.w || 1) * this.msPerWeight;
        const start = cursor;
        cursor += dur;
        const line = this.renderStep(step);
        const typed = step.k === '$' && this.s.id === 'sdlc';
        if (typed) {
          const target = line.querySelector('.typed');
          const full = step.t;
          target.textContent = '';
          await this.waitUntil(start + dur * 0.7, (now) => {
            const n = Math.min(full.length, Math.ceil(((now - start) / (dur * 0.7)) * full.length));
            target.textContent = full.slice(0, Math.max(0, n));
          });
          target.textContent = full;
          line.classList.remove('is-typing');
        }
        if (id !== this.runId) return;
        if (step.stat) this.applyStat(step.stat);
        if (step.rail) this.applyRail(step.rail);
        this.scroll();
        await this.waitUntil(cursor);
      }
      if (id !== this.runId) return;
      if (activePill) activePill.classList.replace('is-active', 'is-done');
      this.running = false;
      this.done = true;
      this.elapsed = this.totalMs;
      this.clockEl.textContent = `⏱ ${fmt(this.s.target)}`;
      this.clockEl.classList.add('is-done');
      this.renderSummary();
      this.startBtn.disabled = false;
      this.startBtn.textContent = '↻ Reset & Run Again';
      if (this.opts.onDone) this.opts.onDone(this);
    }

    renderStep(step) {
      let node;
      const who = step.who ? el('span', { class: `who who-${slug(step.who)}` }, `[${step.who}]`) : null;
      switch (step.k) {
        case '$':
          node = el('div', { class: `ln ln-cmd${this.s.id === 'sdlc' ? ' is-typing' : ''}` }, [el('span', { class: 'prompt' }, '$ '), el('span', { class: 'typed' }, step.t)]);
          break;
        case 'code':
          node = el('pre', { class: 'ln ln-code' }, step.t);
          break;
        case 'box':
          node = el('div', { class: 'ln-box' }, [el('div', { class: 'box-title' }, step.title), el('pre', {}, step.t)]);
          break;
        case 'orch':
          node = el('div', { class: 'ln ln-orch' }, [el('span', { class: 'who who-orchestrator' }, '[Orchestrator]'), ' ', step.t]);
          break;
        case 'agent':
          node = el('div', { class: 'ln ln-agent' }, [who]);
          break;
        case 'think':
          node = el('div', { class: 'ln ln-think' }, [who, ' 💭 ', step.t]);
          break;
        case 'info':
          node = el('div', { class: 'ln ln-info' }, [who, ' ', step.t]);
          break;
        case 'done':
          node = el('div', { class: 'ln ln-done' }, [who, ' ✅ ', step.t]);
          break;
        case 'tool':
          node = el('div', { class: 'ln ln-tool' }, [el('span', { class: 'ok' }, '✓ '), step.t]);
          break;
        case 'run':
          node = el('div', { class: 'ln ln-run' }, ['⚡ ', step.t]);
          break;
        case 'created':
          node = el('div', { class: 'ln ln-created' }, ['→ ', step.t]);
          break;
        case 'gh': {
          const p = PRODUCTS[step.svc];
          node = el('div', { class: `ln ln-gh ln-gh--${step.svc}` }, [el('span', { class: 'gh-chip' }, [icon(p.icon), p.name]), ' ', step.t]);
          break;
        }
        case 'workflow':
          node = el('div', { class: 'gh-card gh-card--actions' }, [
            el('div', { class: 'gh-card-head' }, [icon('actions'), el('b', {}, step.title), el('span', { class: 'gh-run-ok' }, '✓ Success'), el('span', { class: 'muted' }, step.meta)]),
            el('ol', { class: 'gh-jobs' }, step.jobs.map(([name, time], i) => [
              i ? el('li', { class: 'gh-job-link', 'aria-hidden': 'true' }) : null,
              el('li', { class: 'gh-job', style: `animation-delay:${i * 0.15}s` }, [el('span', { class: 'gh-job-ok', 'aria-hidden': 'true' }, '✓'), el('span', {}, name), el('span', { class: 'muted' }, time)])
            ]).flat())
          ]);
          break;
        case 'security':
          node = el('div', { class: 'gh-card gh-card--ghas' }, [
            el('div', { class: 'gh-card-head' }, [icon('ghas'), el('b', {}, step.title), el('span', { class: 'muted' }, step.meta)]),
            el('div', { class: 'gh-sec-grid' }, step.rows.map(([tool, value, note, tone]) =>
              el('div', { class: `gh-sec gh-sec--${tone}` }, [el('span', { class: 'gh-sec-tool' }, tool), el('b', {}, value), el('span', { class: 'muted' }, note)])))
          ]);
          break;
        default:
          node = el('div', { class: `ln ln-${step.k}` }, step.t);
      }
      this.body.append(node);
      this.scroll();
      return node;
    }

    renderSummary() {
      const total = this.s.target;
      const inner = this.innerEnd ?? total;
      const sum = this.s.summary({ time: fmt(total), inner: fmt(inner), outer: fmt(total - inner), files: this.stats.files });
      const actions = el('div', { class: 'summary-actions' }, [
        el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => this.start() }, '↻ Reset & Run Again'),
        el('a', { class: 'btn btn-ghost', href: `#/app?v=${this.s.id === 'sdlc' ? 'traditional' : 'agentic'}` }, '🌤 Launch the weather app')
      ]);
      this.body.append(el('div', { class: `summary summary-${sum.tone}` }, [
        el('div', { class: 'summary-title' }, sum.title),
        el('dl', {}, sum.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))])),
        sum.quote ? el('p', { class: 'summary-quote' }, sum.quote) : null,
        this.opts.hideActions ? null : actions
      ]));
      this.scroll();
    }

    destroy() {
      this.runId++;
      this.running = false;
    }
  }

  const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, '-');

  /* ───────────────────────── Modal ───────────────────────── */

  function showRaceResults() {
    const speedup = (traditional.target / agentic.target).toFixed(1);
    const icon = { good: '✓', warn: '!', bad: '✕' };
    const close = () => { modalRoot.replaceChildren(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    const dialog = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'race-title' }, [
      el('h2', { id: 'race-title' }, '🏁 Race Results'),
      el('p', { class: 'modal-sub' }, ['Same developer. Same task. ', el('strong', {}, `${speedup}x faster.`), ' Higher quality.']),
      el('div', { class: 'race-times' }, [
        el('div', {}, [el('span', {}, '⌨️ Traditional'), el('b', { class: 'time-bad' }, `~${fmt(traditional.target).replace(/^0/, '')}`)]),
        el('div', {}, [el('span', {}, '🤖 Agentic'), el('b', { class: 'time-good' }, `~${fmt(agentic.target).replace(/^0/, '')}`)])
      ]),
      el('table', { class: 'results' }, [
        el('thead', {}, el('tr', {}, [el('th', {}, 'Requirement'), el('th', {}, 'Traditional'), el('th', {}, 'Agentic')])),
        el('tbody', {}, results.map(([req, t, a]) => el('tr', {}, [
          el('td', {}, req),
          el('td', {}, [el('span', { class: `ico ico-${t[0]}`, 'aria-hidden': 'true' }, icon[t[0]]), ' ', t[1]]),
          el('td', {}, [el('span', { class: `ico ico-${a[0]}`, 'aria-hidden': 'true' }, icon[a[0]]), ' ', a[1]])
        ])))
      ]),
      el('p', { class: 'modal-dismiss' }, 'Click anywhere to dismiss')
    ]);
    modalRoot.replaceChildren(el('div', { class: 'modal-backdrop', onclick: close }, dialog));
  }

  /* ───────────────────────── Views ───────────────────────── */

  const SDLC_STEPS = [
    ['📋', 'Planning', 'Scope, budget, timeline'], ['📝', 'Requirements', 'Gather & document needs'],
    ['🏗️', 'System Design', 'Architecture & DB design'], ['💻', 'Implementation', 'Coding & unit testing'],
    ['🧪', 'Testing & QA', 'Integration & regression tests'], ['🚀', 'Deployment', 'Release to production'],
    ['🔧', 'Maintenance', 'Bug fixes & patches'], ['✅', 'Evaluation', 'KPIs & performance review']
  ];
  const ADLC_STEPS = [
    ['🎯', 'Goal Definition', 'Intent, outcomes, constraints'], ['📄', 'Build PRD', 'Product spec & expected outcomes'],
    ['🧩', 'Write Skills', 'Tools, prompts & capabilities'], ['🤖', 'Orchestrate Agents', 'Spec, code, quality, review, deploy'],
    ['⌨️', 'Autonomous Coding', 'Agents write, refactor & use tools'], ['🧪', 'Autonomous Testing', 'Agent-run test suites & evals'],
    ['🔍', 'Manual Eval', 'Approval, correction & steering'], ['🚀', 'Deployment', 'Auto CI/CD via agents'],
    ['📊', 'Monitoring', 'Live perf, drift detection']
  ];
  const COMPARISON = [
    ['Driver', 'Every phase is manually executed by human developers', 'Agents autonomously handle execution across phases'],
    ['Planning', 'Scope, budget, and requirements are locked in upfront', 'Goals and the PRD evolve dynamically as agents learn'],
    ['Dev Speed', "Phases can't begin until the previous one is signed off", 'Multiple sub-agents work in parallel across tasks'],
    ['Testing', 'QA is a dedicated phase that happens after design', 'Agents run tests continuously throughout coding'],
    ['Adaptability', 'Changing requirements mid-cycle triggers rework', 'Agents re-plan and self-correct in real time'],
    ['Feedback Loop', 'Learning happens at retrospectives held at the end', 'Agents monitor live performance and detect anomalies']
  ];

  const PLATFORM = [
    ['copilot', 'GitHub Copilot', ['Coding agent: issue → draft PR', 'Copilot code review on every PR', 'Copilot Autofix for security alerts', 'Agent mode + MCP tools'], 'Spec · Coding · Review agents'],
    ['actions', 'GitHub Actions', ['Ephemeral runners for agents', 'CI: lint, test, build on every push', 'CodeQL workflow on pull requests', 'Deploy with environments + approvals'], 'Quality · Deploy agents'],
    ['ghas', 'GitHub Advanced Security', ['CodeQL code scanning', 'Secret scanning + push protection', 'Dependabot + dependency review', 'Artifact attestations (SLSA)'], 'Guardrails for every agent']
  ];

  const flow = (steps, kind) => el('ol', { class: `flow flow-${kind}` }, steps.map(([icon, title, desc]) =>
    el('li', { class: 'flow-card' }, [el('span', { class: 'flow-icon', 'aria-hidden': 'true' }, icon), el('h4', {}, title), el('p', {}, desc)])));

  function homeView() {
    const cityInput = el('input', { id: 'demo-city', class: 'input', value: getCity(), maxlength: '100', autocomplete: 'off', 'aria-describedby': 'city-err' });
    const cityErr = el('span', { id: 'city-err', class: 'field-error', role: 'alert' });
    const launch = (e) => {
      e.preventDefault();
      const v = validateCity(cityInput.value);
      if (!v.ok) { cityErr.textContent = v.error; return; }
      setCity(v.city);
      location.hash = `#/app?city=${encodeURIComponent(v.city)}`;
    };
    return el('div', { class: 'page' }, [
      el('section', { class: 'hero' }, [
        el('h1', {}, [el('span', { class: 'grad-sdlc' }, 'SDLC'), el('span', { class: 'arrow', 'aria-hidden': 'true' }, ' → '), el('span', { class: 'grad-adlc' }, 'ADLC')]),
        el('p', {}, 'Understand how agents have transformed software development — from the inner loop to the outer loop.')
      ]),
      el('section', { class: 'panel' }, [el('span', { class: 'tag tag-sdlc' }, 'SDLC (Software Development Lifecycle)'), flow(SDLC_STEPS, 'sdlc')]),
      el('section', { class: 'panel panel-adlc' }, [el('span', { class: 'tag tag-adlc' }, 'ADLC (Agentic Development Life Cycle)'), flow(ADLC_STEPS, 'adlc')]),
      el('section', { class: 'compare', 'aria-labelledby': 'platform-h' }, [
        el('h2', { id: 'platform-h' }, '$ gh adlc --powered-by github'),
        el('div', { class: 'platform-grid' }, PLATFORM.map(([key, title, items, agents]) => el('article', { class: 'platform-card' }, [
          el('header', {}, [icon(PRODUCTS[key].icon), el('h3', {}, title)]),
          el('ul', {}, items.map((i) => el('li', {}, i))),
          el('p', { class: 'agents' }, agents)
        ])))
      ]),
      el('section', { class: 'compare' }, [
        el('h2', {}, 'Side-by-Side Comparison'),
        el('div', { class: 'table-wrap' }, el('table', { class: 'cmp' }, [
          el('thead', {}, el('tr', {}, [el('th', {}, 'Particulars'), el('th', { class: 'c-sdlc' }, 'SDLC'), el('th', { class: 'c-adlc' }, 'ADLC')])),
          el('tbody', {}, COMPARISON.map(([k, a, b]) => el('tr', {}, [el('th', { scope: 'row' }, k), el('td', {}, a), el('td', { class: 'c-adlc' }, b)])))
        ]))
      ]),
      el('section', { class: 'cta' }, [
        el('h2', {}, 'See the inner and outer loop accelerate'),
        el('div', { class: 'cta-buttons' }, [
          el('a', { class: 'btn btn-lg btn-sdlc', href: '#/sdlc' }, '⌨️ Traditional SDLC'),
          el('a', { class: 'btn btn-lg btn-race', href: '#/race' }, '▶ Watch the Race — SDLC vs ADLC'),
          el('a', { class: 'btn btn-lg btn-adlc', href: '#/adlc' }, '🤖 ADLC — 5 Agents')
        ]),
        el('p', { class: 'muted small' }, 'See a traditional developer race against 5 AI agents building the same app'),
        el('form', { class: 'city-form', onsubmit: launch }, [
          el('label', { for: 'demo-city' }, 'Demo city'),
          cityInput,
          el('button', { class: 'btn btn-ghost', type: 'submit' }, '🌤 Launch weather app'),
          cityErr
        ])
      ])
    ]);
  }

  function singleSimView(scenario) {
    const sim = new Simulator(scenario);
    activeSims = [sim];
    return el('div', { class: 'page page-sim' }, [
      el('div', { class: 'sim-nav' }, [el('a', { href: '#/', class: 'back' }, '← Back to comparison'), el('a', { href: '#/race', class: 'back' }, 'Race both →')]),
      sim.root
    ]);
  }

  function raceView() {
    let finished = 0;
    const onDone = () => { if (++finished === 2) { startBtn.disabled = false; startBtn.textContent = '↻ Reset & Race Again'; setTimeout(showRaceResults, 600); } };
    const sync = (sp) => sims.forEach((s) => s.setSpeed(sp, false));
    const sims = [traditional, agentic].map((sc) => new Simulator(sc, { hideStart: true, onDone, onSpeed: sync }));
    activeSims = sims;
    const startBtn = el('button', { class: 'btn btn-lg btn-race', type: 'button', onclick: () => {
      finished = 0;
      startBtn.disabled = true;
      startBtn.textContent = 'Racing…';
      sims.forEach((s) => s.start());
    } }, '▶ Start Race — Traditional vs Agentic');
    return el('div', { class: 'page page-race' }, [
      el('div', { class: 'sim-nav' }, [el('a', { href: '#/', class: 'back' }, '← Back to comparison')]),
      el('div', { class: 'race-grid' }, sims.map((s) => s.root)),
      el('div', { class: 'race-footer' }, [
        startBtn,
        el('button', { class: 'btn btn-ghost', type: 'button', onclick: showRaceResults }, '🏁 Show results'),
        el('p', { class: 'muted small' }, 'Powered by GitHub Copilot • GitHub Actions • GitHub Advanced Security • MCP Tools')
      ])
    ]);
  }

  /* ───────────────────────── Weather app ───────────────────────── */

  const WMO = {
    0: ['Clear sky', '☀️'], 1: ['Mainly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast clouds', '☁️'],
    45: ['Fog', '🌫️'], 48: ['Rime fog', '🌫️'], 51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Dense drizzle', '🌧️'],
    56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'], 61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'],
    66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'], 71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'],
    77: ['Snow grains', '🌨️'], 80: ['Rain showers', '🌦️'], 81: ['Rain showers', '🌧️'], 82: ['Violent showers', '⛈️'],
    85: ['Snow showers', '🌨️'], 86: ['Snow showers', '❄️'], 95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, hail', '⛈️']
  };
  const wmo = (c) => WMO[c] || ['Unknown', '🌡️'];

  async function fetchWeather(city) {
    const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(city)}`);
    if (!geo.ok) throw new Error('Location service unavailable. Try again shortly.');
    const g = await geo.json();
    const place = g.results && g.results[0];
    if (!place) { const e = new Error(`No city found matching “${city}”.`); e.notFound = true; throw e; }
    const params = new URLSearchParams({
      latitude: place.latitude, longitude: place.longitude, timezone: 'auto', forecast_days: '5',
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min'
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!res.ok) throw new Error('Weather service unavailable. Try again shortly.');
    return { place, data: await res.json() };
  }

  function appView(query) {
    const variant = query.get('v') === 'traditional' ? 'traditional' : 'agentic';
    const initial = validateCity(query.get('city') || getCity());
    const input = el('input', { class: 'input', id: 'city', maxlength: '100', value: initial.ok ? initial.city : '', placeholder: 'Enter city', autocomplete: 'off', 'aria-label': 'City' });
    const out = el('div', { class: 'wx-out', 'aria-live': 'polite' });

    const search = async (e) => {
      if (e) e.preventDefault();
      const v = validateCity(input.value);
      if (!v.ok) { out.replaceChildren(el('div', { class: 'wx-error' }, `400 · ${v.error}`)); return; }
      setCity(v.city);
      history.replaceState(null, '', `#/app?city=${encodeURIComponent(v.city)}${variant === 'traditional' ? '&v=traditional' : ''}`);
      out.replaceChildren(el('div', { class: 'wx-loading' }, `Fetching live weather for ${v.city}…`));
      try {
        const { place, data } = await fetchWeather(v.city);
        out.replaceChildren(variant === 'traditional' ? basicCard(data) : richCard(place, data));
      } catch (err) {
        out.replaceChildren(el('div', { class: 'wx-error' }, `${err.notFound ? '404' : '503'} · ${err.message}`));
      }
    };

    const variantSwitch = el('div', { class: 'variant' }, [
      el('a', { href: `#/app?v=traditional&city=${encodeURIComponent(input.value)}`, 'aria-current': variant === 'traditional' ? 'page' : null }, '⌨️ Traditional build'),
      el('a', { href: `#/app?city=${encodeURIComponent(input.value)}`, 'aria-current': variant === 'agentic' ? 'page' : null }, '🤖 Agentic build')
    ]);

    const page = el('div', { class: `page wx wx-${variant}` }, [
      el('div', { class: 'sim-nav' }, [el('a', { href: '#/', class: 'back' }, '← Back to comparison'), variantSwitch]),
      variant === 'traditional'
        ? el('div', { class: 'wx-plain' }, [el('h1', {}, 'Weather Dashboard'), el('form', { onsubmit: search }, [input, el('button', { type: 'submit' }, 'Search')]), out])
        : el('div', { class: 'wx-shell' }, [
          el('header', { class: 'wx-head' }, [el('h1', {}, '🌤 Weather Dashboard'), el('p', { class: 'muted' }, 'Built by the ADLC pipeline · live data from Open-Meteo')]),
          el('form', { class: 'wx-search', onsubmit: search, role: 'search' }, [input, el('button', { class: 'btn btn-adlc', type: 'submit' }, 'Search')]),
          out
        ])
    ]);
    if (initial.ok) setTimeout(search, 0);
    else if (query.has('city')) out.replaceChildren(el('div', { class: 'wx-error' }, `400 · ${initial.error}`));
    return page;
  }

  function basicCard(data) {
    return el('p', {}, `Temp: ${data.current.temperature_2m}`);
  }

  function richCard(place, data) {
    const c = data.current;
    const [desc, dayIcon] = wmo(c.weather_code);
    const icon = c.is_day === 0 && c.weather_code <= 2 ? '🌙' : dayIcon;
    const region = [place.admin1, place.country].filter(Boolean).join(', ');
    const u = data.current_units || {};
    const days = data.daily.time.map((t, i) => {
      const [d, ic] = wmo(data.daily.weather_code[i]);
      const label = i === 0 ? 'Today' : new Date(`${t}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
      return el('li', { title: d }, [el('span', {}, label), el('span', { class: 'fc-icon', 'aria-hidden': 'true' }, ic),
        el('span', {}, [el('b', {}, `${Math.round(data.daily.temperature_2m_max[i])}°`), ' ', el('span', { class: 'muted' }, `${Math.round(data.daily.temperature_2m_min[i])}°`)])]);
    });
    const localTime = new Date().toLocaleTimeString(undefined, { timeZone: data.timezone, hour: '2-digit', minute: '2-digit' });
    return el('article', { class: 'wx-card' }, [
      el('div', { class: 'wx-main' }, [
        el('div', {}, [el('h2', {}, place.name), el('p', { class: 'muted' }, `${region} · local time ${localTime}`)]),
        el('div', { class: 'wx-temp' }, [el('span', { class: 'wx-icon', 'aria-hidden': 'true' }, icon), `${Math.round(c.temperature_2m)}°C`])
      ]),
      el('p', { class: 'wx-desc' }, desc),
      el('dl', { class: 'wx-metrics' }, [
        el('div', {}, [el('dt', {}, 'Feels like'), el('dd', {}, `${Math.round(c.apparent_temperature)}°C`)]),
        el('div', {}, [el('dt', {}, 'Humidity'), el('dd', {}, `${c.relative_humidity_2m}${u.relative_humidity_2m || '%'}`)]),
        el('div', {}, [el('dt', {}, 'Wind'), el('dd', {}, `${Math.round(c.wind_speed_10m)} ${u.wind_speed_10m || 'km/h'}`)])
      ]),
      el('ol', { class: 'wx-forecast', 'aria-label': '5-day forecast' }, days)
    ]);
  }

  /* ───────────────────────── Router ───────────────────────── */

  function route() {
    activeSims.forEach((s) => s.destroy());
    activeSims = [];
    modalRoot.replaceChildren();
    const raw = location.hash.replace(/^#/, '') || '/';
    const [path, qs] = raw.split('?');
    const query = new URLSearchParams(qs || '');
    const routes = { '/': homeView, '/sdlc': () => singleSimView(traditional), '/adlc': () => singleSimView(agentic), '/race': raceView, '/app': () => appView(query) };
    const render = routes[path] || homeView;
    view.replaceChildren(render());
    const key = Object.keys(routes).find((k) => k === path) || '/';
    document.querySelectorAll('[data-nav]').forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href') === `#${key}`)));
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', route);
  route();
})();
