// Bobler med ikoner og æslet, der bærer det, man har lagt ind. Samme æsel som på "Take the load".
const $ = id => document.getElementById(id);
export const IKON = {
  hus: ['#ff94a6', 'M4 11l8-7 8 7M6 10v9h12v-9M10 19v-5h4v5'],
  elbil: ['#ffb066', 'M5 17H3v-4l3.5-1.5L9 7.5h6l3.5 4L21 13v4h-2M9 17h6M7 11.5h10M5 17a2 2 0 104 0 2 2 0 10-4 0M15 17a2 2 0 104 0 2 2 0 10-4 0M12.5 .5l-2 2.5h3l-2 2.5'],
  sol: ['#ffd94f', 'M8 12a4 4 0 108 0 4 4 0 10-8 0M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4'],
  batteri: ['#62ddb5', 'M7 6h10v15H7zM10 3h4M13 9l-3 4.5h4L11 18'],
  varme: ['#7fd3ff', 'M4 11l8-7 8 7M6 10v10h12V10M10 17c0-2 2-2 2-4.5M14 17c0-2 2-2 2-4.5'],
  forbrug: ['#b2e268', 'M4 20h16M6 17v-4M10 17V8M14 17v-6M18 17V5'],
  tal: ['#d6a8ff', 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3'],
  regning: ['#c3cdff', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9.5 8h5M9.5 12h5'],
  fejl: ['#ffb3b3', 'M12 5v8M12 17.5v.01'],
  penge: ['#62ddb5', 'M4 12a8 8 0 1016 0 8 8 0 10-16 0M10 8v8M14.5 8L10 12.5l4.5 3.5'],
};
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (navn, attr) => { const x = document.createElementNS(NS, navn); for (const k in attr) x.setAttribute(k, attr[k]); return x; };
export function boble(art) {
  const [farve, sti] = IKON[art] || IKON.tal, s = svgEl('svg', { viewBox: '0 0 40 40', class: 'boble', 'aria-hidden': 'true' });
  s.append(svgEl('circle', { cx: 20, cy: 20, r: 20, fill: farve }), svgEl('path', { d: sti, transform: 'translate(8 8)' })); return s;
}
export const bobleHtml = art => boble(art).outerHTML;
const roligt = matchMedia('(prefers-reduced-motion: reduce)');
let last = '';
const RAEKKER = [4, 4, 3, 1];
// Tegner kurven. Er der kommet noget nyt til, og er der en knap eller linje, det kom fra, flyver boblen derfra.
export function tegnLast(omr, fra) {
  omr = omr.slice(-12); if (omr.join() === last) return; const flere = omr.length > last.split(',').filter(Boolean).length; last = omr.join();
  let i = 0; const ud = [];
  RAEKKER.forEach((n, r) => { const her = omr.slice(i, i + n); her.forEach((o, k) => { const b = boble(o); for (const [a, v] of [['x', 160 + (k - (her.length - 1) / 2) * 21.5 - 13], ['y', 50 - r * 18], ['width', 26], ['height', 26]]) b.setAttribute(a, v); ud.push(b); }); i += n; });
  $('last').replaceChildren(...ud); if (flere && fra) flyv(fra);
}
export const hop = () => { if (!roligt.matches) $('aesel').animate([{ transform: 'none' }, { transform: 'translateY(-9px) rotate(-1.5deg)' }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,1.6,.6,1)' }); };
// Boblen flyver fra knappen og op i kurven.
function flyv(knap) {
  const maal = $('last').lastElementChild, kilde = knap.querySelector('.boble'); if (roligt.matches || !maal) return; if (!kilde) return hop();
  const a = kilde.getBoundingClientRect(), b = maal.getBoundingClientRect(), k = kilde.cloneNode(true); k.classList.add('flyver');
  Object.assign(k.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' }); document.body.append(k); maal.style.opacity = 0;
  const x = b.left - a.left, y = b.top - a.top, s = b.width / a.width;
  k.animate([{ transform: 'none' }, { transform: `translate(${x * .55}px,${Math.min(y, 0) * .9 - 60}px) scale(${(1 + s) / 2})`, easing: 'ease-in' }, { transform: `translate(${x}px,${y}px) scale(${s})` }], { duration: 420, easing: 'ease-out' }).onfinish = () => { k.remove(); maal.style.opacity = 1; hop(); };
}
// Farverne følger døgnet, så siden ikke ser ens ud hver gang.
{ const t = new Date().getHours(); document.documentElement.dataset.tid = t >= 5 && t < 10 ? 'morgen' : t >= 10 && t < 17 ? 'dag' : t >= 17 && t < 22 ? 'aften' : 'nat'; }
