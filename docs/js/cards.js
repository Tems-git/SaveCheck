/*
 * "Моите карти": loyalty-card wallet for Real365 (prototype).
 *
 * Everything stays on the device: cards live in localStorage and are never
 * sent to a server. Sharing puts the card in the URL *fragment* (#card=...),
 * which browsers do not include in the request.
 *
 * Barcode images are generated locally (JsBarcode, qrcode-generator) and
 * scanned locally (BarcodeDetector where present, otherwise ZXing). The three
 * libraries are vendored in js/vendor and loaded only when needed.
 *
 * Uses from index.html: country, escapeHTML, openModal, closeModal, setView,
 * homeChain, homeQuery, homeShowAll, CHAIN_MARK.
 */
(function () {
  'use strict';

  // ── Pure helpers (covered by tests/cards.test.js) ───────────────────────
  const STORE_KEY = 'savecheck_cards_v1';
  // Our format name -> JsBarcode name. QR_CODE is drawn by qrcode-generator.
  const LINEAR = {
    EAN_13: 'EAN13', EAN_8: 'EAN8', UPC_A: 'UPC', CODE_128: 'CODE128',
    CODE_39: 'CODE39', ITF: 'ITF', CODABAR: 'codabar',
  };
  const FORMATS = Object.keys(LINEAR).concat('QR_CODE');
  const LABEL = {
    EAN_13: 'EAN-13', EAN_8: 'EAN-8', UPC_A: 'UPC-A', CODE_128: 'Code 128',
    CODE_39: 'Code 39', ITF: 'ITF', CODABAR: 'Codabar', QR_CODE: 'QR',
  };
  const MAX_NAME = 40, MAX_VALUE = 512, MAX_IMPORT = 50;

  function gtinValid(s) {
    if (!/^\d+$/.test(s)) return false;
    let sum = 0;
    for (let i = s.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += +s[i] * w;
    return (10 - sum % 10) % 10 === +s[s.length - 1];
  }
  // Best guess for a typed number. The symbology is not printed on the card,
  // so the form lets the user override it.
  function guessFormat(v) {
    if (v.length === 13 && gtinValid(v)) return 'EAN_13';
    if (v.length === 8 && gtinValid(v)) return 'EAN_8';
    if (v.length === 12 && gtinValid(v)) return 'UPC_A';
    return /^[\x20-\x7e]+$/.test(v) && v.length <= 48 ? 'CODE_128' : 'QR_CODE';
  }
  function valueFits(v, f) {
    if (!v || v.length > MAX_VALUE) return false;
    switch (f) {
      case 'EAN_13': return v.length === 13 && gtinValid(v);
      case 'EAN_8': return v.length === 8 && gtinValid(v);
      case 'UPC_A': return v.length === 12 && gtinValid(v);
      case 'ITF': return /^(\d\d)+$/.test(v);
      case 'CODE_39': return /^[0-9A-Z\-. $/+%]+$/.test(v);
      case 'CODABAR': return /^([A-D][0-9\-$:/.+]+[A-D]|[0-9\-$:/.+]+)$/.test(v);
      case 'CODE_128': return /^[\x00-\x7f]+$/.test(v);
      case 'QR_CODE': return true;
      default: return false;
    }
  }
  // Anything from storage or a link goes through here before use.
  function cleanCard(c) {
    if (!c || typeof c !== 'object') return null;
    const name = String(c.name == null ? '' : c.name).trim().slice(0, MAX_NAME);
    const value = String(c.value == null ? '' : c.value);
    const format = String(c.format);
    if (!name || !valueFits(value, format)) return null;
    return { name, value, format, chain: typeof c.chain === 'string' ? c.chain.slice(0, MAX_NAME) : '' };
  }
  function encodeCards(cards) {
    const bytes = new TextEncoder().encode(JSON.stringify(
      { v: 1, c: cards.map(c => [c.name, c.chain || '', c.value, c.format]) }));
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // Accepts a full link, a bare "#card=..." or text containing one.
  // null = not a share link; [] = a share link that is damaged.
  function decodeCards(text) {
    const m = /#card=([A-Za-z0-9_-]+)/.exec(String(text || ''));
    if (!m) return null;
    try {
      const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true })
        .decode(Uint8Array.from(bin, ch => ch.charCodeAt(0))));
      if (data.v !== 1 || !Array.isArray(data.c)) return [];
      return data.c.slice(0, MAX_IMPORT)
        .map(r => (Array.isArray(r) ? cleanCard({ name: r[0], chain: r[1], value: r[2], format: r[3] }) : null))
        .filter(Boolean);
    } catch (e) { return []; }
  }
  const sameCard = (a, b) => a.value === b.value && a.format === b.format;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { gtinValid, guessFormat, valueFits, cleanCard, encodeCards, decodeCards };
    return;
  }

  // ── Copy ────────────────────────────────────────────────────────────────
  // Prototype: BG and EN only, the other nine locales fall back to EN.
  const I18N = {
    bg: {
      tab: 'Карти', title: 'Моите карти', add: 'Добави карта', addShort: 'Добави', shareAll: 'Сподели всички',
      emptyTitle: 'Всички карти на едно място', emptyHint: 'Добави картите си за лоялност и ги показвай на касата от телефона. Работи и без интернет.',
      local: 'Картите стоят само на това устройство.',
      install: 'Добави Real365 на началния екран, преди да запазиш карти. Иначе браузърът може да ги изтрие, ако не го отваряш дълго.',
      newCard: 'Нова карта', editCard: 'Промяна на карта', scan: 'Сканирай', photo: 'От снимка', other: 'Друга',
      name: 'Име', number: 'Номер под баркода или линк от Real365', type: 'Вид код', auto: 'Автоматично',
      check: 'Сравни кода с този на картата, преди да запазиш. Ако изглежда различно, смени вида или сканирай.',
      save: 'Запази', badValue: 'Номерът не пасва на избрания вид код.', needName: 'Напиши име на картата.', needNumber: 'Сканирай картата или напиши номера.',
      dup: 'Тази карта вече е добавена.', saveFail: 'Картата не можа да се запази. Провери дали браузърът не е в частен режим.',
      aim: 'Насочи камерата към кода на картата', camFail: 'Камерата не е достъпна. Използвай „От снимка“ или напиши номера.',
      reading: 'Разчитам снимката…', notFound: 'Не открих код в снимката. Пробвай по-отблизо и на светло.', unsupported: 'Този вид код още не се поддържа: ',
      libFail: 'Нужен е интернет за първото зареждане. Пробвай пак.', drawFail: 'Кодът не може да се покаже.',
      bright: 'Ако касата не го чете, увеличи яркостта на екрана.', promos: 'Реални промоции в ', share: 'Сподели', edit: 'Промени', del: 'Изтрий',
      delAsk: 'Да изтрия ли картата „{n}“ от това устройство?', shareTitle: 'Сподели карта', shareAllTitle: 'Сподели всички карти',
      shareWarn: 'Който има линка, може да ползва картата и да го препрати. Споделянето не може да се отмени. Провери дали правилата на магазина го позволяват.',
      shareQr: 'Другият може и да сканира този код от Карти → Добави → Сканирай.', send: 'Изпрати линк', copy: 'Копирай линк', copied: 'Копирано', copyFail: 'Копирай линка ръчно:',
      shareText: 'Карта за лоялност в Real365', importTitle: 'Получи карти', importAsk: 'Добави на това устройство:', importBtn: 'Добави', have: 'вече я имаш',
      importBad: 'Линкът е повреден или непълен. Помоли да ти го изпратят пак.',
      importIos: 'Ако ползваш Real365 от началния екран, отвори го оттам и постави линка в „Нова карта“. На iPhone картите в Safari и в приложението са отделни.',
    },
    en: {
      tab: 'Cards', title: 'My cards', add: 'Add card', addShort: 'Add', shareAll: 'Share all',
      emptyTitle: 'All your cards in one place', emptyHint: 'Add your loyalty cards and show them at the till from your phone. Works offline too.',
      local: 'Cards are kept on this device only.',
      install: 'Add Real365 to your home screen before saving cards. Otherwise the browser may delete them if you do not open it for a while.',
      newCard: 'New card', editCard: 'Edit card', scan: 'Scan', photo: 'From photo', other: 'Other',
      name: 'Name', number: 'Number under the barcode, or a Real365 link', type: 'Code type', auto: 'Automatic',
      check: 'Compare this code with the one on your card before saving. If it looks different, change the type or scan the card.',
      save: 'Save', badValue: 'The number does not fit the selected code type.', needName: 'Enter a name for the card.', needNumber: 'Scan the card or enter its number.',
      dup: 'This card is already added.', saveFail: 'The card could not be saved. Check that the browser is not in private mode.',
      aim: 'Point the camera at the code on the card', camFail: 'The camera is not available. Use "From photo" or type the number.',
      reading: 'Reading the photo…', notFound: 'No code found in the photo. Try closer and in good light.', unsupported: 'This code type is not supported yet: ',
      libFail: 'The first load needs internet. Try again.', drawFail: 'The code cannot be shown.',
      bright: 'If the till cannot read it, turn up the screen brightness.', promos: 'Real promos at ', share: 'Share', edit: 'Edit', del: 'Delete',
      delAsk: 'Delete the card "{n}" from this device?', shareTitle: 'Share card', shareAllTitle: 'Share all cards',
      shareWarn: 'Anyone with the link can use the card and forward it. Sharing cannot be undone. Check that the store rules allow it.',
      shareQr: 'They can also scan this code from Cards → Add → Scan.', send: 'Send link', copy: 'Copy link', copied: 'Copied', copyFail: 'Copy the link by hand:',
      shareText: 'Loyalty card in Real365', importTitle: 'You received cards', importAsk: 'Add to this device:', importBtn: 'Add', have: 'already added',
      importBad: 'The link is damaged or incomplete. Ask for it to be sent again.',
      importIos: 'If you use Real365 from the home screen, open it there and paste the link under "New card". On iPhone, Safari and the app keep separate cards.',
    },
  };
  const T = () => I18N[country.lang] || I18N.en;
  const esc = s => escapeHTML(s);
  const $ = id => document.getElementById(id);

  // ── Storage ─────────────────────────────────────────────────────────────
  function load() {
    try {
      const list = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return (Array.isArray(list) ? list : []).map(c => {
        const ok = cleanCard(c);
        return ok && Object.assign(ok, { id: String(c.id) });
      }).filter(Boolean);
    } catch (e) { return []; }
  }
  function store(list) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); }
    catch (e) { return false; }
    // Ask the browser not to evict the cards. Best effort.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return true;
  }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // ── Lazy libraries ──────────────────────────────────────────────────────
  const libs = {};
  function lib(file) {
    return libs[file] || (libs[file] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './js/vendor/' + file;
      s.onload = resolve;
      s.onerror = () => { delete libs[file]; s.remove(); reject(new Error('failed to load ' + file)); };
      document.head.appendChild(s);
    }));
  }

  // ── Drawing codes ───────────────────────────────────────────────────────
  async function draw(el, value, format) {
    const want = value + '|' + format;
    el.dataset.want = want;
    try {
      if (format === 'QR_CODE') {
        await lib('qrcode-generator-2.0.4.js');
        if (el.dataset.want !== want) return;
        const bytes = new TextEncoder().encode(value);
        let bin = '';
        bytes.forEach(b => { bin += String.fromCharCode(b); });
        const qr = qrcode(0, 'M');
        qr.addData(bin, 'Byte');   // library maps each char to one byte
        qr.make();
        el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
      } else {
        await lib('jsbarcode-3.12.3.min.js');
        if (el.dataset.want !== want) return;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        JsBarcode(svg, value, {
          format: LINEAR[format], width: 2, height: 110, margin: 0,
          marginLeft: 20, marginRight: 20, displayValue: false, flat: true,
          background: '#ffffff', lineColor: '#000000',
        });
        const w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height'));
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.removeAttribute('width'); svg.removeAttribute('height'); svg.removeAttribute('style');
        el.replaceChildren(svg);
      }
      el.classList.toggle('qr', format === 'QR_CODE');
    } catch (e) {
      if (el.dataset.want === want) el.textContent = /failed to load/.test(e.message) ? T().libFail : T().drawFail;
    }
  }

  // ── Reading codes ───────────────────────────────────────────────────────
  let native = null;   // BarcodeDetector instance, or false when unusable
  async function prepareReader() {
    if (native === null) {
      native = false;
      if ('BarcodeDetector' in window) {
        try {
          const have = await BarcodeDetector.getSupportedFormats();
          // Partial support would silently miss some cards, so use ZXing then.
          if (FORMATS.every(f => have.includes(f.toLowerCase()))) native = new BarcodeDetector({ formats: have.filter(f => f !== 'unknown') });
        } catch (e) { /* ZXing below */ }
      }
    }
    if (!native) await lib('zxing-0.23.0.min.js');
  }
  async function readCanvas(canvas) {
    if (native) {
      const codes = await native.detect(canvas);
      return codes.length ? { value: codes[0].rawValue, format: codes[0].format.toUpperCase() } : null;
    }
    const hints = new Map([[ZXing.DecodeHintType.TRY_HARDER, true]]);
    try {
      const src = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
      const r = new ZXing.MultiFormatReader().decode(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(src)), hints);
      return { value: r.getText(), format: ZXing.BarcodeFormat[r.getBarcodeFormat()] };
    } catch (e) { return null; }   // ZXing throws when there is nothing to read
  }
  function toCanvas(source, w, h, max) {
    const k = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c;
  }

  let stream = null, scanRun = 0;
  function stopCamera() {
    scanRun++;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  async function scanLive() {
    stopCamera();
    const run = scanRun;
    note('');
    $('lc-scan').innerHTML = `<div class="scan-wrap"><video id="lc-video" autoplay playsinline muted></video>
      <div class="scan-frame"></div><div class="scan-hint">${T().aim}</div></div>`;
    try {
      await prepareReader();
    } catch (e) { $('lc-scan').innerHTML = ''; note(T().libFail); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (run !== scanRun) { s.getTracks().forEach(t => t.stop()); return; }
      stream = s;
      const video = $('lc-video');
      video.srcObject = s;
      await video.play();
      while (run === scanRun) {
        if (video.videoWidth) {
          const hit = await readCanvas(toCanvas(video, video.videoWidth, video.videoHeight, 1280));
          if (run !== scanRun) return;
          if (hit) { stopCamera(); $('lc-scan').innerHTML = ''; accept(hit); return; }
        }
        await new Promise(r => setTimeout(r, 150));
      }
    } catch (e) {
      if (run !== scanRun) return;
      stopCamera();
      $('lc-scan').innerHTML = '';
      note(T().camFail);
    }
  }
  async function scanPhoto(file) {
    stopCamera();
    $('lc-scan').innerHTML = '';
    const run = scanRun;
    note(T().reading, true);
    let hit = null;
    try { await prepareReader(); } catch (e) { if (run === scanRun) note(T().libFail); return; }
    try {
      const img = await createImageBitmap(file);
      // Different sizes help: big photos are noisy, small ones lose thin bars.
      for (const max of [1600, 1000, 2400, 640]) {
        hit = await readCanvas(toCanvas(img, img.width, img.height, max));
        if (hit || run !== scanRun) break;
      }
      img.close();
    } catch (e) { /* unreadable file: reported as not found */ }
    if (run !== scanRun) return;
    if (hit) accept(hit); else note(T().notFound);
  }
  function accept(hit) {
    const shared = decodeCards(hit.value);
    if (shared) { showImport(shared); return; }
    if (!FORMATS.includes(hit.format)) { note(T().unsupported + hit.format.replace(/_/g, ' ')); return; }
    form.value = hit.value;
    form.format = hit.format;
    $('lc-number').value = hit.value;
    $('lc-format').value = hit.format;
    note('');
    preview();
  }

  // ── Modal ───────────────────────────────────────────────────────────────
  let form = null, wake = null, wantWake = false;
  const modal = () => $('card-modal');
  const isOpen = () => modal().style.display !== 'none';
  function show(title, html) {
    stopCamera();
    sleepOk();
    modal().setAttribute('aria-label', title);
    $('card-modal-content').innerHTML = `<div class="lc-body"><h2>${esc(title)}</h2>${html}</div>`;
    modal().firstElementChild.scrollTop = 0;
    if (!isOpen()) openModal(modal());
  }
  function close() {
    if (!isOpen()) return;
    stopCamera();
    sleepOk();
    form = null;
    closeModal(modal());
    $('card-modal-content').innerHTML = '';
  }
  function note(text, neutral) {
    const el = $('lc-note');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('neutral', !!neutral);
  }
  // Keep the screen on while a card is shown at the till.
  async function stayAwake() {
    wantWake = true;
    try {
      const w = await navigator.wakeLock.request('screen');
      if (wantWake) wake = w; else w.release();
    } catch (e) { /* unsupported or battery saver */ }
  }
  function sleepOk() {
    wantWake = false;
    if (wake) wake.release().catch(() => {});
    wake = null;
  }

  function showForm(card) {
    form = card ? Object.assign({}, card) : { id: null, name: '', chain: '', value: '', format: '' };
    const X = T();
    const chips = Object.keys(CHAIN_MARK).concat('').map(c =>
      `<button type="button" class="lc-chip" data-lc="chain" data-chain="${esc(c)}">${c ? esc(c) : X.other}</button>`).join('');
    show(card ? X.editCard : X.newCard, `
      <div class="lc-chips">${chips}</div>
      <div class="lc-row">
        <button type="button" class="lc-btn primary" data-lc="scan">${X.scan}</button>
        <label class="lc-btn" tabindex="0">${X.photo}<input type="file" accept="image/*" id="lc-file" tabindex="-1"></label>
      </div>
      <div id="lc-scan"></div>
      <div id="lc-note" role="status"></div>
      <label class="lc-field">${X.name}<input id="lc-name" maxlength="${MAX_NAME}" autocomplete="off" value="${esc(form.name)}"></label>
      <label class="lc-field">${X.number}<input id="lc-number" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(form.value)}"></label>
      <label class="lc-field">${X.type}<select id="lc-format"><option value="">${X.auto}</option>${
        FORMATS.map(f => `<option value="${f}">${LABEL[f]}</option>`).join('')}</select></label>
      <div id="lc-preview" hidden><div class="lc-code" id="lc-preview-code"></div><p class="lc-small">${X.check}</p></div>
      <button type="button" class="lc-btn primary wide" data-lc="save">${X.save}</button>`);
    $('lc-format').value = form.format;
    markChain();
    preview();
  }
  function markChain() {
    document.querySelectorAll('.lc-chip').forEach(b => {
      const on = b.dataset.chain === form.chain;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
  }
  function pickChain(chain) {
    const el = $('lc-name');
    // Replace the name only if the user has not typed their own.
    if (!el.value.trim() || el.value === form.chain) el.value = chain;
    form.chain = chain;
    markChain();
  }
  const formFormat = () => $('lc-format').value || guessFormat(form.value);
  function preview() {
    const ok = valueFits(form.value, formFormat());
    $('lc-preview').hidden = !ok;
    if (ok) draw($('lc-preview-code'), form.value, formFormat());
  }
  function onNumber(raw) {
    const shared = decodeCards(raw);
    if (shared) { showImport(shared); return; }
    // Cards often print the number in groups; the code itself has no spaces.
    const compact = raw.trim();
    form.value = /^[\d ]+$/.test(compact) ? compact.replace(/ /g, '') : compact;
    note('');
    preview();
  }
  function saveForm() {
    const X = T();
    const name = $('lc-name').value.trim();
    if (!form.value) { note(X.needNumber); return; }
    if (!name) { note(X.needName); $('lc-name').focus(); return; }
    const card = cleanCard({ name, chain: form.chain, value: form.value, format: formFormat() });
    if (!card) { note(X.badValue); return; }
    const list = load();
    if (list.some(c => c.id !== form.id && sameCard(c, card))) { note(X.dup); return; }
    const at = list.findIndex(c => c.id === form.id);
    card.id = form.id || newId();
    if (at >= 0) list[at] = card; else list.push(card);
    if (!store(list)) { note(X.saveFail); return; }
    refresh();
    showCard(card.id);
  }

  function showCard(id) {
    const card = load().find(c => c.id === id);
    if (!card) { close(); refresh(); return; }
    const X = T();
    const promos = Object.prototype.hasOwnProperty.call(CHAIN_MARK, card.chain)
      ? `<button type="button" class="lc-btn wide" data-lc="promos" data-chain="${esc(card.chain)}">${X.promos}${esc(card.chain)}</button>` : '';
    show(card.name, `
      <div class="lc-code big" id="lc-code"></div>
      <div class="lc-num">${esc(card.value)}</div>
      <p class="lc-small">${X.bright}</p>
      ${promos}
      <div class="lc-row">
        <button type="button" class="lc-btn" data-lc="share" data-id="${esc(id)}">${X.share}</button>
        <button type="button" class="lc-btn" data-lc="edit" data-id="${esc(id)}">${X.edit}</button>
        <button type="button" class="lc-btn danger" data-lc="delete" data-id="${esc(id)}">${X.del}</button>
      </div>`);
    draw($('lc-code'), card.value, card.format);
    stayAwake();
  }

  let shareUrl = '';
  function showShare(cards, title) {
    const X = T();
    shareUrl = location.origin + location.pathname + '#card=' + encodeCards(cards);
    const qr = shareUrl.length <= 700;   // denser codes are hard to scan off a screen
    show(title, `
      <p>${cards.map(c => `<b>${esc(c.name)}</b>`).join(', ')}</p>
      <p class="lc-warn">${X.shareWarn}</p>
      <div class="lc-row">
        ${navigator.share ? `<button type="button" class="lc-btn primary" data-lc="send">${X.send}</button>` : ''}
        <button type="button" class="lc-btn" data-lc="copy">${X.copy}</button>
      </div>
      <div id="lc-note" role="status"></div>
      ${qr ? `<div class="lc-code qr" id="lc-code"></div><p class="lc-small">${X.shareQr}</p>` : ''}`);
    if (qr) draw($('lc-code'), shareUrl, 'QR_CODE');
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(shareUrl); note(T().copied, true); }
    catch (e) { note(T().copyFail + ' ' + shareUrl, true); }
  }

  let incoming = [];
  function showImport(cards) {
    const X = T();
    if (!cards.length) { show(X.importTitle, `<p class="lc-warn">${X.importBad}</p>`); return; }
    const mine = load();
    incoming = cards.filter((c, i) => !mine.some(m => sameCard(m, c)) && cards.findIndex(o => sameCard(o, c)) === i);
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone();
    shareUrl = location.origin + location.pathname + '#card=' + encodeCards(cards);
    show(X.importTitle, `
      <p>${X.importAsk}</p>
      <ul class="lc-list">${cards.map(c => `<li><b>${esc(c.name)}</b> <span>${esc(c.value.length > 24 ? c.value.slice(0, 24) + '…' : c.value)}${
        mine.some(m => sameCard(m, c)) ? ' · ' + X.have : ''}</span></li>`).join('')}</ul>
      <div id="lc-note" role="status"></div>
      ${incoming.length ? `<button type="button" class="lc-btn primary wide" data-lc="import">${X.importBtn}</button>` : ''}
      ${ios ? `<p class="lc-small">${X.importIos}</p><button type="button" class="lc-btn wide" data-lc="copy">${X.copy}</button>` : ''}`);
  }
  function doImport() {
    const list = load();
    const add = incoming.filter(c => !list.some(m => sameCard(m, c))).map(c => Object.assign({}, c, { id: newId() }));
    if (!store(list.concat(add))) { note(T().saveFail); return; }
    close();
    setView('cards');
  }

  // ── List view ───────────────────────────────────────────────────────────
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const PALETTE = ['#0F766E', '#6D28D9', '#9D174D', '#1D4ED8', '#7C2D12', '#374151'];
  function tint(card) {
    if (Object.prototype.hasOwnProperty.call(CHAIN_MARK, card.chain)) return CHAIN_MARK[card.chain];
    let h = 0;
    for (const ch of card.name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  function render() {
    const X = T(), list = load();
    const addBtn = `<button type="button" class="lc-btn primary" data-lc="add">+ ${list.length ? X.addShort : X.add}</button>`;
    const foot = `<p class="lc-small">${X.local}${standalone() ? '' : ' ' + X.install}</p>`;
    $('basket').innerHTML = list.length ? `
      <div class="lc-head"><h2>${X.title}</h2>${addBtn}</div>
      <div class="lc-grid">${list.map(c => {
        const bg = tint(c);
        return `<button type="button" class="lc-tile" data-lc="open" data-id="${esc(c.id)}" style="background:${bg};color:${bg === '#E8A400' ? '#0F1A14' : '#fff'}">
          <b>${esc(c.name)}</b><span>•••• ${esc(c.value.slice(-4))}</span></button>`; }).join('')}</div>
      ${list.length > 1 ? `<button type="button" class="lc-btn wide" data-lc="share-all">${X.shareAll}</button>` : ''}${foot}`
      : `<div class="lc-empty"><h2>${X.emptyTitle}</h2><p>${X.emptyHint}</p>${addBtn}${foot}</div>`;
  }
  function refresh() { if (view === 'cards') render(); }

  // ── Events ──────────────────────────────────────────────────────────────
  const ACTIONS = {
    add: () => showForm(null),
    open: b => showCard(b.dataset.id),
    edit: b => showForm(load().find(c => c.id === b.dataset.id)),
    chain: b => pickChain(b.dataset.chain),
    scan: scanLive,
    save: saveForm,
    share: b => showShare(load().filter(c => c.id === b.dataset.id), T().shareTitle),
    'share-all': () => showShare(load(), T().shareAllTitle),
    send: () => navigator.share({ title: 'Real365', text: T().shareText, url: shareUrl }).catch(() => {}),
    copy: copyLink,
    import: doImport,
    promos: b => { close(); homeQuery = ''; homeShowAll = false; homeChain = b.dataset.chain; setView('home'); },
    delete: b => {
      const list = load(), card = list.find(c => c.id === b.dataset.id);
      if (!card || !confirm(T().delAsk.replace('{n}', () => card.name))) return;
      store(list.filter(c => c.id !== card.id));
      close();
      refresh();
    },
  };
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-lc]');
    if (b) ACTIONS[b.dataset.lc](b);
  });
  document.addEventListener('input', e => {
    if (!form) return;
    if (e.target.id === 'lc-number') onNumber(e.target.value);
    if (e.target.id === 'lc-format') { note(''); preview(); }
  });
  document.addEventListener('change', e => {
    if (e.target.id !== 'lc-file') return;
    const f = e.target.files[0];
    e.target.value = '';
    if (f) scanPhoto(f);
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('label.lc-btn')) {
      e.preventDefault(); $('lc-file').click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (stream) { stopCamera(); $('lc-scan').innerHTML = ''; }
    } else if (wantWake) stayAwake();   // the lock is dropped in the background
  });
  window.addEventListener('storage', e => { if (e.key === STORE_KEY) refresh(); });

  // A share link opens the import screen; nothing is saved without a tap.
  function fromHash() {
    const cards = decodeCards(location.hash);
    if (!cards) return;
    history.replaceState(null, '', location.pathname + location.search);
    setView('cards');
    showImport(cards);
  }
  window.addEventListener('hashchange', fromHash);
  document.addEventListener('DOMContentLoaded', fromHash);

  window.Cards = { render, close, label: () => T().tab };
})();
