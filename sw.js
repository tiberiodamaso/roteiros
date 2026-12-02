// Service worker: deixa o roteiro abrir sem internet no celular.
//
// Estratégia, por tipo de arquivo:
// - Páginas, JS e CSS do próprio site: rede primeiro (com limite de tempo),
//   cópia guardada como reserva. Com sinal, o celular sempre recebe a versão
//   mais nova do roteiro; sem sinal, ou com roaming lento, abre a última que viu.
// - Fotos e fontes: cache primeiro. Não mudam, e são o que pesa no 4G.
//
// Tudo o que a página precisa é baixado na instalação, então basta abrir o
// site uma vez com internet. Caminhos relativos ao sw.js, por causa do
// subdiretório do GitHub Pages.

const VERSAO = 'natal-europa-v1';
const ESPERA_REDE_MS = 4000;

const ESSENCIAIS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'roteiro-data.js',
];

// Se uma foto entrar ou sair de PHOTOS em app.js, atualize esta lista.
// Uma foto que falte aqui ainda é guardada na primeira vez que aparecer na tela.
const FOTOS = [
  'fotos/lisboa.png',
  'fotos/paris1.jpg',
  'fotos/paris2.jpg',
  'fotos/interlaken.jpg',
  'fotos/zurique.webp',
  'fotos/viena.jpg',
  'fotos/zagreb.jpg',
  'fotos/salzburg.jpg',
  'fotos/plitvice.jpg',
];

const FONTES_CSS = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,700&family=Figtree:wght@400;500;600;700&family=Space+Mono:wght@400;700&display=swap';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSAO);
    // `reload` passa por cima do cache HTTP do navegador: a cópia guardada é a
    // que está publicada agora, não uma de dez minutos atrás.
    await cache.addAll(ESSENCIAIS.map((u) => new Request(u, { cache: 'reload' })));
    // Fotos e fontes não bloqueiam a instalação: se uma falhar, o site ainda
    // abre offline, só que com o espaço reservado no lugar dela.
    await Promise.allSettled(FOTOS.map((u) => cache.add(new Request(u, { cache: 'reload' }))));
    await guardarFontes(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter((n) => n !== VERSAO).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (req.destination === 'image') {
      e.respondWith(cacheDepoisRede(req));
    } else {
      e.respondWith(redeDepoisCache(req));
    }
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(cacheDepoisRede(req));
  }
  // Qualquer outra origem (Google Maps, WhatsApp, sites de restaurante) é link
  // que sai do roteiro, e passa direto.
});

// Rede primeiro, cópia guardada se a rede falhar ou demorar.
async function redeDepoisCache(req) {
  const cache = await caches.open(VERSAO);
  // A rota fica no hash (#/dia/…), que nunca chega aqui; ainda assim qualquer
  // navegação cai no index.html quando está sem rede.
  const reserva = async () => {
    const r = await cache.match(req, { ignoreSearch: true });
    if (r || req.mode !== 'navigate') return r;
    return (await cache.match('index.html')) || cache.match('./');
  };

  const daRede = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  // Quando o prazo vence e a reserva atende, ninguém mais espera por `daRede`;
  // sem este catch, uma falha dela viraria erro solto no console.
  daRede.catch(() => {});

  let timer;
  const prazo = new Promise((resolve) => { timer = setTimeout(resolve, ESPERA_REDE_MS); });

  try {
    // Se a rede responder dentro do prazo, é ela. Se o prazo vencer, usa a
    // cópia guardada; a resposta da rede, quando chegar, atualiza o cache para
    // a próxima vez.
    const res = await Promise.race([daRede, prazo.then(async () => (await reserva()) || daRede)]);
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    const r = await reserva();
    if (r) return r;
    throw err;
  }
}

// Cache primeiro; só vai à rede para o que ainda não foi guardado.
async function cacheDepoisRede(req) {
  const cache = await caches.open(VERSAO);
  const guardado = await cache.match(req);
  if (guardado) return guardado;
  const res = await fetch(req);
  // Fontes do Google vêm de outra origem; `opaque` é o que chega sem CORS.
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

// O CSS do Google Fonts aponta para os arquivos .woff2 em fonts.gstatic.com.
// Baixar os dois na instalação garante as três famílias mesmo numa tela que
// ainda não foi aberta com internet.
async function guardarFontes(cache) {
  try {
    const res = await fetch(FONTES_CSS);
    if (!res.ok) return;
    await cache.put(FONTES_CSS, res.clone());
    const css = await res.text();
    const arquivos = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
    await Promise.allSettled(arquivos.map((u) => cache.add(new Request(u, { mode: 'cors' }))));
  } catch (_) {
    // Sem fontes guardadas, o celular usa as fontes do sistema. O site abre igual.
  }
}
