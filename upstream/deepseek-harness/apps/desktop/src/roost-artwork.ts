/** Local, resolution-independent Roost artwork shared by NSIS and Electron. */
export function roostArtwork(dark = false, sidebar = false): string {
  const ink = dark ? '#eff4e8' : '#193e32'
  const green = dark ? '#d6e452' : '#507840'
  const sky = dark ? '#233731' : '#edf5ed'
  const far = dark ? '#37534a' : '#d2e6d8'
  const near = dark ? '#507362' : '#a4c7ad'
  const trees = dark ? '#779881' : '#5f917e'
  const branch = dark ? '#aac697' : '#275544'
  const base = dark ? '#151517' : '#fff'
  const bird = `<g transform="translate(409 62)">
    <path fill="${branch}" d="M-46 78Q-16 62 30 65Q61 69 99 55Q67 78 31 73Q-8 69-46 78"/>
    <path fill="${trees}" d="M63 66q4-18 20-20-2 13-20 20M80 62q8-19 31-18-7 14-31 18M81 64q17-5 25 10-17 0-25-10M-17 70q-16 0-24-14 17 1 24 14"/>
    <path stroke="#203e35" stroke-width="2.7" stroke-linecap="round" d="M11 56l-2 11m13-10 2 11"/>
    <path fill="#25463c" d="M29 46l47 12-10 5-31-5z"/>
    <path fill="#244c40" d="M-10 19C-9 0 14-8 28 4 39 14 36 31 59 46 46 64 11 71-3 51-11 40-10 29-10 19Z"/>
    <path fill="#f8cd64" d="M-10 23Q-1 23 8 28C12 42 27 52 40 57-2 74-16 45-10 23Z"/>
    <path fill="#fff9da" d="M-6 42Q17 58 37 58C15 68-1 59-6 42Z"/>
    <path fill="#6d9873" d="M15 26C30 18 37 34 64 49Q25 56 15 26Z"/>
    <path fill="#a7c677" d="M19 27Q34 26 51 43 35 43 19 27"/>
    <path fill="#ef9144" d="M-9 16l-13 6 13 3Z"/>
    <circle cx="2" cy="15" r="4" fill="#fff9da"/><circle cx="1" cy="15" r="2.5" fill="#142f29"/>
  </g>`
  const scene = `
    <ellipse cx="414" cy="93" rx="122" ry="83" fill="${sky}"/>
    <circle cx="464" cy="64" r="39" fill="#f6c868" opacity=".24"/>
    <circle cx="464" cy="64" r="30" fill="#ffca6a"/>
    <path d="M258 118 326 69 355 85 387 57 438 91 475 73 511 92 546 84 570 124Z" fill="${far}"/>
    <path d="M241 141 301 97 324 103 364 79 434 117 505 88 539 102 558 94 600 118V192H240Z" fill="${near}"/>
    <path d="M232 125Q293 85 377 140T600 107V200H232Z" fill="${trees}"/>
    <path d="M242 147Q329 112 388 153T600 132V196H242Z" fill="${branch}"/>
    <path fill="${trees}" d="M510 114l16-44 16 44h-7l12 19h-42l12-19zM547 132l13-39 13 39h-5l7 13h-32l10-13zM298 141l14-40 14 40z"/>
    <path d="M330 53q8-2 14 5 3-10 12-11m7-14q6 0 10 4 1-6 8-8m4 20q6-1 9 3 1-5 7-7" stroke="${green}" fill="none" stroke-linecap="round" stroke-width="2.5"/>
    ${bird}`
  const wordmark = `<g font-family="Segoe UI, Arial, sans-serif" font-weight="700">
    <text x="64" y="108" fill="${ink}" font-size="68" letter-spacing="-2">Roost</text>
    <text x="70" y="137" fill="${green}" font-size="15" letter-spacing="7">DESKTOP</text>
  </g>`
  if (sidebar) return `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
    <rect width="164" height="314" fill="${sky}"/><g transform="translate(-334 118)">${scene}</g>
    <g transform="translate(-13 -11) scale(.62)">${wordmark}</g></svg>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="196" viewBox="0 0 600 196">
    <defs><linearGradient id="sides"><stop offset=".39" stop-color="${base}"/><stop offset=".55" stop-color="${base}" stop-opacity="0"/><stop offset=".84" stop-color="${base}" stop-opacity="0"/><stop offset="1" stop-color="${base}"/></linearGradient>
    <linearGradient id="mist" x2="0" y2="1"><stop offset=".68" stop-color="${base}" stop-opacity="0"/><stop offset="1" stop-color="${base}"/></linearGradient></defs>
    <rect width="600" height="196" fill="${base}"/>${scene}
    <rect width="600" height="196" fill="url(#sides)"/><rect width="600" height="196" fill="url(#mist)"/>${wordmark}
  </svg>`
}

/** Startup stays local and works without the Host, any credentials, or a network connection. */
export function roostStartupHtml(dark = false): string {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
    <title>Roost Desktop</title><style>
    body{margin:0;-webkit-app-region:drag;font:14px "Microsoft YaHei UI","Segoe UI",sans-serif;
      color:${dark ? '#b6c5b9' : '#567065'};background:${dark ? '#151517' : '#fff'}}
    svg{display:block;width:100%;height:auto;margin:23px 0 16px}
    footer{margin:0 38px} .label{display:flex;align-items:center;justify-content:space-between;gap:8px}
    span{font:600 11px "Segoe UI",sans-serif;letter-spacing:2px}
    .track{margin-top:14px;height:4px;border-radius:4px;background:${dark ? '#333c37' : '#e4ede6'};overflow:hidden}
    .track:after{content:"";display:block;width:40%;height:100%;border-radius:4px;background:${dark ? '#d6e452' : '#477c51'};
      animation:drift 1.6s ease-in-out infinite alternate}
    @keyframes drift{from{transform:translateX(0)}to{transform:translateX(150%)}}
    @media(prefers-reduced-motion:reduce){.track:after{animation:none;width:100%;opacity:.54}}
    [role=status]:before{content:var(--stage,"正在准备本地环境")}
    </style><body>${roostArtwork(dark)}<footer><div class="label"><div role="status"></div><span>ROOST DESKTOP</span></div>
    <div class="track"></div></footer></body></html>`
}
