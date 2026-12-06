// Hidden Clues — Step 5: roles + partner UI
// p5.js 2.3.2 + p5-phone 1.16.1

let camX = 0; // camera: world coords of the view's top-left
let camY = 0;
let pressX = 0; // pointer position at press, for drag deltas
let pressY = 0;
let downX = 0; // original press position — never touched by drag deltas,
let downY = 0; // so mouseReleased can tell a tap from a drag (Step 10)

const SYMBOL_D = 96; // symbol size in px: art box, placeholder, tap tolerance base

// --- roles (Step 5) ---
const ROLE_KEY = 'hidden-clues-role'; // sessionStorage: per tab/phone, survives reload
let myRole = 0; // 0 = not pinned yet, else 1, 2 (players) or 3+ (instruction phones)
const livePeers = new Set(); // other phones we know to be in the room

// players claim clues and arrange them; role 3+ only ever pans and reads
function isPlayerRole() {
  return myRole === 1 || myRole === 2;
}

// --- instruction phones (Step 16): role 3 and up ---
// The third (and every later) phone to open the same link pins role 3: it
// gets its OWN copy of the 3×3 world where four riddle cards sit at
// derived-seed positions plus a sign at the world centre. The cards are
// never drawn on the players' screens and the clue symbols are never drawn
// on this one, so neither screen can leak to the other device. Pan only —
// no scanner claim, no solve screen, no arrange button.
const CENTER_MESSAGE = 'Find and read the “riddles” across the map to figure out how to arrange the clues in the correct order';
const RIDDLES = [
  `Tomatoes always taste best when eaten first, whether it's in soup, a condiment, main dish or more`,
  `The sun is the brightest star that's closest to us, but it only comes second to the true brightest one`,
  `Mint ice cream is enjoyed by many, but also hated just as much. It's a shame many won't put it as their top choice but as their third instead`,
  `Sapphires are beautiful gems that many people love, but because they can be so expensive, they're usually the last thing people think about in using as a gift`
];
let riddleCards = null; // { nx, ny, text } × 4, built from the shared seed
let riddleSeed = null;  // the seed they were built from

// --- world layout (Step 7) ---
let symbols = null; // eight placeholder positions, normalized 0..1 within the world
let symbolsSeed = null; // the seed they were built from

// --- real clue art (Step 12) ---
// Drop-in path (case-sensitive!): assets/TEAR-1.PNG … assets/TEAR-4.PNG for
// player 1's halves, assets/ACRE-1.PNG … assets/ACRE-4.PNG for player 2's.
// Each file loads on its own; if one is missing or renamed, that slot keeps
// drawing its shape+letter placeholder instead of taking the sketch down.
const clueArt = {
  TEAR: [null, null, null, null],
  ACRE: [null, null, null, null]
};

// Pair colours match the art baked into the PNGs (sampled from the assets,
// both sides of a pair share one colour): red, yellow, green, blue.
const PAIR_COLORS = [
  [214, 0, 0],   // pair 1 — red
  [211, 186, 0], // pair 2 — yellow
  [0, 199, 0],   // pair 3 — green
  [6, 0, 203]    // pair 4 — blue
];

// --- visibility ladder (Step 8) ---
// own unfound 10%, own found 100% — partner clues NEVER render on this
// device (the ghost clues confused players about which clue was theirs, so
// both partner states are 0%: you only ever see your own four; partner
// progress shows in the top-bar slots instead)
function symbolAlpha(s) {
  const st = window.shared;
  if (!st || !isPlayerRole()) return 0; // role 3+ never draws clue symbols
  const mine = (s.side === 'TEAR') === (myRole !== 2); // TEAR belongs to player 1
  if (!mine) return 0; // partner: never visible here
  const found = (myRole === 2 ? st.p2Found : st.p1Found)[s.pair - 1];
  return found ? 1 : 0.1;
}

// only your own unfound symbol can be claimed (Step 10 uses this)
function isClaimable(s) {
  const st = window.shared;
  if (!st || !isPlayerRole()) return false;
  const mine = (s.side === 'TEAR') === (myRole !== 2);
  const found = (myRole === 2 ? st.p2Found : st.p1Found)[s.pair - 1];
  return mine && !found;
}

// --- claiming (Step 10) ---
// A claim needs a tap within 35 px — or the symbol's half-size, whichever is
// larger — of an own unfound symbol whose centre is inside the scanner window;
// overlapping candidates resolve to the one nearest the window centre. On
// success only my own found array is written — the partner's key is never
// touched. A successful claim also arms the ~400 ms ring flash (Step 14).
let claimFlash = null; // { nx, ny, pair, t0 } in world fractions + millis()
const CLAIM_FLASH_MS = 400;

// --- solve screen (Step 15) ---
// Once all eight halves are in, a button appears above the end bar;
// tapping it opens the arrangement screen — four empty drop slots with
// your own four found clues laid out beneath as a shuffled inventory
// (random so the row order never hints at the answer). Drag tiles up
// into the slots in the order the decoder calls out. Own half only
// (TEAR for ①, ACRE for ②). Nothing is persisted: every entry to the
// screen — including after a reload — starts from empty slots with a
// freshly shuffled inventory, so each new group begins from scratch.
const TOP_BAR_H = 76; // top-bar strip height (drawTopBar)

let gamePhase = 'world'; // 'world' (map) → 'solve' (arrangement) → 'solved'
let posTiles = [null, null, null, null, null, null, null, null]; // 0-3: slots, 4-7: inventory
let dragPair = 0; // pair under the finger (0 = nothing being dragged)
let dragFromPos = -1; // position (0-7) the dragged tile was picked up from
let dragX = 0; // pointer position while dragging — the tile follows it
let dragY = 0;

// --- world scale (Step 16 extension) ---
// World size is LOCAL to each phone (never synced — only the seed is), and
// every world position is a normalised fraction of it, so instruction
// phones can explore a LARGER world without touching the players: 5× the
// screen for role 3+, 3× for ①/② (their layout is fractions × the same
// 3× world, byte-identical to before).
const PLAYER_WORLD_SCALE = 3;
const INSTRUCTION_WORLD_SCALE = 5;

function worldScale() {
  return myRole === 3 ? INSTRUCTION_WORLD_SCALE : PLAYER_WORLD_SCALE;
}

// The camera is seeded at the world centre in setup() — but the role isn't
// known yet (and a resolver tie-break can change it later), so watch the
// scale each frame and re-centre the moment it changes: ③ then spawns at
// the centre of ITS 5× world (the sign is there), while players' scale
// never changes and their camera never jumps. A canvas resize (windowResized
// — e.g. the mobile URL bar collapsing) also changes the world size under a
// fixed camera, which would drag ③'s sign off the middle of the map, so the
// camera follows resizes too: shift it by the change in the ideal centre, and
// a centred view stays centred while a panned one keeps its offset.
let lastWorldScale = 0;
let lastCanvasW = 0;
let lastCanvasH = 0;
function recenterCameraIfScaled() {
  const s = worldScale();
  if (s !== lastWorldScale) {
    lastWorldScale = s;
    lastCanvasW = width;
    lastCanvasH = height;
    camX = (width * s - width) / 2;
    camY = (height * s - height) / 2;
    return;
  }
  if (width !== lastCanvasW || height !== lastCanvasH) {
    // ideal centre = size × (scale − 1) / 2 — follow its delta on resize
    camX += ((width - lastCanvasW) * (s - 1)) / 2;
    camY += ((height - lastCanvasH) * (s - 1)) / 2;
    lastCanvasW = width;
    lastCanvasH = height;
  }
}

function tryClaim(tapX, tapY) {
  const st = window.shared;
  if (!st || !isPlayerRole() || !symbols) return false;

  const worldW = width * worldScale();
  const worldH = height * worldScale();
  const side = width * 0.6;
  const winX = width / 2 - side / 2;
  const winY = height / 2 - side / 2;

  let best = null;
  let bestToCentre = Infinity;
  for (const s of symbols) {
    if (!isClaimable(s)) continue; // own unfound only — partner symbols never claim
    const sx = s.nx * worldW - camX;
    const sy = s.ny * worldH - camY;
    // the symbol's centre must sit inside the scanner window
    if (sx < winX || sx > winX + side || sy < winY || sy > winY + side) continue;
    // tap tolerance: 35 px, or the symbol's half-size so a fat-finger tap
    // anywhere on the visible clue still claims (phone pass finding)
    if (Math.hypot(tapX - sx, tapY - sy) > Math.max(35, SYMBOL_D / 2)) continue;
    // ties resolve to the symbol nearest the window centre
    const toCentre = Math.hypot(sx - width / 2, sy - height / 2);
    if (toCentre < bestToCentre) {
      bestToCentre = toCentre;
      best = s;
    }
  }
  if (!best) return false;

  // write only my own found array
  const key = myRole === 2 ? 'p2Found' : 'p1Found';
  const arr = [0, 1, 2, 3].map(i => !!st[key][i]);
  arr[best.pair - 1] = true;
  shareSet(key, arr);

  // arm the claim flash (Step 14) — world coords, so panning mid-flash
  // keeps the ring on the symbol
  claimFlash = { nx: best.nx, ny: best.ny, pair: best.pair, t0: millis() };
  return true;
}

async function setup() {
  createCanvas(windowWidth, windowHeight);
  lockGestures();

  // --- Share config (plan: exact values) ---
  shareSetup({
    host: 'https://p5-phone-share.npuckett.workers.dev', // the class server
    room: 'a1-iris',                                     // your room
    app: 'hidden-clues',
    shared: {
      seed: null,
      p1Found: [false, false, false, false],
      p2Found: [false, false, false, false]
    },
    me: { name: 'emma' },
    quiet: true // the sketch reads only `shared`
  });
  // One combined tap: joins the room and keeps the screen on.
  enablePermissionsTap(['share'], 'Tap to join');
  // After shareSetup() the QR carries the room join link (desktop only).
  showDesktopQr();

  // --- real images (Step 12): exact, case-sensitive names (see clueArt) ---
  // Loaded AFTER the join overlay exists, so a slow image never delays the
  // tap. All eight load concurrently: a missing or renamed file only leaves
  // that entry null, and its symbol keeps drawing the shape+letter
  // placeholder instead of taking the sketch down.
  await Promise.all(
    ['TEAR', 'ACRE'].flatMap(side =>
      [1, 2, 3, 4].map(async k => {
        try {
          clueArt[side][k - 1] = await loadImage(`assets/${side}-${k}.PNG`);
        } catch (e) {
          console.warn(`assets/${side}-${k}.PNG missing — slot ${k} keeps its placeholder`);
        }
      })
    )
  );

  // start at the world centre of the default 3× world — the role isn't
  // known yet; recenterCameraIfScaled() adjusts once it pins (③ → 5×)
  camX = width;
  camY = height;
}

function draw() {
  recenterCameraIfScaled(); // role pin (or resolver change) → re-centre first
  const worldW = width * worldScale();
  const worldH = height * worldScale();

  // keep the view inside the world (also after a resize)
  camX = constrain(camX, 0, worldW - width);
  camY = constrain(camY, 0, worldH - height);

  background(255); // white background

  // --- pin my role the moment the room is up ---
  // First phone in (shareIsHost) = player 1; then pin in sessionStorage so a
  // reload or backgrounding can never swap the role. sessionStorage, not
  // localStorage: two windows on one laptop would share one localStorage.
  // A non-host joiner takes ② — unless present phones already publish BOTH
  // player roles, in which case it's an instruction phone (role 3, Step 16).
  if (myRole === 0 && window.shareConnected && !window.shareError) {
    const pinned = sessionStorage.getItem(ROLE_KEY);
    if (pinned) {
      myRole = Number(pinned);
    } else if (window.shareIsHost) {
      myRole = 1;
    } else if (roleHeldByOthers(1) && roleHeldByOthers(2)) {
      myRole = 3; // both player slots taken → instruction phone
    } else {
      myRole = 2;
    }
    sessionStorage.setItem(ROLE_KEY, String(myRole));
    shareSetMe('role', myRole); // partners read this from guests (quiet mode)
  }
  resolveRoleConflict();

  // --- one seed (Step 6): only the host writes it, and only if missing ---
  // If both phones rolled one, the two worlds would diverge. Writing from
  // draw() keeps retrying until the room echoes it back, so it self-heals.
  if (
    window.shareConnected &&
    !window.shareError &&
    window.shared &&
    window.shareIsHost &&
    window.shared.seed == null
  ) {
    shareSet('seed', Math.floor(Math.random() * 2147483647));
  }

  // --- build the world once the seed is here (Step 7) ---
  const seedVal = window.shared ? window.shared.seed : null;
  if (seedVal != null && symbolsSeed !== seedVal) {
    symbols = buildWorld(seedVal);
    symbolsSeed = seedVal;
  }

  // --- instruction phones (Step 16): their own world of riddles ---
  // Same seed → same bounds/grid/camera, but the cards come from a derived
  // seed so they sit in different areas than the clue symbols. Nothing on
  // this screen is ever drawn for the players, and vice versa.
  if (myRole === 3) {
    if (seedVal != null && riddleSeed !== seedVal) {
      riddleCards = buildRiddleWorld(seedVal);
      riddleSeed = seedVal;
    }
    push();
    translate(-camX, -camY);
    drawWorldGrid(worldW, worldH);
    drawRiddleCards(worldW, worldH);
    pop();
    drawScannerFrame(); // chrome only — there is nothing to claim here
    drawConnectionStatus();
    drawTopBar();
    drawInvite();
    drawWaitingForWorld();
    drawEndBar(); // same message as the players, but no arrange button
    return;
  }

  // --- solve screen (Step 15): reached only via the button after the end bar ---
  updatePhase();
  if (gamePhase === 'solve') {
    syncArrangement(); // publish my slot row (drift → shareSet) for the partner's ghost
    drawSolveScreen();
    drawConnectionStatus();
    drawTopBar();
    return; // no map, scanner, invite or end bar on this screen
  }

  // --- solved screen (Step 17): both rows correct → congratulations ---
  if (gamePhase === 'solved') {
    syncArrangement(); // keep publishing — the partner's ghost never stops mattering
    drawSolvedScreen();
    drawConnectionStatus();
    drawTopBar();
    return;
  }

  // --- world (translated by the camera) ---
  push();
  translate(-camX, -camY);
  drawWorldGrid(worldW, worldH);

  // --- placeholder symbols (Step 8: ladder via tint + fill alpha) ---
  // circle = TEAR side, square = ACRE side; letter = pair A..D (shared colour)
  // tint() is the opacity vehicle for images (Step 12); p5 2.3.2 ignores tint
  // for shapes, so shapes carry the same alpha in fill()/stroke().
  if (symbols) {
    const d = SYMBOL_D;
    textAlign(CENTER, CENTER);
    textSize(34);
    textStyle(BOLD);
    for (const s of symbols) {
      const sx = s.nx * worldW;
      const sy = s.ny * worldH;
      const col = PAIR_COLORS[s.pair - 1];
      const a = Math.round(symbolAlpha(s) * 255);
      const art = clueArt[s.side][s.pair - 1];

      if (art) {
        // real art (Step 12): for images tint() drives the opacity ladder
        tint(255, a);
        image(art, sx - d / 2, sy - d / 2, d, d);
        noTint();
        continue;
      }

      // shape+letter placeholder (Steps 7-8) — also the per-file fallback.
      // tint() is the opacity vehicle for images; p5 2.3.2 ignores tint for
      // shapes, so shapes carry the same alpha in fill()/stroke().
      tint(255, a);
      fill(col[0], col[1], col[2], a);
      stroke(0, a);
      strokeWeight(3);
      if (s.side === 'TEAR') {
        circle(sx, sy, d);
      } else {
        rect(sx - d / 2, sy - d / 2, d, d);
      }
      fill(0, a);
      noStroke();
      text('ABCD'[s.pair - 1], sx, sy + 2);
      noTint();
    }
    textStyle(NORMAL);

    // --- claim flash (Step 14 polish): ~400 ms ring/flash on the symbol
    // just claimed — pair-coloured ring expanding off the symbol with a
    // black outer ring (the sketch's black-border style), both fading out.
    // Drawn in world space so a pan mid-flash keeps it on the symbol.
    if (claimFlash) {
      const t = (millis() - claimFlash.t0) / CLAIM_FLASH_MS;
      if (t >= 1) {
        claimFlash = null;
      } else {
        const fx = claimFlash.nx * worldW;
        const fy = claimFlash.ny * worldH;
        const col = PAIR_COLORS[claimFlash.pair - 1];
        const ease = 1 - (1 - t) * (1 - t); // ease-out expansion
        noFill();
        stroke(col[0], col[1], col[2], Math.round(255 * (1 - t)));
        strokeWeight(6 - 4 * t);
        circle(fx, fy, d + ease * d * 1.4);
        stroke(0, Math.round(200 * (1 - t)));
        strokeWeight(2);
        circle(fx, fy, d + ease * d * 2.0);
      }
    }
  }

  pop();

  drawScannerFrame();

  drawConnectionStatus();
  drawTopBar();
  drawInvite();
  drawWaitingForWorld();
  drawEndBar();
  drawSolveButton(); // the gate to the solve screen, once all eight are in
}

// --- end state (Step 11): all eight halves found on both phones ---
function allFound() {
  const st = window.shared;
  if (!st) return false;
  const done = arr => [0, 1, 2, 3].every(i => arr[i]);
  return done(st.p1Found) && done(st.p2Found);
}

function drawEndBar() {
  if (!allFound()) return; // both players' four halves must be in

  push();
  const barH = 64;
  const y = height - barH;
  noStroke();
  fill(255);
  rect(0, y, width, barH);
  stroke(0);
  strokeWeight(3);
  line(0, y, width, y);

  // exact text from the plan
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  let s = 17;
  textSize(s);
  const msg = 'All Clues Found. Good Luck Decoding';
  while (textWidth(msg) > width - 24 && s > 9) {
    s--;
    textSize(s);
  }
  noStroke();
  fill(0);
  text(msg, width / 2, y + barH / 2);
  textStyle(NORMAL);
  pop();
}

// --- solve screen (Step 15) ---
// No auto-switch any more: the button (drawSolveButton) is the only way
// in. The only thing draw() itself does is walk back to the map if the
// end condition ever reverts (server reset).
function updatePhase() {
  // role 3 phones never arrange — if a pin ever changes under them, walk back
  if ((gamePhase === 'solve' || gamePhase === 'solved') && !isPlayerRole()) {
    gamePhase = 'world';
  }
  if ((gamePhase === 'solve' || gamePhase === 'solved') && !allFound()) {
    gamePhase = 'world';
  }
  // Step 17: both rows correct → the congratulations screen, checked every
  // frame (not on drop) so the partner's sync arriving late still flips it
  if (gamePhase === 'solve' && arrangementSolved()) gamePhase = 'solved';
}

// Step 17: the mystery is solved when MY four slots read 1-2-3-4 AND my
// partner's published row (arr1/arr2, same per-role pattern as p1Found)
// does too — both phones flip at the same moment
function arrangementSolved() {
  if (posTiles[0] !== 1 || posTiles[1] !== 2 || posTiles[2] !== 3 || posTiles[3] !== 4) {
    return false;
  }
  const st = window.shared;
  const pArr = st ? st[partnerArrKey()] : null;
  return Array.isArray(pArr) && pArr.join() === '1,2,3,4';
}

// the layout is eight cells — four slots then four inventory positions —
// holding a permutation of 1..4 and four nulls, rebuilt from scratch every
// time the screen is opened (reload included): no persistence, so the next
// group always starts from the beginning

// empty slots + the four clues shuffled into the inventory row. The order
// may be anything EXCEPT the correct one — a plain shuffle lands on 1-2-3-4
// with probability 1/24, which would spell the answer straight off the row,
// so if the shuffle ever produces it, two random tiles are swapped to break
// it (every other order stays equally likely).
function defaultSolveLayout() {
  const a = [1, 2, 3, 4];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  if (a[0] === 1 && a[1] === 2 && a[2] === 3 && a[3] === 4) {
    const i = Math.floor(Math.random() * 4);
    let j = Math.floor(Math.random() * 3);
    if (j >= i) j++; // two distinct positions
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return [null, null, null, null, a[0], a[1], a[2], a[3]];
}

// the button above the end bar — the only way into the solve screen
function solveButtonRect() {
  const w = Math.min(280, width - 40);
  const h = 52;
  return { x: (width - w) / 2, y: height - 64 - 16 - h, w, h };
}

function drawSolveButton() {
  if (!allFound() || !isPlayerRole()) return; // instruction phones never arrange

  const r = solveButtonRect();
  push();
  fill(255);
  stroke(0);
  strokeWeight(3);
  rect(r.x, r.y, r.w, r.h);
  noStroke();
  fill(0);
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  textSize(18);
  text('Arrange your clues', r.x + r.w / 2, r.y + r.h / 2 + 1);
  textStyle(NORMAL);
  pop();
}

// slot + inventory geometry, shared by the drawing and the pointer
// handlers so hit-testing always matches what is on screen (recomputed
// from the live width/height, so a resize mid-drag stays honest)
function solveLayout() {
  const gap = 16; // horizontal gap between the four columns
  const rowGap = 26; // vertical gap between the slot row and the inventory
  const headerH = 64; // header line below the top bar
  const top = TOP_BAR_H + headerH;
  const availH = height - 24 - top;
  const slotW = Math.max(56, Math.min((width - 40 - 3 * gap) / 4, (availH - rowGap) / 2));
  const rowW = 4 * slotW + 3 * gap;
  const startX = (width - rowW) / 2;
  const rowY = top + Math.max(0, (availH - (2 * slotW + rowGap)) / 2);
  const slots = [];
  const inv = [];
  for (let k = 0; k < 4; k++) {
    const x = startX + k * (slotW + gap);
    slots.push({ x, y: rowY, w: slotW, h: slotW });
    inv.push({ x, y: rowY + slotW + rowGap, w: slotW, h: slotW });
  }
  return { slots, inv };
}

// 0..3 = slot boxes, 4..7 = inventory cells, -1 = nothing under the finger
function solvePosAt(px, py) {
  const L = solveLayout();
  const hit = rects => rects.findIndex(r => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
  const s = hit(L.slots);
  if (s >= 0) return s;
  const i = hit(L.inv);
  return i >= 0 ? 4 + i : -1;
}

// --- partner arrangement sync (Step 15) ---
// Each phone's slot row lives in its own sessionStorage, so it would never
// reach the partner. Publish it to `shared` under a role-keyed name
// (`arr1`/`arr2`) — the same per-role pattern as p1Found/p2Found, so the two
// players can never overwrite each other — and re-publish whenever the local
// row drifts from what the room holds (covers every drop and a reload that
// restored the layout). The partner reads it back and ghosts it over their
// own slots at 30 % opacity, live.
function myArrKey() {
  return myRole === 2 ? 'arr2' : 'arr1';
}
function partnerArrKey() {
  return myRole === 2 ? 'arr1' : 'arr2';
}

function syncArrangement() {
  if (!window.shareConnected || window.shareError || !window.shared) return;
  if (myRole !== 1 && myRole !== 2) return;
  const mine = posTiles.slice(0, 4); // only the slot row — inventory stays private
  const cur = window.shared[myArrKey()];
  if (Array.isArray(cur) && cur.length === 4 && cur.join() === mine.join()) return;
  shareSet(myArrKey(), mine);
}

function drawSolveScreen() {
  const L = solveLayout();
  const side = myRole === 2 ? 'ACRE' : 'TEAR';
  const carrying = p => dragPair !== 0 && dragFromPos === p;

  // partner's slot row, ghosted over the same boxes at 30 % (77/255)
  const st = window.shared;
  const pArr = st ? st[partnerArrKey()] : null;
  const pSide = side === 'TEAR' ? 'ACRE' : 'TEAR';

  push();
  textAlign(CENTER, CENTER);

  // header
  noStroke();
  fill(0);
  textStyle(BOLD);
  textSize(21);
  text('Arrange your clues', width / 2, TOP_BAR_H + 32);
  textStyle(NORMAL);

  // four empty drop slots — no numbers, the order is simply left to right
  for (let k = 0; k < 4; k++) {
    const s = L.slots[k];
    fill(255);
    stroke(0);
    strokeWeight(3);
    rect(s.x, s.y, s.w, s.h);
    if (posTiles[k] != null && !carrying(k)) {
      drawSolveTile(posTiles[k], side, s.x, s.y, s.w, s.h);
    }
    // partner's arrangement, live above yours — half size, floating just
    // over the slot's top edge so it never covers your own tile; nothing
    // shows until they have actually placed a tile in their slot k
    if (pArr && pArr[k] != null) {
      const gz = s.w * 0.5; // 50 % size reduction
      const gy = Math.max(TOP_BAR_H + 48, s.y - gz - 6); // clear of the header
      drawSolveTile(pArr[k], pSide, s.x + (s.w - gz) / 2, gy, gz, gz, 77);
    }
  }

  // inventory: your four found clues, shuffled — loose art, no box
  for (let k = 0; k < 4; k++) {
    const pair = posTiles[4 + k];
    if (pair != null && !carrying(4 + k)) {
      const r = L.inv[k];
      drawSolveTile(pair, side, r.x, r.y, r.w, r.h);
    }
  }

  // the tile under the finger, on top of everything
  if (dragPair !== 0) {
    const sz = L.slots[0].w;
    drawSolveTile(dragPair, side, dragX - sz / 2, dragY - sz / 2, sz, sz);
  }

  pop();
}

// --- solved screen (Step 17) ---
// Both rows read 1-2-3-4 → a centred black-bordered panel with the
// congratulation, and beneath it your solved word spelled out as the four
// tiles in order. Input is ignored in this phase (the pointer handlers
// early-return), so a stray finger can never break a correct arrangement.
function drawSolvedScreen() {
  const side = myRole === 2 ? 'ACRE' : 'TEAR';

  push();
  textAlign(CENTER, CENTER);

  // panel: white with a black border, sized to its text
  const msg = "Congratulations! You've solved the mystery!";
  const panelW = Math.min(340, width - 48);
  textStyle(BOLD);
  textSize(21);
  const lineH = 27;
  const pad = 20;
  const lines = wrapTextLines(msg, panelW - pad * 2);
  const panelH = lines.length * lineH + pad * 2;
  const px = width / 2 - panelW / 2;
  const py = height / 2 - (panelH + 26 + Math.min(300, width - 80)) / 2;

  fill(255);
  stroke(0);
  strokeWeight(3);
  rect(px, py, panelW, panelH);

  noStroke();
  fill(0);
  for (let i = 0; i < lines.length; i++) {
    text(lines[i], width / 2, py + pad + i * lineH + lineH / 2);
  }

  // the solved word: your four tiles in the correct order, full strength
  const tileSize = Math.min(300, width - 80);
  const gap = 14;
  const cell = (tileSize - 3 * gap) / 4;
  const rowY = py + panelH + 26;
  for (let k = 0; k < 4; k++) {
    drawSolveTile(k + 1, side, px + (panelW - tileSize) / 2 + k * (cell + gap), rowY, cell, cell);
  }

  textStyle(NORMAL);
  pop();
}

// one clue tile: your own half's art at full strength (Step 12), or the
// shape+letter placeholder when the file is missing — same language as
// the map symbols. `alpha` (default 255) is how the partner's ghost copy
// renders at 30 %; tint() drives images, fill/stroke alpha drives shapes
// (p5 2.3.2 ignores tint for shapes — same rule as the visibility ladder).
function drawSolveTile(pair, side, x, y, w, h, alpha = 255) {
  const pad = 8;
  const art = clueArt[side][pair - 1];
  if (art) {
    tint(255, alpha);
    image(art, x + pad, y + pad, w - pad * 2, h - pad * 2);
    noTint();
    return;
  }

  const col = PAIR_COLORS[pair - 1];
  const cx = x + w / 2;
  const cy = y + h / 2;
  const d = Math.min(w, h) - pad * 2;
  fill(col[0], col[1], col[2], alpha);
  stroke(0, alpha);
  strokeWeight(3);
  if (side === 'TEAR') circle(cx, cy, d);
  else rect(cx - d / 2, cy - d / 2, d, d);
  fill(0, alpha);
  noStroke();
  textStyle(BOLD);
  textSize(Math.round(d * 0.4));
  text('ABCD'[pair - 1], cx, cy + 2);
  textStyle(NORMAL);
}

// --- waiting for the seed (Step 6) ---
function drawWaitingForWorld() {
  const waiting =
    window.shareConnected && !window.shareError && window.shared && window.shared.seed == null;
  if (!waiting) return;

  push();
  textAlign(CENTER, CENTER);
  textStyle(NORMAL);
  noStroke();
  fill(0);
  textSize(15);
  text('Waiting for world…', width / 2, height - 112);
  pop();
}

// --- world building (Step 7) ---

// deterministic PRNG: same seed → same sequence on every phone
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Eight positions: four pairs × two sides. Pair k = TEAR-k + ACRE-k.
// Positions are stored as world fractions so every screen size gets the
// same layout. Minimum spacing keeps symbols from stacking up.
function buildWorld(seed) {
  const rand = mulberry32(seed);
  const pts = [];
  const minD = 0.16; // minimum spacing in world fractions
  let guard = 0;
  while (pts.length < 8 && guard++ < 5000) {
    const p = { x: 0.1 + rand() * 0.8, y: 0.1 + rand() * 0.8 };
    if (pts.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= minD)) pts.push(p);
  }
  // deterministic padding if rejection sampling ever gives up (never expected)
  const fallback = [
    [0.15, 0.15],
    [0.85, 0.15],
    [0.15, 0.85],
    [0.85, 0.85],
    [0.5, 0.5],
    [0.5, 0.15],
    [0.15, 0.5],
    [0.85, 0.5]
  ];
  let f = 0;
  while (pts.length < 8) {
    const g = fallback[f++];
    pts.push({ x: g[0], y: g[1] });
  }
  return pts.map((p, i) => ({
    nx: p.x,
    ny: p.y,
    pair: Math.floor(i / 2) + 1, // 1..4
    side: i % 2 === 0 ? 'TEAR' : 'ACRE'
  }));
}

// faint grid + world boundary — identical on every screen (players scan
// over it, instruction phones read their cards over it)
function drawWorldGrid(worldW, worldH) {
  const spacing = width / 5;
  stroke(0, 0, 0, 30);
  strokeWeight(1);
  const firstX = Math.ceil(camX / spacing) * spacing;
  for (let x = firstX; x <= camX + width; x += spacing) {
    line(x, camY, x, camY + height);
  }
  const firstY = Math.ceil(camY / spacing) * spacing;
  for (let y = firstY; y <= camY + height; y += spacing) {
    line(camX, y, camX + width, y);
  }

  // world boundary
  noFill();
  stroke(0, 0, 0, 90);
  strokeWeight(3);
  rect(0, 0, worldW, worldH);
}

// scanner window (screen space, from Step 1) — players claim inside it;
// instruction phones keep it purely so the two screens match
function drawScannerFrame() {
  const side = width * 0.6;
  const x = width / 2 - side / 2;
  const y = height / 2 - side / 2;

  // Thin border
  noFill();
  stroke(0, 0, 0, 50);
  strokeWeight(1);
  rect(x, y, side, side);

  // Faint crosshair at the centre
  stroke(0, 40);
  strokeWeight(1);
  const arm = 18;
  line(width / 2 - arm, height / 2, width / 2 + arm, height / 2);
  line(width / 2, height / 2 - arm, width / 2, height / 2 + arm);

  // Four corner brackets
  stroke(0, 160);
  strokeWeight(3);
  const bracket = side * 0.12;
  // top-left
  line(x, y, x + bracket, y);
  line(x, y, x, y + bracket);
  // top-right
  line(x + side, y, x + side - bracket, y);
  line(x + side, y, x + side, y + bracket);
  // bottom-left
  line(x, y + side, x + bracket, y + side);
  line(x, y + side, x, y + side - bracket);
  // bottom-right
  line(x + side, y + side, x + side - bracket, y + side);
  line(x + side, y + side, x + side, y + side - bracket);
}

// --- instruction world (Step 16) ---

// Four riddle positions from a DERIVED seed: same world bounds as the
// players, different areas — kept clear of the centre (the sign) and of
// each other, so no card ever sits on another or hides under the sign.
function buildRiddleWorld(seed) {
  const rand = mulberry32(seed + 7919);
  const pts = [];
  const minD = 0.24; // minimum spacing in world fractions
  let guard = 0;
  while (pts.length < 4 && guard++ < 5000) {
    const p = { x: 0.1 + rand() * 0.8, y: 0.1 + rand() * 0.8 };
    const clearOfCentre = Math.hypot(p.x - 0.5, p.y - 0.5) >= 0.26;
    if (clearOfCentre && pts.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= minD)) {
      pts.push(p);
    }
  }
  // deterministic padding if rejection sampling ever gives up (never expected)
  const fallback = [
    [0.15, 0.18],
    [0.85, 0.22],
    [0.2, 0.82],
    [0.8, 0.78]
  ];
  let f = 0;
  while (pts.length < 4) {
    const g = fallback[f++];
    pts.push({ x: g[0], y: g[1] });
  }
  return pts.map((p, i) => ({ nx: p.x, ny: p.y, text: RIDDLES[i] }));
}

// the four cards + the centre sign, in world space
function drawRiddleCards(worldW, worldH) {
  if (!riddleCards) return;
  const cardW = Math.min(300, width * 0.7);
  for (const c of riddleCards) {
    drawInfoCard(c.text, c.nx * worldW, c.ny * worldH, cardW, 16, false);
  }
  const signW = Math.min(420, width * 0.85);
  drawInfoCard(CENTER_MESSAGE, worldW / 2, worldH / 2, signW, 19, true);
}

// greedy word-wrap — textWidth() needs the size set first (call order)
function wrapTextLines(str, maxW) {
  const words = str.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (textWidth(t) > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = t;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// a white card with a black border and black wrapped text — the sketch's
// black-border style; `cx`/`cy` centre the box in world coords
function drawInfoCard(str, cx, cy, cardW, size, bold) {
  push();
  textStyle(bold ? BOLD : NORMAL);
  textSize(size);
  const lineH = size + 5;
  const pad = 14;
  const lines = wrapTextLines(str, cardW - pad * 2);
  const cardH = lines.length * lineH + pad * 2;
  const x = cx - cardW / 2;
  const y = cy - cardH / 2;

  fill(255);
  stroke(0);
  strokeWeight(3);
  rect(x, y, cardW, cardH);

  noStroke();
  fill(0);
  textAlign(LEFT, TOP);
  for (let i = 0; i < lines.length; i++) {
    text(lines[i], x + pad, y + pad + i * lineH);
  }
  textStyle(NORMAL);
  pop();
}

// --- connection gate (plan: gate on the room actually being connected) ---
function drawConnectionStatus() {
  if (window.shareConnected && !window.shareError) return; // in the room: quiet

  push();
  textAlign(CENTER, CENTER);
  textSize(15);
  const msg = window.shareError
    ? 'Share error: ' + window.shareError
    : typeof shareStatusText === 'function'
      ? shareStatusText()
      : 'Not connected';
  const w = textWidth(msg) + 32;
  fill(255);
  stroke(0, 160);
  strokeWeight(1);
  rectMode(CENTER);
  rect(width / 2, height - 64, w, 34, 8);
  noStroke();
  fill(0);
  text(msg, width / 2, height - 64);
  pop();
}

// --- top bar (Step 9): badge ①/② + four pair-slots ---
// Slot k = pair k+1 (concept reference): empty, a faint inset when your
// partner found their half, solid when you found yours. The inset is drawn
// on top of the solid (as a white wash) so both states stay visible.
function drawTopBar() {
  if (myRole === 0) return;
  const st = window.shared;
  const barH = TOP_BAR_H;

  push();

  // white strip with a black rule under it
  noStroke();
  fill(255);
  rect(0, 0, width, barH);
  stroke(0);
  strokeWeight(3);
  line(0, barH, width, barH);

  // badge, moved in from the corner
  const bx = 44;
  const by = barH / 2;
  const bd = 44;
  fill(255);
  stroke(0);
  strokeWeight(3);
  circle(bx, by, bd);
  fill(0);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(24);
  textStyle(BOLD);
  text(String(myRole), bx, by + 1);

  // four pair-slots, centred in the space right of the badge
  const slotW = 46;
  const slotH = 30;
  const gap = 14;
  const rowW = 4 * slotW + 3 * gap;
  const spaceL = bx + bd / 2 + 16;
  const spaceR = width - 16;
  const startX = spaceL + Math.max(0, (spaceR - spaceL - rowW) / 2);
  const sy = by - slotH / 2;
  // players watch their own half (solid) + their partner's (faint inset);
  // an instruction phone sees COMBINED progress — solid once both players
  // have found that pair
  const isPlayer = isPlayerRole();
  const ownArr = st && isPlayer ? (myRole === 2 ? st.p2Found : st.p1Found) : null;
  const partnerArr = st && isPlayer ? (myRole === 2 ? st.p1Found : st.p2Found) : null;

  for (let k = 0; k < 4; k++) {
    const sx = startX + k * (slotW + gap);
    const col = PAIR_COLORS[k];
    const own = isPlayer
      ? !!(ownArr && ownArr[k])
      : !!(st && st.p1Found[k] && st.p2Found[k]); // role 3+: both halves in
    const partner = isPlayer && !!(partnerArr && partnerArr[k]);

    // empty slot
    fill(255);
    stroke(0);
    strokeWeight(3);
    rect(sx, sy, slotW, slotH);

    // solid: you found your half
    if (own) {
      fill(col[0], col[1], col[2]);
      rect(sx, sy, slotW, slotH);
    }

    // faint inset: your partner found theirs
    if (partner) {
      noStroke();
      if (own) {
        fill(255, 255, 255, 160); // wash over the solid
      } else {
        fill(col[0], col[1], col[2], 70); // faint tint on white
      }
      rect(sx + slotW * 0.2, sy + slotH * 0.25, slotW * 0.6, slotH * 0.5);
    }
  }

  textStyle(NORMAL);
  pop();
}

// --- invite line: room + join link until both players are in ---
function drawInvite() {
  if (!(window.shareConnected && !window.shareError && myRole > 0)) return;
  // Hide only once BOTH player roles are present — a role-3 phone in the
  // room must never hide the invite while a real partner is still missing.
  const here = n => myRole === n || roleHeldByOthers(n);
  if (here(1) && here(2)) return;

  push();
  textAlign(CENTER, CENTER);
  textStyle(NORMAL);
  noStroke();
  const room = window.shareRoom || 'a1-iris';
  fill(0);
  textSize(15);
  text('Waiting for a partner — room ' + room, width / 2, height - 84);
  const url = typeof getShareJoinUrl === 'function' ? getShareJoinUrl() : '';
  let s = 12;
  textSize(s);
  while (textWidth(url) > width - 28 && s > 7) {
    s--;
    textSize(s);
  }
  fill(0, 130);
  text(url, width / 2, height - 58);
  pop();
}

// --- role conflict resolver (Step 5 hardening, extended for role 3) ---
// The pin above is write-once, but a race at join time can leave TWO phones
// on the same role: the server briefly reporting host to two simultaneous
// joiners (both pin ①), a stale sessionStorage value from a previous
// session (both pin ②), or a third phone pinning ② before it can see that
// both player roles are already published.
//
// Detection can't use guests/me: the server relays `shared` patches in both
// directions but does NOT relay other clients' `me` patches, so a partner's
// `role` in `guests` is only their join-time snapshot (the later joiner sees
// it; the earlier joiner never sees updates). Instead every phone PUBLISHES
// its role under its own shared key — `role_<clientId>` — and reads the
// other's from theirs; both directions sync through `shared`.
//
// Resolution is symmetric — "my role equals another phone's published role"
// is true on BOTH phones at once — and so is the fix, a tie-break over the
// same two client ids:
//   both ① → the higher clientId steps down to ②, or to ③ if ② is taken
//   both ② → if ① is free the lower clientId steps up (original rule); if
//            ① is held by a live phone, the higher clientId becomes ③
// Exactly one phone acts in either case, so roles converge to distinct
// values (1, 2, 3, …), while sequential joins keep first-in = ① (Step 5).
// Role 3 phones publish their key but never enter a tie-break.
function resolveRoleConflict() {
  if (!window.shareConnected || window.shareError || !window.shareClientId || !window.shared) return;
  if (myRole !== 1 && myRole !== 2 && myRole !== 3) return; // pin not taken yet

  // publish my role under my own key — idempotent: only writes on drift
  // (right after the pin, after a step-down, or if the server resets shared)
  const myKey = 'role_' + window.shareClientId;
  if (window.shared[myKey] !== myRole) shareSet(myKey, myRole);
  if (myRole === 3) return; // instruction phones have no conflict to resolve

  // the actual conflict: another phone publishing the SAME role as mine —
  // not simply the first peer (a role-3 phone in the room must be skipped)
  let partnerId = null;
  for (const id of peerIds()) {
    if (window.shared['role_' + id] === myRole) {
      partnerId = id;
      break;
    }
  }
  if (!partnerId) return;

  // same role on two phones: symmetric tie-break, exactly one side acts
  const iAmLower = window.shareClientId < partnerId;
  let to = -1;
  if (myRole === 1) {
    // both ① → higher id steps down to ②, or to ③ if ② is already taken
    if (!iAmLower) to = roleHeldByOthers(2) ? 3 : 2;
  } else {
    // both ② → with ① free the lower id steps up (original rule); with ①
    // taken by a live phone the higher id becomes an instruction phone
    if (roleHeldByOthers(1)) {
      if (!iAmLower) to = 3;
    } else if (iAmLower) {
      to = 1;
    }
  }
  if (to === -1) return;
  myRole = to;
  sessionStorage.setItem(ROLE_KEY, String(to));
  shareSetMe('role', to); // still useful: guests seed livePeers from it
  shareSet(myKey, to);    // others read this → conflict gone next frame
}

// every other phone we know about: live presence + guest snapshots
// (guests go stale on leave, presence events never do — union is safest)
function peerIds() {
  const ids = new Set(livePeers);
  for (const g of window.guests || []) if (g && g.id) ids.add(g.id);
  ids.delete(window.shareClientId);
  return ids;
}

// is `role` currently held by ANOTHER phone (published under role_<id>)?
function roleHeldByOthers(role) {
  if (!window.shared) return false;
  for (const id of peerIds()) {
    if (window.shared['role_' + id] === role) return true;
  }
  return false;
}
// guests (quiet mode) are snapshots that go stale, so: seed at welcome from
// phones that report a role (i.e. running this build), then trust live
// join/leave events — those are never suppressed by quiet.
function shareReady() {
  for (const g of guestsWith('role')) livePeers.add(g.id);
}

function shareJoined(id) {
  livePeers.add(id);
}

function shareLeft(id) {
  livePeers.delete(id);
}

// --- pointer input: p5.js 2's unified callbacks ---
// touchStarted/Moved/Ended are no-ops in p5.js 2 and would silently do nothing.
function mousePressed() {
  pressX = mouseX;
  pressY = mouseY;
  downX = mouseX;
  downY = mouseY;

  // solved screen (Step 17): input is ignored — a stray finger can never
  // break a correct arrangement, and there is no way back (no replay, v1)
  if (gamePhase === 'solved') return false;

  // solve screen (Step 15): pick up the tile under the finger — from a
  // slot or from the inventory row
  if (gamePhase === 'solve') {
    const pos = solvePosAt(mouseX, mouseY);
    if (pos >= 0 && posTiles[pos] != null) {
      dragPair = posTiles[pos];
      dragFromPos = pos;
      dragX = mouseX;
      dragY = mouseY;
    }
  }
  return false;
}

function mouseDragged() {
  // solved screen: nothing moves — no tile drag, no panning
  if (gamePhase === 'solved') return false;
  // solve screen: no panning — the grabbed tile follows the finger
  if (gamePhase === 'solve') {
    if (dragPair !== 0) {
      dragX = mouseX;
      dragY = mouseY;
    }
    return false;
  }
  camX -= mouseX - pressX;
  camY -= mouseY - pressY;
  pressX = mouseX;
  pressY = mouseY;
  return false;
}

function mouseReleased() {
  // solved screen (Step 17): taps do nothing at all — no claims, no drops
  if (gamePhase === 'solved') return false;
  if (gamePhase === 'solve') {
    // drop: an empty cell takes the tile, an occupied one swaps, and
    // anywhere else (or a sub-20 px jittery tap) it snaps back
    if (dragPair !== 0) {
      const moved = Math.hypot(mouseX - downX, mouseY - downY);
      const target = solvePosAt(mouseX, mouseY);
      if (moved >= 20 && target >= 0 && target !== dragFromPos) {
        const displaced = posTiles[target];
        posTiles[target] = posTiles[dragFromPos];
        posTiles[dragFromPos] = displaced; // null → the tile simply moves
      }
      dragPair = 0;
      dragFromPos = -1;
    }
    return false;
  }

  const moved = Math.hypot(mouseX - downX, mouseY - downY);
  if (moved < 20) {
    // the button to the solve screen (Step 15) — players only
    if (allFound() && isPlayerRole()) {
      const r = solveButtonRect();
      if (mouseX >= r.x && mouseX <= r.x + r.w && mouseY >= r.y && mouseY <= r.y + r.h) {
        posTiles = defaultSolveLayout(); // always a fresh start — never a restored one
        gamePhase = 'solve';
        dragPair = 0;
        dragFromPos = -1;
        return false;
      }
    }
    // tap vs drag (Step 10): under 20 px is a tap (finger jitter on a
    // phone easily exceeds 10 px), more is a drag, and a drag never claims.
    tryClaim(mouseX, mouseY);
  }
  return false;
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
