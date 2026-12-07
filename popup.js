const $ = (id) => document.getElementById(id);
const listEl = $('list');
const countEl = $('count');
const hostEl = $('host');
const noteEl = $('note');
const copyBtn = $('copy');
const statusEl = $('status');
const sortEl = $('sort');

const WEB_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);
let tab = null;
let currentText = null;

function hostOf(url) {
  try {
    const u = new URL(url);
    return WEB_PROTOCOLS.has(u.protocol) ? u.hostname : null;
  } catch {
    return null;
  }
}

// Выполняется внутри страницы (во всех фреймах): URL документа и всех ресурсов
// по Resource Timing API. Нужен, если страница загрузилась до запуска расширения
// или была восстановлена из back/forward cache.
function collectPageUrls() {
  return [
    location.href,
    ...performance.getEntriesByType('navigation').map((e) => e.name),
    ...performance.getEntriesByType('resource').map((e) => e.name),
  ];
}

async function getPageDomains(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: collectPageUrls,
    });
    return results.flatMap((r) => r.result || []).map(hostOf).filter(Boolean);
  } catch {
    return []; // chrome://, Chrome Web Store и другие страницы, куда нельзя внедрить скрипт
  }
}

async function refresh() {
  const [bg, fromPage] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'getDomains', tabId: tab.id }),
    getPageDomains(tab.id),
  ]);

  const pageHost = hostOf(tab.url);
  const ordered = [...(pageHost ? [pageHost] : []), ...bg.domains, ...fromPage];
  let domains = [...new Set(ordered)];
  if (sortEl.checked) domains.sort((a, b) => a.localeCompare(b));

  noteEl.hidden = !bg.partial || !pageHost;
  render(domains);
}

function render(domains) {
  const text = domains.join('\n');
  countEl.textContent = domains.length;
  copyBtn.disabled = domains.length === 0;
  if (text === currentText) return; // не сбрасываем выделение и прокрутку без изменений
  currentText = text;
  const { scrollTop } = listEl;
  listEl.value = text;
  listEl.scrollTop = scrollTop;
  listEl.placeholder = 'Запросов к доменам не найдено';
}

copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(currentText || '');
    statusEl.textContent = 'Скопировано';
  } catch (e) {
    listEl.select();
    statusEl.textContent = document.execCommand('copy') ? 'Скопировано' : 'Не удалось скопировать';
  }
  clearTimeout(copyBtn._t);
  copyBtn._t = setTimeout(() => (statusEl.textContent = ''), 1500);
});

sortEl.addEventListener('change', () => {
  chrome.storage.local.set({ sort: sortEl.checked });
  refresh();
});

$('reload').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.reload(tab.id);
});

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { sort = false } = await chrome.storage.local.get('sort');
  sortEl.checked = sort;
  hostEl.textContent = tab.url || '';
  hostEl.title = tab.url || '';

  await refresh();
  // Асинхронные запросы продолжаются и после загрузки — обновляем список, пока окно открыто.
  setInterval(async () => {
    tab = await chrome.tabs.get(tab.id).catch(() => tab);
    hostEl.textContent = hostEl.title = tab.url || '';
    refresh();
  }, 1500);
})();
