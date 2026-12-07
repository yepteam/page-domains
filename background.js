// Собирает домены всех запросов (документ, скрипты, XHR/fetch, WebSocket, iframe и т.д.)
// отдельно для каждой вкладки. Список сбрасывается при новой загрузке страницы.

/** @type {Map<number, {url: string, requestId: string|null, partial: boolean, domains: Set<string>}>} */
const tabs = new Map();

// Service worker может быть выгружен Chrome — состояние храним в storage.session.
const ready = chrome.storage.session.get('tabs').then(({ tabs: saved }) => {
  for (const [tabId, rec] of Object.entries(saved || {})) {
    tabs.set(Number(tabId), { ...rec, domains: new Set(rec.domains) });
  }
});

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = {};
    for (const [tabId, rec] of tabs) data[tabId] = { ...rec, domains: [...rec.domains] };
    chrome.storage.session.set({ tabs: data });
  }, 300);
}

const badgeTimers = new Map();
function scheduleBadge(tabId) {
  if (badgeTimers.has(tabId)) return;
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId);
    const rec = tabs.get(tabId);
    const text = rec && rec.domains.size ? String(rec.domains.size) : '';
    chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  }, 250));
}

function hostOf(url) {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

const stripHash = (url) => (url || '').split('#')[0];

chrome.action.setBadgeBackgroundColor({ color: '#3b5bdb' });

chrome.webRequest.onBeforeRequest.addListener(
  (details) => { onRequest(details); },
  { urls: ['<all_urls>'] }
);

async function onRequest(d) {
  if (d.tabId < 0) return; // запросы вне вкладок (расширения, service worker'ы)
  if (d.documentLifecycle === 'prerender') return;
  if (d.type === 'main_frame' && d.frameId !== 0) return; // пререндер в фоне

  await ready;
  const host = hostOf(d.url);
  if (!host) return;

  let rec = tabs.get(d.tabId);
  if (d.type === 'main_frame') {
    // Редирект — тот же requestId: продолжаем ту же загрузку, иначе начинаем новую.
    if (!rec || rec.requestId !== d.requestId) {
      rec = { url: d.url, requestId: d.requestId, partial: false, domains: new Set() };
      tabs.set(d.tabId, rec);
    }
    rec.url = d.url;
  } else if (!rec) {
    // Страница была загружена до запуска расширения — данные неполные.
    rec = { url: '', requestId: null, partial: true, domains: new Set() };
    tabs.set(d.tabId, rec);
  }

  if (!rec.domains.has(host)) {
    rec.domains.add(host);
    scheduleSave();
    scheduleBadge(d.tabId);
  }
}

// Страница показана без сетевого запроса документа (back/forward cache, about:blank и т.п.):
// собранный ранее список относится к другой странице — начинаем заново.
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  await ready;
  const rec = tabs.get(d.tabId);
  if (!rec || stripHash(rec.url) !== stripHash(d.url)) {
    tabs.set(d.tabId, { url: d.url, requestId: null, partial: true, domains: new Set() });
    scheduleSave();
  }
  scheduleBadge(d.tabId);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ready;
  if (tabs.delete(tabId)) scheduleSave();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'getDomains') return;
  ready.then(() => {
    const rec = tabs.get(msg.tabId);
    sendResponse({
      domains: rec ? [...rec.domains] : [],
      partial: !rec || rec.partial,
    });
  });
  return true;
});
