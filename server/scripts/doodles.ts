/** Simple recognisable doodles for the bot (800×600 logical canvas). Colour ids = PALETTE indices. */
import type { StrokeOp } from "@sns/shared";

type Pt = [number, number];
const BLACK = 13, RED = 2, ORANGE = 3, YELLOW = 4, GREEN = 5, SKY = 6, BLUE = 7, PURPLE = 8, PINK = 9, BROWN = 10, DKBROWN = 11, GREY = 1, DKGREEN = 18, WHITE = 0;

export class Pen {
  ops: StrokeOp[][] = [];
  private id = 1;
  line(pts: Pt[], color = BLACK, size: 1 | 2 | 3 | 4 | 5 = 2) {
    const id = this.id++;
    this.ops.push([{ t: "begin", id, tool: "brush", color, size, x: pts[0][0], y: pts[0][1] }, { t: "pts", id, pts: pts.slice(1).flat() }, { t: "end", id }]);
    return this;
  }
  fill(x: number, y: number, color: number) { this.ops.push([{ t: "fill", id: this.id++, color, x, y }]); return this; }
  ellipse(cx: number, cy: number, rx: number, ry: number, color = BLACK, fill?: number, size: 1 | 2 | 3 | 4 | 5 = 2) {
    const p: Pt[] = [];
    for (let a = 0; a <= 40; a++) { const t = (a / 40) * Math.PI * 2; p.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    this.line(p, color, size);
    if (fill !== undefined) this.fill(cx, cy, fill);
    return this;
  }
  circle(cx: number, cy: number, r: number, color = BLACK, fill?: number) { return this.ellipse(cx, cy, r, r, color, fill); }
  poly(pts: Pt[], color = BLACK, fill?: number) {
    this.line([...pts, pts[0]], color);
    if (fill !== undefined) { const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length; this.fill(cx, cy, fill); }
    return this;
  }
  rect(x: number, y: number, w: number, h: number, color = BLACK, fill?: number) { return this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color, fill); }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, color = BLACK, size: 1 | 2 | 3 | 4 | 5 = 2) {
    const p: Pt[] = [];
    for (let i = 0; i <= 24; i++) { const t = a0 + ((a1 - a0) * i) / 24; p.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
    return this.line(p, color, size);
  }
}

const PI = Math.PI;
export const DOODLES: Record<string, (p: Pen) => void> = {
  apple: (p) => { p.circle(400, 320, 130, RED, RED); p.line([[400, 190], [410, 130]], BROWN, 3); p.ellipse(460, 150, 40, 18, DKGREEN, GREEN); },
  banana: (p) => { p.arc(400, 120, 260, PI * 0.25, PI * 0.75, BLACK, 2); p.arc(400, 60, 260, PI * 0.3, PI * 0.7, BLACK, 2); p.line([[216, 304], [210, 330], [242, 350]]); p.line([[584, 304], [590, 330], [558, 350]]); p.fill(400, 350, YELLOW); },
  balloon: (p) => { p.ellipse(400, 220, 110, 140, RED, RED); p.line([[390, 360], [410, 360], [400, 375], [390, 360]]); p.line([[400, 375], [380, 440], [420, 500], [390, 570]]); },
  candle: (p) => { p.rect(340, 250, 120, 280, BLACK, PINK); p.line([[400, 250], [400, 215]], BLACK, 2); p.ellipse(400, 180, 22, 40, ORANGE, YELLOW); },
  kite: (p) => { p.poly([[400, 80], [520, 230], [400, 420], [280, 230]], BLACK, PURPLE); p.line([[400, 80], [400, 420]]); p.line([[280, 230], [520, 230]]); p.line([[400, 420], [370, 470], [420, 510], [380, 560]]); },
  rainbow: (p) => { const c = [RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE]; c.forEach((col, i) => p.arc(400, 480, 300 - i * 28, PI, 2 * PI, col, 5)); p.ellipse(130, 480, 60, 30, GREY, WHITE); p.ellipse(670, 480, 60, 30, GREY, WHITE); },
  snowman: (p) => { p.circle(400, 440, 120); p.circle(400, 250, 85); p.circle(400, 110, 60); p.circle(380, 100, 6, BLACK, BLACK); p.circle(420, 100, 6, BLACK, BLACK); p.poly([[400, 115], [450, 125], [400, 130]], ORANGE, ORANGE); p.line([[320, 240], [200, 170]], BROWN, 3); p.line([[480, 240], [600, 170]], BROWN, 3); },
  umbrella: (p) => { p.arc(400, 280, 230, PI, 2 * PI, BLACK, 3); p.line([[170, 280], [247, 260], [323, 280], [400, 260], [477, 280], [553, 260], [630, 280]], BLACK, 3); p.fill(400, 150, BLUE); p.line([[400, 270], [400, 500]], BLACK, 3); p.arc(430, 500, 30, 0, PI, BLACK, 3); },
  ladder: (p) => { p.line([[330, 60], [300, 560]], BROWN, 4); p.line([[470, 60], [500, 560]], BROWN, 4); for (let y = 110; y < 560; y += 70) p.line([[328 - (y - 60) * 0.06, y], [472 + (y - 60) * 0.06, y]], BROWN, 4); },
  cactus: (p) => { p.poly([[360, 540], [360, 150], [400, 110], [440, 150], [440, 540]], DKGREEN, GREEN); p.poly([[360, 340], [290, 340], [290, 230], [320, 230], [320, 300], [360, 300]], DKGREEN, GREEN); p.poly([[440, 300], [510, 300], [510, 190], [480, 190], [480, 260], [440, 260]], DKGREEN, GREEN); p.rect(320, 540, 160, 40, BROWN, ORANGE); },
  ghost: (p) => { p.line([[280, 500], [280, 250]]); p.arc(400, 250, 120, PI, 2 * PI); p.line([[520, 250], [520, 500], [490, 470], [460, 500], [430, 470], [400, 500], [370, 470], [340, 500], [310, 470], [280, 500]]); p.ellipse(360, 260, 15, 25, BLACK, BLACK); p.ellipse(440, 260, 15, 25, BLACK, BLACK); p.ellipse(400, 340, 25, 30); },
  crown: (p) => { p.poly([[220, 450], [220, 200], [310, 320], [400, 160], [490, 320], [580, 200], [580, 450]], BLACK, YELLOW); p.circle(400, 400, 22, RED, RED); p.circle(300, 400, 18, BLUE, BLUE); p.circle(500, 400, 18, GREEN, GREEN); },
  diamond: (p) => { p.poly([[260, 220], [330, 140], [470, 140], [540, 220], [400, 470]], BLACK, SKY); p.line([[260, 220], [540, 220]]); p.line([[330, 140], [360, 220], [400, 470]]); p.line([[470, 140], [440, 220], [400, 470]]); },
  pizza: (p) => { p.poly([[400, 520], [230, 150], [570, 150]], BLACK, YELLOW); p.line([[230, 150], [400, 110], [570, 150]], BROWN, 5); [[380, 220], [460, 230], [410, 320], [400, 420]].forEach(([x, y]) => p.circle(x, y, 22, RED, RED)); },
  rocket: (p) => { p.poly([[350, 450], [350, 220], [400, 90], [450, 220], [450, 450]], BLACK, WHITE); p.circle(400, 270, 30, BLACK, SKY); p.poly([[350, 360], [290, 470], [350, 450]], BLACK, RED); p.poly([[450, 360], [510, 470], [450, 450]], BLACK, RED); p.poly([[365, 455], [400, 560], [435, 455]], ORANGE, ORANGE); },
  envelope: (p) => { p.rect(200, 170, 400, 260, BLACK, WHITE); p.line([[200, 170], [400, 320], [600, 170]], BLACK, 2); },
  "light bulb": (p) => { p.circle(400, 230, 120, BLACK, YELLOW); p.rect(350, 350, 100, 80, BLACK, GREY); p.line([[350, 375], [450, 375]]); p.line([[350, 400], [450, 400]]); [[400, 70], [250, 120], [550, 120]].forEach(([x, y]) => p.line([[x, y], [x + (x - 400) * 0.2, y - 40]], ORANGE, 3)); },
  pumpkin: (p) => { p.ellipse(400, 340, 200, 150, BLACK, ORANGE); p.ellipse(400, 340, 70, 150); p.rect(385, 160, 30, 40, BLACK, DKGREEN); p.poly([[330, 300], [360, 300], [345, 270]], BLACK, BLACK); p.poly([[440, 300], [470, 300], [455, 270]], BLACK, BLACK); },
  whale: (p) => { p.ellipse(380, 360, 230, 120, BLACK, BLUE); p.poly([[600, 350], [700, 280], [690, 420]], BLACK, BLUE); p.circle(250, 340, 10, BLACK, BLACK); p.line([[330, 240], [320, 180], [300, 150]], SKY, 3); p.line([[330, 240], [340, 180], [360, 150]], SKY, 3); },
  owl: (p) => { p.ellipse(400, 330, 160, 210, BLACK, BROWN); p.circle(340, 250, 50, BLACK, WHITE); p.circle(460, 250, 50, BLACK, WHITE); p.circle(340, 250, 18, BLACK, BLACK); p.circle(460, 250, 18, BLACK, BLACK); p.poly([[385, 300], [415, 300], [400, 330]], BLACK, ORANGE); p.poly([[260, 160], [290, 90], [320, 140]], BLACK); p.poly([[540, 160], [510, 90], [480, 140]], BLACK); },
  "ice cream": (p) => { p.poly([[310, 300], [490, 300], [400, 560]], BLACK, ORANGE); p.circle(400, 230, 100, BLACK, PINK); p.circle(400, 120, 25, RED, RED); },
  "t-shirt": (p) => { p.poly([[300, 120], [360, 120], [400, 160], [440, 120], [500, 120], [620, 220], [560, 280], [520, 240], [520, 520], [280, 520], [280, 240], [240, 280], [180, 220]], BLACK, RED); },
  bridge: (p) => { p.rect(80, 330, 640, 40, BLACK, BROWN); p.arc(400, 560, 230, PI, 2 * PI, BLACK, 4); for (const x of [120, 680]) p.rect(x - 20, 370, 40, 200, BLACK, GREY); p.line([[80, 560], [720, 560]], BLUE, 5); },
  mushroom: (p) => { p.arc(400, 330, 200, PI, 2 * PI, BLACK, 3); p.line([[200, 330], [600, 330]], BLACK, 3); p.fill(400, 250, RED); p.rect(350, 330, 100, 180, BLACK, WHITE); [[330, 230], [460, 200], [400, 280]].forEach(([x, y]) => p.circle(x, y, 25, BLACK, WHITE)); },
  island: (p) => { p.line([[0, 450], [800, 450]], BLUE, 4); p.fill(400, 550, SKY); p.arc(400, 450, 180, PI, 2 * PI, BLACK, 3); p.fill(400, 420, YELLOW); p.line([[400, 270], [410, 120]], BROWN, 5); for (const d of [-1, 1]) { p.line([[410, 120], [410 + d * 90, 150]], DKGREEN, 4); p.line([[410, 120], [410 + d * 70, 90]], DKGREEN, 4); } },
  magnet: (p) => { p.arc(400, 300, 150, PI, 2 * PI, RED, 5); p.arc(400, 300, 70, PI, 2 * PI, RED, 5); p.line([[250, 300], [250, 450], [330, 450], [330, 300]], RED, 5); p.line([[470, 300], [470, 450], [550, 450], [550, 300]], RED, 5); p.fill(290, 250, RED); p.rect(250, 400, 80, 50, BLACK, GREY); p.rect(470, 400, 80, 50, BLACK, GREY); },
  bicycle: (p) => { p.circle(240, 420, 110); p.circle(560, 420, 110); p.line([[240, 420], [360, 260], [520, 260], [560, 420]], RED, 3); p.line([[360, 260], [400, 420], [520, 260]], RED, 3); p.line([[240, 420], [400, 420]], RED, 3); p.line([[340, 230], [390, 230]], BLACK, 4); p.line([[520, 260], [510, 200], [560, 190]], BLACK, 3); },
  igloo: (p) => { p.arc(400, 450, 230, PI, 2 * PI, BLACK, 3); p.line([[170, 450], [630, 450]], BLACK, 3); p.arc(400, 450, 70, PI, 2 * PI, BLACK, 3); p.fill(400, 420, BLACK); for (const y of [310, 380]) p.line([[220, y], [580, y]], SKY, 2); },
  sandwich: (p) => { p.poly([[200, 300], [400, 180], [600, 300]], BLACK, ORANGE); p.line([[200, 320], [600, 320]], GREEN, 5); p.line([[200, 340], [600, 340]], RED, 5); p.poly([[200, 360], [600, 360], [600, 400], [200, 400]], BLACK, ORANGE); },
  necklace: (p) => { p.arc(400, 200, 220, 0.15 * PI, 0.85 * PI, BLACK, 2); for (let i = 0; i <= 12; i++) { const t = 0.15 * PI + (0.7 * PI * i) / 12; p.circle(400 + 220 * Math.cos(t), 200 + 220 * Math.sin(t), 12, BLACK, WHITE); } p.poly([[380, 440], [420, 440], [400, 500]], BLACK, RED); },
  "fire truck": (p) => { p.rect(150, 260, 380, 160, BLACK, RED); p.rect(530, 300, 140, 120, BLACK, RED); p.rect(560, 320, 80, 50, BLACK, SKY); p.circle(250, 430, 45, BLACK, GREY); p.circle(580, 430, 45, BLACK, GREY); p.line([[170, 240], [500, 180]], GREY, 4); p.line([[200, 235], [210, 210]], GREY, 3); },
  "hot dog": (p) => { p.ellipse(400, 330, 250, 70, BLACK, ORANGE); p.ellipse(400, 300, 280, 40, BLACK, RED); p.line([[180, 300], [230, 285], [280, 305], [330, 285], [380, 305], [430, 285], [480, 305], [530, 285], [580, 305]], YELLOW, 3); },
  "tree house": (p) => { p.rect(370, 300, 60, 260, BLACK, BROWN); p.circle(400, 200, 170, DKGREEN, GREEN); p.rect(330, 260, 140, 100, BLACK, ORANGE); p.poly([[310, 260], [400, 190], [490, 260]], BLACK, RED); p.line([[350, 360], [350, 560]], BROWN, 2); p.line([[380, 360], [380, 560]], BROWN, 2); },
};
