// One low-poly robot at its desk, drawn from flat facets. `c` holds light, base and dark of its colour.
const face = {
  working: '<g class="eyes"><path d="M80 63h11v7H80zM109 63h11v7h-11z"/></g>',
  needs: '<g class="eyes"><path d="M79 58h13v13H79zM108 58h13v13h-13z"/></g>',
  done: '<g class="line"><path d="M79 68l6-7 6 7M109 68l6-7 6 7"/></g>',
  failed: '<g class="line"><path d="M80 59l10 10M90 59l-10 10M110 59l10 10M120 59l-10 10"/></g>',
  resting: '<g class="line"><path d="M79 66h12M109 66h12"/></g>',
};
const screen = {
  working: '<g class="code"><path d="M83 128h20M83 134h31M83 140h14"/></g>',
  needs: '<path class="sign" d="M100 124v11M100 140v1"/>',
  done: '<path class="sign" d="M91 133l6 6 12-12"/>',
  failed: '<path class="sign" d="M93 126l14 14M107 126l-14 14"/>',
  resting: '',
};
const arm = (c, side) => {
  const x = (v) => (side === 'l' ? v : 200 - v);
  return `<g class="arm ${side}"><path fill="${side === 'l' ? c[1] : c[2]}" d="M${x(66)} 98L${x(54)} 104L${x(56)} 128L${x(68)} 124z"/><path fill="#e9e4da" d="M${x(56)} 128L${x(68)} 124L${x(74)} 134L${x(62)} 139z"/></g>`;
};

export function robot(state, c) {
  return `<svg class="robot ${state}" viewBox="0 0 200 180" aria-hidden="true">
<ellipse cx="100" cy="171" rx="84" ry="7" class="shade"/>
<g class="body">
  <path fill="${c[1]}" d="M70 92h60l8 14-6 44H68l-6-44z"/><path fill="${c[2]}" d="M130 92l8 14-6 44h-22z"/><path fill="${c[0]}" d="M70 92h60l-8 9H76z"/>
  <g class="head">
    <path class="stalk" d="M100 40V25"/><path class="lamp" d="M100 13l7 5v7l-7 5-7-5v-7z"/>
    <path fill="${c[2]}" d="M92 82h16v11H92z"/>
    <path fill="${c[1]}" d="M68 40h64l8 9v30l-8 7H68l-8-7V49z"/><path fill="${c[0]}" d="M68 40h64l8 9H60z"/><path fill="${c[2]}" d="M140 49v30l-8 7-6-7V54z"/>
    <path fill="${c[2]}" d="M60 56l-7 4v11l7 4zM140 56l7 4v11l-7 4z"/>
    <path fill="#20242c" d="M72 53h56l4 4v16l-4 5H72l-4-5V57z"/>
    ${face[state]}
  </g>
  ${state === 'resting' ? '<g class="zz"><path d="M146 36h9l-9 10h9"/><path d="M160 20h7l-7 8h7"/></g>' : ''}
</g>
<path class="desk-top" d="M14 146h172l10 9H4z"/><path class="desk-front" d="M4 155h192v7H4z"/><path class="desk-leg" d="M18 162h9v9h-9zM173 162h9v9h-9z"/>
${arm(c, 'l')}${arm(c, 'r')}
<path fill="#3a404b" d="M74 117h52l3 3v26H71v-26z"/><path class="glass" d="M76 121h48v22H76z"/>${screen[state]}<path fill="#2b3039" d="M64 146h72l4 5H60z"/>
</svg>`;
}

const COLOURS = [['#7db6f5', '#3f88dd', '#2a65b0'], ['#ffb088', '#ee7a43', '#bf5626'], ['#7fdcc8', '#2fae96', '#1d8272'], ['#ffd778', '#e5a829', '#b17c12'], ['#f6b3cc', '#df7ba3', '#b1537b'], ['#b5a6f2', '#8069d8', '#5b46ad']];
export const colourOf = (name) => COLOURS[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % COLOURS.length];

/** The same robot as a picture of its own: the styles go inside. */
export const robotFile = (state, name, css) => robot(state, colourOf(name)).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="180" ').replace('>', `><style>${css}</style>`);
export const STATES = Object.keys(face);
