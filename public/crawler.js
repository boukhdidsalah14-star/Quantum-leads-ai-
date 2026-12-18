// Spider crawler: an animated spider reads the page while the finder searches,
// then reads the real posts that came back and lights up words that match the search.
(() => {
  const R = (a, b) => a + Math.random() * (b - a), I = n => (Math.random() * n) | 0, pick = a => a[I(a.length)];
  const NEON = ['#ff3fd0', '#3fe8ff', '#3b8cff', '#7a3cff', '#ffbe4a', '#38f5a8', '#ff6a4a', '#ff2f6e'];
  let box, cv, g, W, H, DPR, S, running = false, raf = 0, last = 0;
  let words = [], lines = [], docH = 0, scroll = 0, found = 0, fx = [], pool = [], pi = 0, terms = [], label = '';
  const sp = { x: 0, y: 0, vx: 0, vy: 0, a: -1.2, tx: 0, ty: 0, wait: 0, legs: [] };

  const font = it => `${it ? 'italic ' : ''}${11 * S}px Arial, Helvetica, sans-serif`;
  function addBlock() {
    const text = pool[pi++ % pool.length];
    let x = 12 * S, y = docH + 14 * S;
    lines.push({ y: docH + 4 * S });
    for (const t of text.split(/\s+/).filter(Boolean)) {
      const f = font(Math.random() < 0.08);
      g.font = f;
      const w = g.measureText(t).width;
      if (x + w > W - 12 * S) { x = 24 * S; y += 14 * S; }
      const hit = terms.some(k => t.toLowerCase().includes(k));
      words.push({ t, x, y, w, f, c: hit ? '#3fe8ff' : Math.random() < 0.2 ? '#8c83ff' : '#c9c9d2', hit, hl: null });
      x += w + 3.5 * S;
    }
    docH = y + 12 * S;
  }
  function fill() {
    while (docH < scroll + H * 1.6) addBlock();
    words = words.filter(w => w.y > scroll - H * 0.5);
    lines = lines.filter(l => l.y > scroll - H * 0.5);
  }
  function makeLegs() {
    const ang = [0.35, 0.95, 1.75, 2.55], len = [118, 88, 82, 112];
    sp.legs = [];
    for (const s of [-1, 1])
      ang.forEach((a, i) => sp.legs.push({ s, a: a * s, len: len[i] * S * R(0.9, 1.12) * 0.8, g: (i + (s > 0 ? 1 : 0)) % 2, x: sp.x, y: sp.y, fx: sp.x, fy: sp.y, ox: 0, oy: 0, t: 1, word: null }));
    for (const l of sp.legs) { const h = home(l); l.x = h.x; l.y = h.y; }
  }
  const home = l => { const a = sp.a + l.a, d = l.len * 0.82; return { x: sp.x + Math.cos(a) * d + sp.vx * 0.16, y: sp.y + Math.sin(a) * d + sp.vy * 0.16 }; };
  function grab(p) {
    let best = null, bd = (28 * S) ** 2;
    for (const w of words) { const dx = w.x + w.w / 2 - p.x, dy = w.y - p.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = w; } }
    return best;
  }
  function highlight(w, now) {
    if (!w || !w.w || (w.hl && now < w.hl.end)) return;
    const r = Math.random(), c = w.hit ? '#3fe8ff' : pick(NEON);
    w.hl = { c, type: w.hit ? 'solid' : r < 0.42 ? 'box' : r < 0.82 ? 'solid' : 'big', born: now, end: now + R(900, 3200), k: R(1.4, 2.1) };
    if (Math.random() < 0.07) fx.push({ x: w.x, y: w.y, w: R(70, 190) * S, h: R(7, 17) * S, a: R(-1.5, 1.5), c, born: now, life: R(300, 800) });
    found++;
  }
  const newTarget = () => { sp.tx = R(W * 0.18, W * 0.82); sp.ty = scroll + R(H * 0.2, H * 0.85); sp.wait = R(0, 0.35); };

  function update(dt, now) {
    scroll += (14 * S + Math.max(0, sp.y - scroll - H * 0.6) * 1.4) * dt;
    fill();
    const dx = sp.tx - sp.x, dy = sp.ty - sp.y, d = Math.hypot(dx, dy);
    if (d < 25 * S || sp.ty < scroll + H * 0.12) { sp.wait -= dt; if (sp.wait <= 0) { newTarget(); return; } }
    const speed = Math.min(210 * S, d * 3), k = Math.min(1, dt * 5);
    sp.vx += ((d ? (dx / d) * speed : 0) - sp.vx) * k;
    sp.vy += ((d ? (dy / d) * speed : 0) - sp.vy) * k;
    sp.x += sp.vx * dt; sp.y += sp.vy * dt;
    if (Math.hypot(sp.vx, sp.vy) > 12) { let da = Math.atan2(sp.vy, sp.vx) - sp.a; da = Math.atan2(Math.sin(da), Math.cos(da)); sp.a += da * Math.min(1, dt * 3.5); }
    const busy = [0, 0];
    for (const l of sp.legs) if (l.t < 1) busy[l.g]++;
    for (const l of sp.legs) {
      if (l.t < 1) {
        l.t = Math.min(1, l.t + dt / 0.13);
        const e = l.t * l.t * (3 - 2 * l.t), lift = Math.sin(Math.PI * l.t) * 16 * S;
        l.x = l.ox + (l.fx - l.ox) * e + Math.cos(sp.a + l.a) * lift;
        l.y = l.oy + (l.fy - l.oy) * e + Math.sin(sp.a + l.a) * lift;
        if (l.t === 1) { l.word = grab(l); highlight(l.word, now); }
      } else {
        const h = home(l), off = Math.hypot(h.x - l.x, h.y - l.y), reach = Math.hypot(l.x - sp.x, l.y - sp.y);
        if ((off > 38 * S && !busy[1 - l.g]) || reach > l.len * 1.25) {
          const p = { x: h.x + R(-14, 14) * S, y: h.y + R(-14, 14) * S }, w = grab(p);
          l.ox = l.x; l.oy = l.y; l.fx = w ? w.x + w.w * R(0.2, 0.8) : p.x; l.fy = w ? w.y - 3 * S : p.y; l.t = 0; busy[l.g]++;
        }
      }
    }
  }

  function drawText(now) {
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#26304a';
    for (const l of lines) g.fillRect(12 * S, l.y, W - 24 * S, 1);
    for (const w of words) {
      const y = w.y;
      if (y < scroll - 20 || y > scroll + H + 20) continue;
      let h = w.hl;
      if (h && now > h.end) h = w.hl = null;
      g.font = w.f;
      if (h && h.type === 'solid') { g.fillStyle = h.c; g.globalAlpha = now - h.born < 250 && I(3) === 0 ? 0.3 : 0.92; g.fillRect(w.x - 3 * S, y - 11 * S, w.w + 6 * S, 15 * S); g.globalAlpha = 1; g.fillStyle = '#0a0a12'; }
      else g.fillStyle = h ? h.c : w.c;
      g.fillText(w.t, w.x, y);
      if (h && h.type === 'box') { g.strokeStyle = h.c; g.lineWidth = 1.2 * S; g.strokeRect(w.x - 3 * S, y - 11 * S, w.w + 6 * S, 15 * S); }
    }
    for (const w of words) {
      const h = w.hl;
      if (!h || h.type !== 'big') continue;
      g.font = `${11 * h.k * S}px "Courier New", monospace`;
      const tw = g.measureText(w.t).width, x = Math.min(w.x, W - tw - 6 * S);
      g.fillStyle = '#000'; g.fillRect(x - 4 * S, w.y - 10 * h.k * S, tw + 8 * S, 14 * h.k * S);
      g.strokeStyle = h.c; g.lineWidth = S; g.strokeRect(x - 4 * S, w.y - 10 * h.k * S, tw + 8 * S, 14 * h.k * S);
      g.fillStyle = h.c; g.fillText(w.t, x, w.y);
    }
    fx = fx.filter(f => now - f.born < f.life);
    for (const f of fx) { g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.globalAlpha = 0.9 * (1 - (now - f.born) / f.life) + 0.1; g.fillStyle = f.c; g.fillRect(-f.w / 2, -f.h / 2, f.w, f.h); g.restore(); }
  }
  function seg(a, b, c, w) { g.strokeStyle = c; g.lineWidth = w * S; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
  function dot(p, c, r) { g.fillStyle = c; g.beginPath(); g.arc(p.x, p.y, r * S, 0, 7); g.fill(); }
  function drawSpider(now) {
    const fwd = { x: Math.cos(sp.a), y: Math.sin(sp.a) }, bob = Math.sin(now / 70) * Math.min(2, Math.hypot(sp.vx, sp.vy) / 60) * S;
    const body = { x: sp.x - fwd.y * bob, y: sp.y + fwd.x * bob };
    g.lineCap = 'round';
    for (const l of sp.legs) {
      const hip = { x: body.x + Math.cos(sp.a + l.a) * 7 * S, y: body.y + Math.sin(sp.a + l.a) * 7 * S };
      const dx = l.x - hip.x, dy = l.y - hip.y, d = Math.hypot(dx, dy) || 1;
      const a = l.len * 0.55, b = l.len * 0.62, dd = Math.max(Math.abs(a - b) + 1, Math.min(d, a + b - 1));
      const base = Math.atan2(dy, dx), off = Math.acos((a * a + dd * dd - b * b) / (2 * a * dd)) * l.s * (Math.abs(l.a) < 1.4 ? -1 : 1);
      const knee = { x: hip.x + Math.cos(base + off) * a, y: hip.y + Math.sin(base + off) * a };
      const ankle = { x: knee.x + (l.x - knee.x) * 0.72 + (dy / d) * l.s * 5 * S, y: knee.y + (l.y - knee.y) * 0.72 - (dx / d) * l.s * 5 * S };
      g.globalAlpha = 0.3; seg(hip, knee, '#5a46ff', 4.5); seg(knee, ankle, '#5a46ff', 4); g.globalAlpha = 1;
      seg(hip, knee, '#6f7bff', 1.5); seg(knee, ankle, '#8fa4ff', 1.1); seg(ankle, l, '#ff7aa8', 0.9);
      dot(knee, '#b9c4ff', 2); dot(ankle, '#ff9ac4', 1.6); dot(l, '#ff4f7d', 2.1);
    }
    seg(body, { x: sp.tx, y: sp.ty }, 'rgba(255,205,190,.55)', 0.8);
    g.save(); g.translate(body.x, body.y); g.rotate(sp.a);
    g.fillStyle = '#0b0820'; g.strokeStyle = '#ff4f7d'; g.lineWidth = 1.3 * S; g.shadowColor = '#7a5cff'; g.shadowBlur = 14 * S;
    g.beginPath(); g.roundRect(-20 * S, -6 * S, 32 * S, 12 * S, 3 * S); g.fill(); g.stroke();
    g.strokeStyle = '#8fa4ff'; g.strokeRect(-17 * S, -3.5 * S, 18 * S, 7 * S); g.restore();
    dot({ x: body.x + fwd.x * 7 * S, y: body.y + fwd.y * 7 * S }, '#ffd27a', 3);
  }
  function pill() {
    const t = `${label}  ${found} words scanned`;
    g.font = `bold ${11 * S}px "Courier New", monospace`;
    const w = g.measureText(t).width + 24 * S, x = (W - w) / 2, y = H - 38 * S;
    g.fillStyle = 'rgba(8,10,18,.92)'; g.strokeStyle = '#27405a'; g.lineWidth = 1;
    g.beginPath(); g.roundRect(x, y, w, 26 * S, 13 * S); g.fill(); g.stroke();
    g.fillStyle = '#6ff2ff'; g.textBaseline = 'middle'; g.fillText(t, x + 12 * S, y + 13 * S);
  }
  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.033, (now - last) / 1000 || 0.016);
    last = now;
    update(dt, now);
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.fillStyle = '#05080f'; g.fillRect(0, 0, W, H);
    g.save(); g.translate(0, -scroll); drawText(now); drawSpider(now); g.restore();
    pill();
    raf = requestAnimationFrame(frame);
  }
  function resetDoc() { words = []; lines = []; fx = []; docH = 0; scroll = 0; pi = 0; sp.y = H * 0.45; fill(); newTarget(); }
  function size() {
    DPR = Math.min(2, devicePixelRatio || 1);
    const r = box.getBoundingClientRect();
    W = Math.max(200, r.width); H = Math.max(160, r.height);
    S = Math.max(0.8, Math.min(1.3, W / 400));
    cv.width = W * DPR; cv.height = H * DPR;
  }
  const tidy = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 180);

  window.Crawler = {
    start(el, query, sourceName) {
      box = el;
      if (!cv) { cv = document.createElement('canvas'); cv.style.cssText = 'display:block;width:100%;height:100%'; g = cv.getContext('2d'); }
      box.replaceChildren(cv);
      box.hidden = false;
      size();
      terms = String(query || '').toLowerCase().split(/[^a-z0-9$@#]+/).filter(k => k.length > 2);
      label = sourceName || 'Searching';
      found = 0;
      pool = [
        `Searching ${sourceName || 'public sources'} for ${query}. Reading public posts one by one.`,
        'Looking for people who ask for help, advice or recommendations. Promoters and bots are scored down.',
        'Each post gets an interest score from zero to one hundred. The best matches go to the top of the list.',
      ];
      sp.x = W / 2; sp.y = H * 0.45; sp.vx = sp.vy = 0;
      makeLegs(); resetDoc();
      running = true; last = performance.now();
      cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    },
    // swap in the real posts so the spider reads what was actually found
    feed(items) {
      const t = (items || []).map(x => tidy(`${x.handle || ''}: ${x.text}`)).filter(Boolean);
      if (!t.length) return;
      pool = t; resetDoc();
    },
    stop() { running = false; cancelAnimationFrame(raf); if (box) box.hidden = true; },
  };
  addEventListener('resize', () => { if (running) { size(); resetDoc(); } });
})();
