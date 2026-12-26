const tree = (x: number, y: number, h: number) => `M${x} ${y - h}l${h * 0.24} ${h * 0.42}h-${h * 0.11}l${h * 0.2} ${h * 0.36}h-${h * 0.27}v${h * 0.22}h-${h * 0.12}v-${h * 0.22}h-${h * 0.27}l${h * 0.2}-${h * 0.36}h-${h * 0.11}z`
const trees = [[30, 800, 250], [105, 800, 170], [170, 800, 105], [970, 800, 270], [890, 800, 180], [828, 800, 110]].map(([x, y, h]) => tree(x, y, h)).join('')

/** The app's chat wallpaper: a green gradient with ridges and faint trees at the sides. */
export const Forest = () => (
  <svg className="forest" viewBox="0 0 1000 800" preserveAspectRatio="none" aria-hidden>
    <defs><linearGradient id="fg" x1="0" y1="0" x2="0" y2="1"><stop className="f1" offset="0" /><stop className="f2" offset=".55" /><stop className="f3" offset="1" /></linearGradient></defs>
    <rect width="1000" height="800" fill="url(#fg)" />
    <path className="ridge" d="M0 560q150-90 320-30t330-40 350 20v290H0z" />
    <path className="ridge" d="M0 660q200-70 430-10t570-50v200H0z" />
    <path className="ridge" d={trees} />
  </svg>
)
