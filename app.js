/* ══════════════════════════════════════════════════════════════
   BOURG POINTAGE — V1
   Modèle (comme l'appli JDR avec Ryo) :
   - le MJ publie l'état du village dans Supabase (tables game_state,
     residents, missions, shop_offers, aparte_scripts — voir
     ../supabase/schema.sql) ; state.json reste le REPLI automatique
     si la base est injoignable.
   - le joueur a un état local (localStorage) : Potins, jauges, pointages,
     missions assignées, apartés vus. Chaque pointage est AUSSI journalisé
     dans la table player_inputs et l'état joueur est poussé dans
     player_state : c'est la boucle MJ bidirectionnelle. Hors ligne,
     l'état local fait foi et les écritures attendent dans une file
     locale, retentée à l'ouverture suivante.
   Aucune personnalité d'habitant n'existe dans ce code ni dans les
   données : les traits sont internes au MJ et ne se découvrent qu'en scènes.
   ══════════════════════════════════════════════════════════════ */
"use strict";

/* ── Résolveurs d'images officielles (même principe que l'appli Ryo :
      fichiers officiels PokeAPI/sprites, rien à héberger, toute espèce
      future se résout automatiquement) ─────────────────────────── */
const SPR = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon";
// Sprite « pixel » de village (style suiveur, Gén. III Émeraude — fichiers
// officiels utilisés par les applis JDR existantes). Le résolveur est
// isolé ici : le jour où un miroir stable des sprites overworld HG/SS
// est retenu, seule cette fonction change (voir INFRA.md).
const villageSprite = dex => `${SPR}/versions/generation-iii/emerald/${dex}.png`;
const officialArt   = dex => `${SPR}/other/official-artwork/${dex}.png`;
const OKUBA_ART = "assets/okuba.png"; // artwork officiel d'Okuba (VS, Écarlate/Violet), hébergé localement

const AXES = ["combat", "plante", "eau", "psy"];
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* ── État ─────────────────────────────────────────────────────── */
let MJ = null;      // état publié par le MJ (state.json)
let P  = null;      // état joueur (localStorage)
const LS_KEY = "bourgPointage.joueur.v1";

function defaultPlayer() {
  return {
    potins: MJ.village.startingPotins,
    gauges: { combat: 0, plante: 0, eau: 0, psy: 0 },
    arrivalsPending: 0,
    mjRevision: 0,         // révision des corrections MJ adoptées depuis la base (voir syncPlayerFromMJ)
    _fresh: true,          // état créé par défaut, jamais synchronisé : il adopte l'état de la base dès qu'il existe (voir syncPlayerFromMJ)
    openingSeen: false,
    dayLog: [],            // {date, label, potins}
    meals: [],             // journal des repas du jour : {id, date, label, mode:'curseur'|'photo', portion, cran, satiety, potins, at} — jugés en fin de journée par le MJ (aucun point de jauge immédiat)
    provisional: null,     // score provisoire écrit par le MJ : {gameDate, kcalEst, proteinEst, mealsCount, updatedAt}
    dayResults: null,      // résultats définitifs de la veille écrits par le MJ : {gameDate, plante, combatProteines, note}
    missions: {},          // id -> {status:'encours'|'terminee', team:[ids] (ancien format : assignee seul), startedAt, endsAt, doneAt}
    shopOffset: 0,
    watched: [],           // {scriptId, title, date}
    pendingApartes: [],    // demandes d'aparté en attente du MJ : {id, offerId, firstId, secondId, tier, title, requestedAt}
    readyApartes: [],      // apartés livrés (stock immédiat ou écrits par le MJ) : {id, requestId?, title, firstId, secondId, tier, script, readyAt, watched}
    stamps: {},            // anti-abus : axe -> {date, label} du dernier pointage (Boisson/Effort/Japonais : 1/jour)
    lastGymDate: null,
    createdAt: new Date().toISOString()
  };
}
function save() { localStorage.setItem(LS_KEY, JSON.stringify(P)); scheduleSbSync(); }
function loadPlayer() {
  try { const raw = localStorage.getItem(LS_KEY); if (raw) { P = JSON.parse(raw); if (!P.stamps) P.stamps = {}; if (typeof P.mjRevision !== "number") P.mjRevision = 0; if (!Array.isArray(P.pendingApartes)) P.pendingApartes = []; if (!Array.isArray(P.readyApartes)) P.readyApartes = []; if (!Array.isArray(P.meals)) P.meals = []; return; } } catch (e) {}
  P = defaultPlayer(); save();
}
const residentById = id => MJ.residents.find(r => r.id === id);
/* Frontière de journée de jeu : 04:00 JST (règle du joueur, 2026-12-01).
   La « date de jeu » d'un instant = la date civile de Tokyo MOINS
   4 heures : le 1er déc. à 01:30 JST appartient encore à la journée
   du 30 nov. ; à 04:30, à celle du 1er déc. Tokyo vaut UTC+9, donc la
   date de jeu se lit en décalant l'horloge UTC de +5 h (+9 − 4).
   TOUS les raisonnements en jours passent par todayStr() : verrous
   quotidiens des pointages (stamps), dayLog (entrées et affichages
   « aujourd'hui »), tampon de salle (lastGymDate). Les durées de
   missions, elles, restent en temps réel (horodatages absolus). */
const gameDateOf = ms => new Date(ms + 5 * 3600 * 1000).toISOString().slice(0, 10);
const todayStr = () => gameDateOf(Date.now());
const prevGameDateStr = () => gameDateOf(Date.now() - 86400 * 1000); // journée de jeu précédente

/* ── Supabase : boucle MJ bidirectionnelle ────────────────────────
   Lecture MJ : loadMJState() (plus bas, au démarrage) lit la base
   quand elle est joignable, sinon state.json.
   Écritures joueur : logInput() journalise chaque pointage dans
   player_inputs ; pushPlayerState() pousse l'état joueur dans
   player_state (upsert id='joueur').
   Corrections MJ : syncPlayerFromMJ() adopte au démarrage l'état de
   player_state si son `mjRevision` dépasse la révision locale (le MJ
   incrémente pour appliquer un jugement par procuration).
   DURCISSEMENT (incident du 2026-12-01) : un client « frais »
   (localStorage vide — onglet navigateur au lieu de l'appli
   installée) a écrasé l'état réel en base avec son état par défaut,
   poussé avant que l'adoption n'arrive. Désormais : (1) aucune
   pousse player_state tant que la récupération initiale n'est pas
   terminée (sbBootSyncDone) ; (2) un état local _fresh adopte l'état
   de la base dès qu'il existe (mjRevision >=) ; (3) jamais de pousse
   sous la plus haute révision lue en base pendant la session
   (sbSessionRev).
   Tout échec réseau est silencieux :
   l'état local fait foi, les saisies en attente vivent dans une file
   (localStorage) retentée à chaque save() et à chaque ouverture. */
const SB_CFG = window.APP_CONFIG || {};
const SB_ON = SB_CFG.STATE_SOURCE === "supabase" && !!SB_CFG.SUPABASE_URL && !!SB_CFG.SUPABASE_ANON_KEY;
const SBQ_KEY = "bourgPointage.sbQueue.v1";
let sbQueue = [];
try { sbQueue = JSON.parse(localStorage.getItem(SBQ_KEY) || "[]"); if (!Array.isArray(sbQueue)) sbQueue = []; } catch (e) { sbQueue = []; }
let sbSyncTimer = null;
let sbBootSyncDone = false; // récupération initiale de l'état en base terminée (avant : aucune pousse player_state)
let sbSessionRev = -1;      // plus haute mjRevision lue en base pendant la session (plancher de pousse)

function sbHeaders(extra) {
  return Object.assign({
    apikey: SB_CFG.SUPABASE_ANON_KEY,
    Authorization: "Bearer " + SB_CFG.SUPABASE_ANON_KEY,
    "Content-Type": "application/json"
  }, extra || {});
}
async function sbFetch(path, opts = {}, timeoutMs = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(SB_CFG.SUPABASE_URL + "/rest/v1/" + path,
      Object.assign({}, opts, { signal: ctl.signal, headers: sbHeaders(opts.headers) }));
    if (!res.ok) throw new Error("Supabase HTTP " + res.status);
    return res;
  } finally { clearTimeout(t); }
}
function sbPersistQueue() { try { localStorage.setItem(SBQ_KEY, JSON.stringify(sbQueue)); } catch (e) {} }
function logInput(kind, data) {
  if (!SB_ON) return;
  sbQueue.push({ kind, data: Object.assign({}, data, { at: new Date().toISOString() }) });
  sbPersistQueue();
  flushSbQueue();
}
async function flushSbQueue() {
  if (!SB_ON) return;
  while (sbQueue.length) {
    const item = sbQueue[0];
    try {
      await sbFetch("player_inputs", { method: "POST", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ kind: item.kind, data: item.data }) });
      sbQueue.shift(); sbPersistQueue();
    } catch (e) { return; } // réseau ou base injoignable : on retentera plus tard
  }
}
async function pushPlayerState() {
  if (!SB_ON || !P) return;
  if (!sbBootSyncDone) return; // règle 1 : la récupération initiale prime — sinon un client frais écrase la base avec son état par défaut
  const rev = typeof P.mjRevision === "number" ? P.mjRevision : 0;
  if (rev < sbSessionRev) return; // règle 3 : jamais de pousse sous la révision connue de la base
  try {
    await sbFetch("player_state", { method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "joueur", data: P, updated_at: new Date().toISOString() }) });
    if (rev > sbSessionRev) sbSessionRev = rev;
    if (P._fresh) { delete P._fresh; try { localStorage.setItem(LS_KEY, JSON.stringify(P)); } catch (e) {} }
  } catch (e) { /* l'état local fait foi */ }
}
function scheduleSbSync() {
  if (!SB_ON) return;
  clearTimeout(sbSyncTimer);
  sbSyncTimer = setTimeout(() => { flushSbQueue(); pushPlayerState(); }, 600);
}
/* Sens MJ → joueur : le MJ peut corriger l'état du joueur directement
   dans la base — c'est le cas des jugements par procuration (pointages
   faits en discussion : photo de repas envoyée au MJ, étude JLPT avec
   l'assistant), qui n'ont jamais transité par l'appli. Pour appliquer
   une correction, le MJ écrit l'état corrigé dans player_state en
   INCRÉMENTANT `mjRevision`. Au démarrage, si la révision de la base
   est STRICTEMENT supérieure à la révision locale, l'état de la base
   est adopté tel quel (et persisté en local) ; dans tous les autres
   cas — base injoignable, pas de ligne, révision égale ou inférieure —
   l'état local fait foi, exactement comme avant.
   EXCEPTION (durcissement, incident du 2026-12-01) : un état local
   « frais » (_fresh : créé par défaut dans un contexte sans
   localStorage, jamais synchronisé) adopte l'état de la base dès
   qu'il existe (révision >=) — et aucune pousse n'a lieu avant la
   fin de cette récupération (voir pushPlayerState). */
async function syncPlayerFromMJ() {
  if (!SB_ON || !P) { sbBootSyncDone = true; return; }
  try {
    const res = await sbFetch("player_state?id=eq.joueur&select=data");
    const rows = await res.json();
    if (!rows.length || !rows[0].data) return;
    const remote = rows[0].data;
    const remoteRev = typeof remote.mjRevision === "number" ? remote.mjRevision : 0;
    const localRev = typeof P.mjRevision === "number" ? P.mjRevision : 0;
    if (remoteRev > sbSessionRev) sbSessionRev = remoteRev;
    /* Adoption : révision distante strictement supérieure — OU état
       local « frais » (créé par défaut, jamais synchronisé) avec une
       révision distante au moins égale : un client neuf ne doit
       jamais imposer son état vierge à la base (incident 2026-12-01). */
    if (!(remoteRev > localRev || (P._fresh && remoteRev >= localRev))) return;
    const prevPending = Array.isArray(P.pendingApartes) ? P.pendingApartes : [];
    const prevReady = Array.isArray(P.readyApartes) ? P.readyApartes : [];
    P = remote;
    if (!P.stamps) P.stamps = {};
    if (typeof P.mjRevision !== "number") P.mjRevision = remoteRev;
    if (!Array.isArray(P.pendingApartes)) P.pendingApartes = [];
    if (!Array.isArray(P.readyApartes)) P.readyApartes = [];
    /* Filet « demandes d'aparté » : l'adoption reste intégrale, sauf que
       les demandes locales créées après le dernier état lu par le MJ
       (donc absentes de l'état adopté) sont conservées — à condition
       qu'aucun aparté livré dans l'état adopté ne les satisfasse
       (appariement par requestId/id, sinon par la paire de personnages).
       Symétriquement, un aparté prêt purement local (livraison du stock
       immédiat) absent de l'état adopté est conservé. */
    for (const lp of prevPending) {
      if (P.pendingApartes.some(p => p.id === lp.id)) continue;
      const satisfied = P.readyApartes.some(r => r.requestId === lp.id || r.id === lp.id ||
        (r.firstId && r.secondId && samePair(r.firstId, r.secondId, lp.firstId, lp.secondId)));
      if (!satisfied) P.pendingApartes.push(lp);
    }
    for (const lr of prevReady) {
      if (!P.readyApartes.some(r => r.id === lr.id)) P.readyApartes.push(lr);
    }
    delete P._fresh; // l'état adopté devient l'état de référence, synchronisé
    save(); // persiste l'adoption en local ; la pousse débouncée repart avec la nouvelle révision
  } catch (e) { /* base injoignable : l'état local fait foi */ }
  finally { sbBootSyncDone = true; } // à partir d'ici seulement, les pousses player_state sont autorisées
}
/* Lit l'état MJ depuis Supabase et le réassemble dans la forme exacte
   de state.json (les champs `_ord` du seed sont retirés au passage). */
async function loadMJFromSupabase() {
  const rows = async p => (await sbFetch(p)).json();
  const [gs, residents, missions, offers, scripts] = await Promise.all([
    rows("game_state?id=eq.1&select=data"),
    rows("residents?select=data"),
    rows("missions?select=data"),
    rows("shop_offers?select=data"),
    rows("aparte_scripts?select=id,data")
  ]);
  if (!gs.length || !gs[0].data || !gs[0].data.village) throw new Error("game_state vide");
  const core = gs[0].data;
  const clean = list => list.map(r => { const d = Object.assign({}, r.data); const ord = d._ord || 0; delete d._ord; return { d, ord }; })
                            .sort((a, b) => a.ord - b.ord).map(x => x.d);
  const scriptMap = {};
  for (const row of scripts) scriptMap[row.id] = row.data;
  return {
    version: core.version, publishedAt: core.publishedAt,
    village: core.village, gauges: core.gauges, opening: core.opening,
    residents: clean(residents), missions: clean(missions),
    shop: { offers: clean(offers), rerollCost: core.shopMeta.rerollCost, visibleCount: core.shopMeta.visibleCount },
    scripts: scriptMap
  };
}
async function loadMJState() {
  if (SB_ON) {
    try { return await loadMJFromSupabase(); }
    catch (e) { /* base injoignable ou vide : repli state.json */ }
  }
  try {
    const res = await fetch(window.APP_CONFIG.STATE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } catch (e) { return null; }
}

/* ── Utilitaires ──────────────────────────────────────────────── */
let toastTimer = null;
function toast(msg, ms = 3400) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), ms);
}
function addPotins(n, label) {
  P.potins += n;
  if (label) P.dayLog.push({ date: todayStr(), label, potins: n });
  save(); renderBandeau();
}
function addGauge(axis, pts, label) {
  if (pts <= 0) { save(); return; }
  P.gauges[axis] += pts;
  const seuil = MJ.gauges[axis].seuil;
  if (P.gauges[axis] >= seuil) {
    P.gauges[axis] -= seuil;
    P.arrivalsPending += 1;
    toast(`✨ La jauge ${MJ.gauges[axis].label} est pleine ! Un nouvel habitant approche du village — le MJ annoncera son arrivée.`, 6000);
  }
  if (label) P.dayLog.push({ date: todayStr(), label, potins: 0 });
  save(); renderBandeau();
}

/* Paire de personnages, ordre indifférent (apartés : scripts, demandes, livraisons). */
function samePair(a1, a2, b1, b2) { return (a1 === b1 && a2 === b2) || (a1 === b2 && a2 === b1); }

/* ── Navigation ───────────────────────────────────────────────── */
function showScreen(name) {
  $$(".screen").forEach(s => s.classList.add("hidden"));
  $("#screen-" + name).classList.remove("hidden");
  window.scrollTo({ top: 0 });
  if (name === "village") { renderVillagePanels(); startVillageAnim(); }
  else stopVillageAnim();
  if (name === "saisies") { renderDayLog(); renderSaisieLocks(); renderMealJournal(); renderProvisional(); }
  if (name === "home") renderHome();
}
$$("[data-back]").forEach(b => b.addEventListener("click", () => showScreen(b.dataset.back)));
$("#btn-go-saisies").addEventListener("click", () => showScreen("saisies"));
$("#btn-go-village").addEventListener("click", () => showScreen("village"));
$("#home-banner").addEventListener("click", () => showScreen("village"));

/* ── Bandeau & accueil ────────────────────────────────────────── */
function renderBandeau() {
  $("#bandeau-potins").innerHTML = `${icon("nugget")} ${P.potins} Potins`;
  $("#bandeau-gauges").innerHTML = AXES.map(a => {
    const g = MJ.gauges[a], v = P.gauges[a];
    return `<button type="button" class="mini-gauge mg-${a}" data-gauge="${a}" title="Jauge ${g.label} — toucher pour le détail"><span class="mg-label"><span class="mg-name">${axisIcon(a, "ti-mini")}${g.label}</span><span>${v}/${g.seuil}</span></span><span class="mg-bar"><span class="mg-fill" style="width:${Math.min(100, v / g.seuil * 100)}%"></span></span></button>`;
  }).join("");
}
/* Détail d'une jauge au toucher (modale, fermeture au ✕ ou au toucher
   hors fenêtre — comme la fiche d'habitant du village). Le bandeau est
   re-rendu souvent : l'écouteur est délégué, posé une seule fois. */
$("#bandeau-gauges").addEventListener("click", e => {
  const btn = e.target.closest("[data-gauge]");
  if (btn) openGauge(btn.dataset.gauge);
});
function openGauge(axis) {
  const g = MJ.gauges[axis];
  if (!g) return;
  const v = P.gauges[axis], reste = g.seuil - v;
  const pct = Math.min(100, Math.round(v / g.seuil * 100));
  $("#gauge-content").innerHTML = `
    <div class="gauge-modal">
      <div class="gauge-modal-top">
        ${axisIcon(axis)}
        <div>
          <h4>${g.label}</h4>
          <p class="res-note">L'axe de ${g.lieu} — chaque jauge pleine fait venir un nouvel habitant.</p>
        </div>
      </div>
      <div class="gauge-bar mg-${axis}"><span class="mg-bar"><span class="mg-fill" style="width:${pct}%"></span></span></div>
      <p class="fiche-row"><span class="fiche-label">Progression</span><span><strong>${v}/${g.seuil}</strong> points</span></p>
      <p class="fiche-row"><span class="fiche-label">Avant l'arrivée</span><span>${reste > 1 ? `Plus que <strong>${reste} points</strong>` : `Plus que <strong>1 point</strong> !`}</span></p>
      <p class="gauge-how">Se remplit avec ${AXIS_REAL[axis]}.</p>
      ${P.arrivalsPending ? `<p class="gauge-how">${icon("lucky-egg")} Une arrivée est déjà en attente — le MJ l'annoncera très bientôt !</p>` : ""}
    </div>`;
  $("#gauge-overlay").classList.remove("hidden");
}
function closeGauge() { $("#gauge-overlay").classList.add("hidden"); }
$("#btn-close-gauge").addEventListener("click", closeGauge);
$("#gauge-overlay").addEventListener("click", e => { if (e.target.id === "gauge-overlay") closeGauge(); });

/* Les jauges vivent dans le bandeau (mini-barres des 4 axes) : la
   grande section détaillée « Prochaines arrivées » de l'accueil
   faisait doublon avec lui — supprimée le 2026-12-01 à la demande du
   joueur. Le DÉTAIL de chaque jauge reste accessible AU CLIC sur sa
   mini-jauge : une modale (même esprit que la fiche Pokémon du
   village) affiche progression, points restants avant l'arrivée et
   comment la jauge se remplit. */
/* Icônes de types officielles : sprite SVG défini dans index.html
   (pastille ronde colorée + pictogramme blanc, comme la planche des jeux). */
const axisIcon = (a, cls = "") => `<svg class="type-icon ${cls}" aria-hidden="true"><use href="#type-${a}"/></svg>`;
/* Icônes PIXEL ART de l'interface (demande du joueur, 2026-12-01 :
   aucune icône « qui ressemble à un emoji ») — sprites d'objets
   officiels des jeux (PokeAPI/sprites, dossier items : nugget,
   lucky-egg, miracle-seed, soda-pop, protein, moon-stone, sun-stone,
   heart-scale, town-map, poke-ball) + icônes dessinées dans le même
   style DS (assets/icons/, générées par work/gen-icons.py). Les
   emojis restants vivent dans les TEXTES (toasts, contenus de
   scènes, vignettes de missions venues des données MJ), pas dans
   les pictogrammes de l'interface. */
const icon = n => `<img class="pix-icon" src="assets/icons/${n}.png" alt="" aria-hidden="true">`;
const iconXL = n => `<img class="pix-icon-xl" src="assets/icons/${n}.png" alt="" aria-hidden="true">`;
/* « Comment ça se remplit » par axe (ancien texte des cartes détaillées). */
const AXIS_REAL = {
  combat: "ton sport et tes protéines",
  plante: "tes repas équilibrés",
  eau: "tes boissons non sucrées",
  psy: "ton japonais"
};
function renderHome() {
  $("#home-opening-cta").classList.toggle("hidden", P.openingSeen);
  renderAparteAlert();
  renderDayResults();
  const enCours = Object.values(P.missions).filter(m => m.status === "encours").length;
  const today = P.dayLog.filter(l => l.date === todayStr()).length;
  const closest = AXES.map(a => ({ a, reste: MJ.gauges[a].seuil - P.gauges[a] })).sort((x, y) => x.reste - y.reste)[0];
  $("#home-etat").innerHTML = `
    <h3>${icon("clipboard")} L'état du village, en un coup d'œil</h3>
    <ul>
      <li>${icon("house")} ${MJ.residents.length} habitants présents · ${icon("nugget")} ${P.potins} Potins</li>
      <li>${icon("check")} ${today} pointage(s) aujourd'hui · ${icon("clipboard")} ${enCours} mission(s) en cours</li>
      <li>${icon("curtains")} ${MJ.shop.offers.length} apartés proposés à la boutique · ${icon("heart-scale")} ${P.watched.length} souvenir(s)</li>
      ${P.pendingApartes.length ? `<li>${icon("hourglass")} ${P.pendingApartes.length} demande(s) d'aparté chez le MJ — la scène s'écrit de son côté…</li>` : ""}
      ${P.arrivalsPending ? `<li class="alert">${icon("lucky-egg")} ${P.arrivalsPending} arrivée en attente d'annonce par le MJ !</li>` : ""}
      <li>${icon("miracle-seed")} Prochaine arrivée la plus proche : axe ${MJ.gauges[closest.a].label} (plus que ${closest.reste} point(s))</li>
    </ul>`;
}
/* Carte d'annonce de l'accueil : un aparté livré et pas encore regardé
   attend le joueur. Le bouton joue la scène directement (lecteur VN) ;
   une fois lue jusqu'au bout, la carte disparaît (renderHome est
   rappelé à la fin de la lecture). */
function renderAparteAlert() {
  const card = $("#home-aparte-card");
  if (!card || !P) return;
  const prets = (P.readyApartes || []).filter(r => !r.watched);
  if (!prets.length) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  const r0 = prets[0];
  const duo = [residentById(r0.firstId)?.name, residentById(r0.secondId)?.name].filter(Boolean).join(" & ");
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("curtains")}</span>
    <span class="aa-text"><strong>${prets.length > 1 ? `${prets.length} apartés t'attendent` : "Un aparté t'attend"}</strong><small>« ${r0.title} »${duo ? ` — ${duo}` : ""}</small></span>
    <button class="action-btn aa-btn" data-ready-play="${r0.id}">Regarder</button>`;
  card.classList.remove("hidden");
  card.querySelector("[data-ready-play]").addEventListener("click", () => playReadyAparte(r0.id));
}

/* Carte « Résultats d'hier » de l'accueil : points DÉFINITIFS de la
   journée close, écrits par le MJ dans P.dayResults à la clôture
   (jugement de fin de journée sur l'ensemble des repas). Visible
   uniquement pendant la journée de jeu qui suit celle du jugement
   (gameDate = journée précédente) ; remplacée au jugement suivant. */
function renderDayResults() {
  const card = $("#home-results-card");
  if (!card || !P) return;
  const r = P.dayResults;
  if (!r || r.gameDate !== prevGameDateStr()) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("sun-stone")}</span>
    <span class="aa-text"><strong>Résultats d'hier</strong><small>${icon("miracle-seed")} Plante +${r.plante} · ${icon("protein")} Protéines (Combat) +${r.combatProteines}${r.note ? ` — « ${r.note} »` : ""}</small></span>`;
  card.classList.remove("hidden");
}

/* ═══════════════ SAISIES ═══════════════ */
const PORTIONS = ["", "Frugal", "Léger", "Repas normal", "Copieux", "Festin"];
let selSatiety = null, selEffort = null, selFeeling = null, selConfidence = null;

$("#portion-slider").addEventListener("input", e => { $("#portion-name").textContent = PORTIONS[+e.target.value]; });
function chipSelect(containerSel, attr, cb) {
  $$(containerSel + " .chip").forEach(ch => ch.addEventListener("click", () => {
    $$(containerSel + " .chip").forEach(c => c.classList.remove("selected"));
    ch.classList.add("selected"); cb(ch.dataset[attr]);
  }));
}
chipSelect("#satiety-row", "satiety", v => selSatiety = v);
chipSelect("#feeling-row", "feeling", v => selFeeling = v);
chipSelect("#confidence-row", "confidence", v => selConfidence = v);

/* ── Anti-abus : Boisson, Effort et Japonais = UN pointage par jour ──
   Le pointage du jour (y compris via « Aucun ») verrouille la carte
   jusqu'au lendemain : plaque « POINTÉ » + valeur choisie affichée,
   contrôles désactivés. Réouverture automatique le lendemain, par la
   date. La carte Repas n'est PAS concernée (plusieurs repas par jour). */
function axisStamp(axis) {
  const s = P.stamps && P.stamps[axis];
  return s && s.date === todayStr() ? s : null;
}
function stampAxis(axis, label) { P.stamps[axis] = { date: todayStr(), label }; save(); }
const SAISIE_LOCKS = [
  { axis: "eau",    card: "#card-eau",    plaque: "#stamp-plaque-eau" },
  { axis: "combat", card: "#card-combat", plaque: "#stamp-plaque-combat" },
  { axis: "psy",    card: "#card-psy",    plaque: "#stamp-plaque-psy" }
];
function renderSaisieLocks() {
  if (!P) return;
  for (const cfg of SAISIE_LOCKS) {
    const card = $(cfg.card), plaque = $(cfg.plaque);
    if (!card || !plaque) continue;
    const s = axisStamp(cfg.axis);
    card.classList.toggle("locked", !!s);
    plaque.classList.toggle("hidden", !s);
    if (s) plaque.textContent = `POINTÉ — ${s.label} · la carte rouvre demain`;
    card.querySelectorAll("button").forEach(b => {
      if (!s && b.id === "btn-effort") { b.disabled = !selEffort; return; }
      b.disabled = !!s;
    });
  }
  // les boutons « Aucun » gardent la trace visuelle s'ils ont servi au pointage
  const c = axisStamp("combat"), j = axisStamp("psy");
  $("#btn-effort-none").classList.toggle("pointed", !!(c && c.label.indexOf("Aucun") === 0));
  $("#btn-study-none").classList.toggle("pointed", !!(j && j.label.indexOf("Aucun") === 0));
}

/* ── Repas : journal du jour + jugement de fin de journée ──
   (refonte demandée par le joueur, 2026-12-01) Les repas/snacks de
   la journée s'ACCUMULENT dans P.meals (journal visible ci-dessous,
   modifiable/supprimable tant que la journée n'est pas close) et
   n'attribuent AUCUN point de jauge immédiat : le calcul Plante (et
   les protéines Combat des photos) se fait sur l'ENSEMBLE de la
   journée, jugé par le MJ en fin de journée — résultats le lendemain
   (carte « Résultats d'hier »). Seuls les Potins de saisie restent
   immédiats. Le MJ suit le journal via player_inputs : « repas »
   (ajout), « repas_modif » (portion corrigée), « repas_retrait »
   (entrée supprimée, ses Potins de saisie sont repris). */
let mealSeq = 0, editingMealId = null;
function mealLabel(m) {
  return m.mode === "photo"
    ? "Photo de repas (envoyée au MJ)"
    : `Repas — ${m.portion.toLowerCase()}${m.satiety ? ", " + m.satiety.toLowerCase() : ""}`;
}
function addMeal(entry) {
  entry.id = "m" + Date.now().toString(36) + (mealSeq++);
  entry.date = todayStr();
  entry.at = new Date().toISOString();
  entry.label = mealLabel(entry);
  P.meals.push(entry);
  addPotins(entry.potins, null); // Potins de saisie : immédiats, eux
  logInput("repas", { mealId: entry.id, mode: entry.mode, portion: entry.portion || null, satiety: entry.satiety || null, potins: entry.potins });
  save(); renderDayLog(); renderMealJournal();
}
function deleteMeal(id) {
  const i = P.meals.findIndex(m => m.id === id && m.date === todayStr());
  if (i < 0) return; // journée close ou entrée inconnue : rien à retirer
  const [m] = P.meals.splice(i, 1);
  if (editingMealId === id) editingMealId = null;
  if (m.potins) P.potins = Math.max(0, P.potins - m.potins);
  logInput("repas_retrait", { mealId: id });
  save(); renderBandeau(); renderDayLog(); renderMealJournal();
  toast("🗑️ Entrée retirée du journal du jour — le jugement de ce soir n'en tiendra pas compte.");
}
function editMealPortion(id, cran) {
  const m = P.meals.find(x => x.id === id && x.date === todayStr());
  if (!m || m.mode !== "curseur") return;
  m.cran = cran; m.portion = PORTIONS[cran]; m.label = mealLabel(m);
  editingMealId = null;
  logInput("repas_modif", { mealId: id, portion: m.portion });
  save(); renderMealJournal();
}
function renderMealJournal() {
  const el = $("#meal-journal");
  if (!el || !P) return;
  const items = P.meals.filter(m => m.date === todayStr());
  el.innerHTML = items.length ? items.map(m => `
    <li class="meal-row">
      <span class="meal-label">${m.label}</span>
      <span class="meal-actions">
        ${m.potins ? `<span class="dl-potins">+${m.potins} ${icon("nugget")}</span>` : ""}
        ${m.mode === "curseur" ? `<button class="meal-btn" data-meal-edit="${m.id}" title="Corriger la portion">✎</button>` : ""}
        <button class="meal-btn" data-meal-del="${m.id}" title="Retirer cette entrée">✕</button>
      </span>
      ${editingMealId === m.id ? `<span class="meal-edit-row">${[1, 2, 3, 4, 5].map(c => `<button class="meal-portion${c === m.cran ? " selected" : ""}" data-meal-portion="${m.id}:${c}">${PORTIONS[c]}</button>`).join("")}</span>` : ""}
    </li>`).join("")
    : `<li class="day-log-empty">Aucun repas noté pour l'instant aujourd'hui.</li>`;
}
$("#meal-journal").addEventListener("click", e => {
  const del = e.target.closest("[data-meal-del]");
  if (del) { deleteMeal(del.dataset.mealDel); return; }
  const ed = e.target.closest("[data-meal-edit]");
  if (ed) { editingMealId = editingMealId === ed.dataset.mealEdit ? null : ed.dataset.mealEdit; renderMealJournal(); return; }
  const po = e.target.closest("[data-meal-portion]");
  if (po) { const [id, cran] = po.dataset.mealPortion.split(":"); editMealPortion(id, +cran); }
});

/* ── Score provisoire (estimations du MJ en cours de journée) ──
   Le MJ écrit P.provisional au fil des repas (player_state) :
   {gameDate, kcalEst, proteinEst, mealsCount, updatedAt}. L'appli
   affiche les calories cumulées vs la cible, la bande Plante
   provisoire correspondante et les protéines — toujours étiqueté
   provisoire : le jugement définitif tombe le lendemain matin.
   Provisional absent ou d'une autre journée de jeu → état neutre. */
const KCAL_TARGET = 2400;
function planteBand(kcal) {
  const ecart = Math.abs(kcal - KCAL_TARGET) / KCAL_TARGET;
  return ecart <= .10 ? 5 : ecart <= .20 ? 3 : ecart <= .30 ? 1 : 0;
}
function renderProvisional() {
  const el = $("#provisional-body");
  if (!el || !P) return;
  const pv = P.provisional;
  if (!pv || pv.gameDate !== todayStr()) {
    el.innerHTML = `<p class="card-note">Aucun repas pointé pour l'instant — le MJ estimera ta journée au fil de tes repas.</p>`;
    return;
  }
  el.innerHTML = `
    <p class="prov-line">${icon("flame")} Calories estimées : <strong>${pv.kcalEst} / ${KCAL_TARGET} kcal</strong> <span class="prov-sub">(${pv.mealsCount} repas pris en compte)</span></p>
    <p class="prov-line">${icon("miracle-seed")} Bande Plante provisoire : <strong>${planteBand(pv.kcalEst)} point(s)</strong> <span class="prov-sub">(±10 % → 5 · ±20 % → 3 · ±30 % → 1 · au-delà → 0)</span></p>
    <p class="prov-line">${icon("protein")} Protéines estimées : <strong>${pv.proteinEst} g</strong></p>
    <p class="card-note prov-note">Score provisoire — jugement définitif demain matin.</p>`;
}

$("#btn-meal-slider").addEventListener("click", () => {
  const cran = +$("#portion-slider").value;
  addMeal({ mode: "curseur", portion: PORTIONS[cran], cran, satiety: selSatiety, potins: 2 });
  toast("🍽️ Repas noté au journal du jour. Le score sera jugé ce soir sur l'ensemble de la journée — résultat demain matin.");
});
$("#meal-photo").addEventListener("change", e => {
  if (!e.target.files || !e.target.files.length) return;
  addMeal({ mode: "photo", portion: null, cran: null, satiety: null, potins: 3 });
  toast("📷 Photo reçue ! Elle rejoint le journal du jour : le MJ l'estimera pour le score provisoire, puis pour le jugement de fin de journée.");
  e.target.value = "";
});
/* Boisson : DEUX boutons seulement (simplification demandée par le
   joueur, 2026-12-01, qui remplace l'ancienne grille détaillée).
   « Boisson non sucrée » = le pointage à points habituel (+1 Eau).
   « Écart — boisson sucrée » = 0 point d'affinité, AUCUN message
   culpabilisant, mais le pointage du jour est consommé exactement
   comme l'autre et le Potin de saisie est crédité (déclarer un
   écart compte). Le log player_inputs distingue les deux cas sans
   ambiguïté pour le jugement MJ : data.drink (libellé complet) +
   data.sweet (booléen) + data.eau (1 ou 0). */
$$("#drink-grid .drink-btn").forEach(b => b.addEventListener("click", () => {
  if (axisStamp("eau")) return; // déjà pointé aujourd'hui : carte verrouillée
  const sweet = b.dataset.sweet === "1";
  if (!sweet) addGauge("eau", 1, `Boisson : ${b.dataset.drink}`);
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: b.dataset.drink, potins: 1 });
  logInput("boisson", { drink: b.dataset.drink, sweet, eau: sweet ? 0 : 1, potins: 1 });
  stampAxis("eau", b.dataset.drink);
  save(); renderDayLog(); renderSaisieLocks();
  toast(sweet ? "🧃 Écart noté par Okuba — 0 point Eau, aucun commentaire. Déclarer un écart compte aussi." : "💧 Boisson non sucrée — +1 point Eau. La source te remercie.");
}));
$$("#effort-row .effort-btn").forEach(b => b.addEventListener("click", () => {
  $$("#effort-row .effort-btn").forEach(x => x.classList.remove("selected"));
  b.classList.add("selected"); selEffort = +b.dataset.effort;
  $("#btn-effort").disabled = false;
}));
$("#btn-effort").addEventListener("click", () => {
  if (!selEffort || axisStamp("combat")) return;
  let pts = selEffort + ((selFeeling === "Dur" || selFeeling === "Épuisant") ? 1 : 0);
  const label = `Effort ${["", "léger", "moyen", "gros"][selEffort]}${selFeeling ? " (" + selFeeling.toLowerCase() + ")" : ""}`;
  addGauge("combat", pts, `Effort (${["", "léger", "moyen", "gros"][selEffort]}${selFeeling ? ", ressenti " + selFeeling.toLowerCase() : ""})`);
  addPotins(3, null); P.dayLog.push({ date: todayStr(), label: "Pointage d'effort", potins: 3 });
  logInput("effort", { niveau: selEffort, ressenti: selFeeling, points: pts, potins: 3 });
  stampAxis("combat", label);
  save(); renderDayLog(); renderSaisieLocks();
  toast("💪 Effort tamponné. Machoc hoche la tête depuis le dojo.");
});
$("#btn-effort-none").addEventListener("click", () => {
  if (axisStamp("combat")) return; // consomme le pointage du jour, comme les autres
  stampAxis("combat", "Aucun effort");
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: "Effort : aucun aujourd'hui", potins: 1 });
  logInput("effort", { aucun: true, potins: 1 });
  save(); renderDayLog(); renderSaisieLocks();
  toast("🚶 Aucun effort aujourd'hui — pointé par Okuba. Le repos fait partie de l'entraînement.");
});
$("#btn-gym").addEventListener("click", () => {
  if (axisStamp("combat")) return; // l'effort du jour est déjà pointé
  if (P.lastGymDate === todayStr()) { toast("🏋️ Séance déjà tamponnée aujourd'hui. Okuba a rangé le tampon de la salle."); return; }
  P.lastGymDate = todayStr();
  addGauge("combat", 3, "Séance à la salle");
  addPotins(100, null); P.dayLog.push({ date: todayStr(), label: "Séance à la salle", potins: 100 });
  logInput("salle", { combat: 3, potins: 100 });
  stampAxis("combat", "Séance à la salle");
  save(); renderDayLog(); renderSaisieLocks();
  toast("🏋️ +100 Potins ! La plus grosse prime du village. La Boutique à Apartés t'attend…", 5000);
});
$("#btn-study").addEventListener("click", () => {
  if (axisStamp("psy")) return; // déjà pointé aujourd'hui : carte verrouillée
  const label = `Étude JLPT${selConfidence ? " (" + selConfidence.toLowerCase() + ")" : ""}`;
  addGauge("psy", 2, label);
  addPotins(2, null); P.dayLog.push({ date: todayStr(), label: "Pointage d'étude", potins: 2 });
  logInput("etude", { confidence: selConfidence, psy: 2, potins: 2 });
  stampAxis("psy", label);
  save(); renderDayLog(); renderSaisieLocks();
  toast("📚 Étude tamponnée. Tarsal a rangé un livre de plus à la bibliothèque.");
});
$("#btn-study-none").addEventListener("click", () => {
  if (axisStamp("psy")) return; // consomme le pointage du jour, comme les autres
  stampAxis("psy", "Aucun");
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: "Japonais : aucun aujourd'hui", potins: 1 });
  logInput("etude", { aucun: true, potins: 1 });
  save(); renderDayLog(); renderSaisieLocks();
  toast("📚 Pas de japonais aujourd'hui — pointé. Tarsal garde la bibliothèque au chaud pour demain.");
});
function renderDayLog() {
  const items = P.dayLog.filter(l => l.date === todayStr());
  $("#day-log").innerHTML = items.length
    ? items.map(l => `<li><span>${l.label}</span>${l.potins ? `<span class="dl-potins">+${l.potins} ${icon("nugget")}</span>` : ""}</li>`).join("")
    : `<li class="day-log-empty">Aucun pointage pour l'instant aujourd'hui — la pointeuse est patiente.</li>`;
}

/* ═══════════════ VILLAGE (canvas vertical défilant, balades) ═══════════════ */
// Carte : GRAND RECTANGLE VERTICAL 1:4 — grille 24×96 tuiles de 30 px
// (canvas 720×2880), découvert en scrollant la vue Village. Les lieux
// s'étagent le long d'une rue principale nord→sud. Le décor est une
// illustration pixel art composée en 4 sections raccordées
// (assets/village-bg-tall.png, aucun Pokémon dedans). Les bâtiments
// ci-dessous portent les pastilles de nom dessinées sur le décor ;
// trois d'entre eux sont AUSSI cliquables (voir CLICK_ZONES plus
// bas) : Maison Commune, Boutique et Pointeuse.
const TILE = 30, COLS = 24, ROWS = 96;
const BUILDINGS = [
  { id: "maisonCommune", nom: "Maison Commune", x: 0.6, y: 0.6, w: 8.6, h: 5.4, action: "missions" },
  { id: "dojo",          nom: "Dojo",           x: 0.4, y: 13.0, w: 9.0, h: 9.6, action: "saisie-combat" },
  { id: "bibliotheque",  nom: "Bibliothèque",   x: 15.2, y: 13.4, w: 8.4, h: 7.0, action: "saisie-psy" },
  { id: "moulin",        nom: "Chantier du moulin", x: 0.2, y: 31.4, w: 8.4, h: 9.2, action: "chantier" },
  { id: "boutique",      nom: "Boutique à Apartés", x: 16.0, y: 28.6, w: 7.4, h: 6.4, action: "boutique" },
  { id: "jardins",       nom: "Jardins",        x: 1.2, y: 51.5, w: 8.6, h: 17.5, action: "saisie-plante" },
  { id: "maisonJoueur",  nom: "Maison du joueur (chantier)", x: 13.2, y: 55.6, w: 9.0, h: 7.6, action: "chantier" },
  { id: "source",        nom: "La Source",      x: 13.8, y: 76.4, w: 8.6, h: 13.0, action: "saisie-eau" }
];
const POINTEUSE = { x: 10.9, y: 32.6, w: 2.2, h: 4.2 };
/* ── Bâtiments cliquables de la scène (demande du joueur, 2026-12-01 :
   retour aux bâtiments cliquables, le village vertical étant devenu
   assez grand pour des zones tactiles confortables — cela annule le
   choix du 2026-11-30 où seuls les Pokémon l'étaient). Trois lieux
   seulement : Maison Commune → vue Missions, Boutique → vue Boutique,
   Pointeuse → vue des saisies (mêmes actions que les chips-lieux, qui
   restent en place). Zone tactile = rectangle du lieu élargi d'une
   tuile de marge de chaque côté, borné au canvas. Les autres
   bâtiments (Dojo, Bibliothèque, moulin, Jardins, maisons, Source)
   restent un décor non cliquable. En cas de toucher, les Pokémon en
   balade gardent la priorité (ils sont dessinés par-dessus). ── */
const CLICK_PAD = 1; // tuiles de marge autour du lieu
function zoneRect(r) {
  return {
    x0: Math.max(0, (r.x - CLICK_PAD) * TILE),
    y0: Math.max(0, (r.y - CLICK_PAD) * TILE),
    x1: Math.min(COLS * TILE, (r.x + r.w + CLICK_PAD) * TILE),
    y1: Math.min(ROWS * TILE, (r.y + r.h + CLICK_PAD) * TILE)
  };
}
const CLICK_ZONES = [
  ...BUILDINGS.filter(b => b.id === "maisonCommune" || b.id === "boutique")
    .map(b => ({ lieu: b, rect: zoneRect(b) })),
  { lieu: { id: "pointeuse", nom: "Pointeuse", action: "saisies" }, rect: zoneRect(POINTEUSE) }
];
let zoneFlash = null; // { rect, until } — surlignage doré bref au toucher
function zoneAt(px, py) {
  return CLICK_ZONES.find(z => px >= z.rect.x0 && px <= z.rect.x1 && py >= z.rect.y0 && py <= z.rect.y1) || null;
}
// Points de balade : le long de la rue principale et ses abords, du
// nord (Maison Commune) au sud (la Source).
const WAYPOINTS = [
  [12, 8], [5, 14], [19, 14], [12, 20],
  [12, 31], [6, 38], [18, 38], [12, 44],
  [12, 56], [5, 63], [19, 63], [12, 69],
  [12, 80], [6, 87], [18, 87], [12, 92]
];
// Taille d'affichage des Pokémon dans la scène : 132 px canvas, soit
// ~67 px à l'écran sur mobile — on distingue enfin qui est qui.
const VILLAGE_SPRITE = 132;
function walkerGeom(w) {
  const cx = w.x * TILE + TILE / 2, cy = w.y * TILE + TILE / 2; // les « pieds » du Pokémon
  return { cx, cy, x0: cx - VILLAGE_SPRITE / 2 - 6, x1: cx + VILLAGE_SPRITE / 2 + 6, y0: cy - VILLAGE_SPRITE + 2, y1: cy + 46 };
}
let walkers = [], villageRAF = null;
const villageBg = new Image();
villageBg.src = "assets/village-bg-tall.png";

function initWalkers() {
  walkers = MJ.residents.filter(r => residentStatus(r.id) === "resident").map((r, i) => {
    const wp = WAYPOINTS[i % WAYPOINTS.length];
    return { id: r.id, dex: r.dex, name: r.name, x: wp[0], y: wp[1], tx: wp[0], ty: wp[1], wait: Math.random() * 200, img: null };
  });
  walkers.forEach(w => { const im = new Image(); im.crossOrigin = "anonymous"; im.src = villageSprite(w.dex); w.img = im; });
}
function residentStatus(id) {
  const m = Object.entries(P.missions).find(([, v]) => v.status === "encours" && missionTeam(v).includes(id));
  return m ? "mission" : "resident";
}
/* Équipe d'une mission, quel que soit le format d'état : nouveau
   format `team: [ids]` ; ancien format `assignee: id` (missions
   lancées avant les missions d'équipe) lu comme une équipe d'un seul
   Pokémon. Le nouveau format écrit AUSSI `assignee` (= premier membre)
   pour les lecteurs restés sur l'ancien schéma. */
function missionTeam(st) {
  if (!st) return [];
  if (Array.isArray(st.team) && st.team.length) return st.team;
  return st.assignee ? [st.assignee] : [];
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawNamePill(ctx, cx, y, text) {
  ctx.font = "bold 17px 'Segoe UI', sans-serif";
  const w = ctx.measureText(text).width + 24;
  ctx.fillStyle = "rgba(24,32,52,.82)";
  roundRectPath(ctx, cx - w / 2, y, w, 26, 13); ctx.fill();
  ctx.strokeStyle = "rgba(233,206,122,.75)"; ctx.lineWidth = 1.5;
  roundRectPath(ctx, cx - w / 2, y, w, 26, 13); ctx.stroke();
  ctx.fillStyle = "#FAF5E9"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, cx, y + 13.5);
  ctx.textBaseline = "alphabetic";
}
function drawVillage() {
  const cv = $("#village-canvas"); if (!cv) return;
  const ctx = cv.getContext("2d");
  // fond : l'illustration pixel art du village (repli : herbe unie)
  if (villageBg.complete && villageBg.naturalWidth) ctx.drawImage(villageBg, 0, 0, COLS * TILE, ROWS * TILE);
  else { ctx.fillStyle = "#79A85B"; ctx.fillRect(0, 0, COLS * TILE, ROWS * TILE); }
  // pastilles de nom des lieux (décoratives, dessinées pour tous les
  // lieux, cliquables ou non)
  for (const b of BUILDINGS) {
    const px = b.x * TILE, py = b.y * TILE, pw = b.w * TILE, ph = b.h * TILE;
    drawNamePill(ctx, px + pw / 2, py + ph - 21, b.nom);
  }
  const px = POINTEUSE.x * TILE, py = POINTEUSE.y * TILE;
  drawNamePill(ctx, px + POINTEUSE.w * TILE / 2, py + POINTEUSE.h * TILE - 21, "Pointeuse");
  // retour visuel au toucher d'un bâtiment cliquable : surlignage
  // doré bref sur toute la zone tactile (posé par le pointerdown)
  if (zoneFlash && performance.now() < zoneFlash.until) {
    const r = zoneFlash.rect;
    ctx.fillStyle = "rgba(233,206,122,.22)";
    roundRectPath(ctx, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 18); ctx.fill();
    ctx.strokeStyle = "rgba(233,206,122,.9)"; ctx.lineWidth = 4;
    roundRectPath(ctx, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 18); ctx.stroke();
  } else zoneFlash = null;
  // habitants en balade (sprites officiels GRAND FORMAT, par-dessus
  // le décor) + étiquette de nom lisible d'un coup d'œil
  const now = performance.now();
  for (const w of walkers) {
    const g = walkerGeom(w);
    const bob = Math.sin(now / 180 + w.x) * 3;
    if (w.img && w.img.complete && w.img.naturalWidth) ctx.drawImage(w.img, g.cx - VILLAGE_SPRITE / 2, g.cy - VILLAGE_SPRITE + 12 + bob, VILLAGE_SPRITE, VILLAGE_SPRITE);
    ctx.font = "bold 21px 'Segoe UI', sans-serif";
    const label = w.name, lw = ctx.measureText(label).width + 22;
    ctx.fillStyle = "rgba(24,32,52,.78)";
    roundRectPath(ctx, g.cx - lw / 2, g.cy + 12, lw, 30, 15); ctx.fill();
    ctx.strokeStyle = "rgba(233,206,122,.8)"; ctx.lineWidth = 1.5;
    roundRectPath(ctx, g.cx - lw / 2, g.cy + 12, lw, 30, 15); ctx.stroke();
    ctx.fillStyle = "#FAF5E9"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, g.cx, g.cy + 27);
    ctx.textBaseline = "alphabetic";
  }
}
function stepWalkers() {
  for (const w of walkers) {
    if (w.wait > 0) { w.wait--; continue; }
    const dx = w.tx - w.x, dy = w.ty - w.y, d = Math.hypot(dx, dy);
    if (d < .08) { const wp = WAYPOINTS[Math.floor(Math.random() * WAYPOINTS.length)]; w.tx = wp[0]; w.ty = wp[1]; w.wait = 120 + Math.random() * 300; }
    else { w.x += dx / d * .032; w.y += dy / d * .032; }
  }
}
function startVillageAnim() {
  initWalkers();
  const loop = () => { stepWalkers(); drawVillage(); villageRAF = requestAnimationFrame(loop); };
  if (!villageRAF) loop();
}
function stopVillageAnim() { if (villageRAF) cancelAnimationFrame(villageRAF); villageRAF = null; }
/* Conversion coordonnées client → coordonnées canvas (720×2880). */
function canvasPoint(cx, cy) {
  const cv = $("#village-canvas"), r = cv.getBoundingClientRect();
  return { px: (cx - r.left) / r.width * COLS * TILE, py: (cy - r.top) / r.height * ROWS * TILE };
}
/* Hit-test des Pokémon en balade : la zone couvre le sprite (grand
   format) et son étiquette de nom ; en cas de chevauchement, le
   Pokémon le plus proche du point touché gagne. Les Pokémon ont la
   priorité sur les zones de bâtiments (dessinés par-dessus). */
function walkerAt(cx, cy) {
  const { px, py } = canvasPoint(cx, cy);
  let best = null, bestD = Infinity;
  for (const w of walkers) {
    const g = walkerGeom(w);
    if (px >= g.x0 && px <= g.x1 && py >= g.y0 && py <= g.y1) {
      const d = Math.hypot(px - g.cx, py - (g.cy - VILLAGE_SPRITE / 2));
      if (d < bestD) { bestD = d; best = w; }
    }
  }
  return best;
}
/* ── Fiche d'habitant (modale, même contenu que la fiche du Registre) ── */
function openFiche(id) {
  const r = residentById(id);
  if (!r) return;
  const st = residentStatus(r.id);
  $("#fiche-content").innerHTML = `
    <div class="fiche-modal">
      <div class="fiche-modal-top">
        <img class="fiche-sprite" src="${villageSprite(r.dex)}" alt="${r.name}">
        <div>
          <h4>${r.name}</h4>
          <span class="status-pill ${st === "mission" ? "mission" : ""}">${st === "mission" ? "En mission" : "Au village"}</span>
          <p class="res-note">${r.arrivedNote}</p>
        </div>
      </div>
      <p class="fiche-row"><span class="fiche-label">N°</span><span>${String(r.dex).padStart(3, "0")}</span></p>
      <p class="fiche-row"><span class="fiche-label">Espèce</span><span>${r.species}</span></p>
      <p class="fiche-row"><span class="fiche-label">Type</span><span>${axisIcon(r.axis, "ti-sm")} ${MJ.gauges[r.axis].label} · ${MJ.gauges[r.axis].lieu}</span></p>
      <p class="fiche-row"><span class="fiche-label">Compétence</span><span><strong>${r.skill}</strong> <span class="skill-dots">${"●".repeat(r.skillLevel)}${"○".repeat(3 - r.skillLevel)}</span> niv. ${r.skillLevel}/3</span></p>
    </div>`;
  $("#fiche-overlay").classList.remove("hidden");
}
function closeFiche() { $("#fiche-overlay").classList.add("hidden"); }
$("#btn-close-fiche").addEventListener("click", closeFiche);
$("#fiche-overlay").addEventListener("click", e => { if (e.target.id === "fiche-overlay") closeFiche(); });
function lieuAction(b) {
  if (!b) return;
  switch (b.action) {
    case "saisies": showScreen("saisies"); break;
    case "missions": openMissions(); break;
    case "boutique": showScreen("village"); switchVTab("boutique"); break;
    case "saisie-combat": showScreen("saisies"); setTimeout(() => $("#card-combat").scrollIntoView({ behavior: "smooth", block: "center" }), 60); break;
    case "saisie-plante": showScreen("saisies"); setTimeout(() => $("#card-plante").scrollIntoView({ behavior: "smooth", block: "center" }), 60); break;
    case "saisie-eau": showScreen("saisies"); setTimeout(() => $("#card-eau").scrollIntoView({ behavior: "smooth", block: "center" }), 60); break;
    case "saisie-psy": showScreen("saisies"); setTimeout(() => $("#card-psy").scrollIntoView({ behavior: "smooth", block: "center" }), 60); break;
    case "chantier": toast(`🔨 ${b.nom} : ce lieu n'est pas encore construit. Son chantier passera par le tableau des missions.`); break;
  }
}
document.addEventListener("DOMContentLoaded", () => {
  const cv = $("#village-canvas");
  // toucher (pointerdown) : surlignage bref de la zone du bâtiment
  cv.addEventListener("pointerdown", e => {
    if (walkerAt(e.clientX, e.clientY)) return; // un Pokémon : pas de zone dessous
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    const z = zoneAt(px, py);
    if (z) zoneFlash = { rect: z.rect, until: performance.now() + 450 };
  });
  cv.addEventListener("click", e => {
    const w = walkerAt(e.clientX, e.clientY);
    if (w) { openFiche(w.id); return; }
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    const z = zoneAt(px, py);
    if (z) lieuAction(z.lieu);
  });
  cv.addEventListener("mousemove", e => {
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    cv.style.cursor = (walkerAt(e.clientX, e.clientY) || zoneAt(px, py)) ? "pointer" : "default";
  });
  $$("#lieux-chips .lieu-chip").forEach(ch => ch.addEventListener("click", () => {
    const b = ch.dataset.lieu === "pointeuse" ? { action: "saisies" } : BUILDINGS.find(x => x.id === ch.dataset.lieu);
    lieuAction(b);
  }));
});

/* ── Onglets du village ───────────────────────────────────────── */
function switchVTab(name) {
  $$(".vtab").forEach(t => t.classList.toggle("active", t.dataset.vtab === name));
  ["registre", "absents", "boutique", "souvenirs"].forEach(n => $("#vpanel-" + n).classList.toggle("hidden", n !== name));
  if (name === "boutique") renderShop();
  if (name === "souvenirs") renderSouvenirs();
  if (name === "registre" || name === "absents") renderVillagePanels();
}
$$(".vtab").forEach(t => t.addEventListener("click", () => switchVTab(t.dataset.vtab)));
function renderVillagePanels() { renderRegistre(); renderAbsents(); }
function renderRegistre() {
  $("#vpanel-registre").innerHTML = `
    <div class="reg-head">${icon("book")} <strong>Registre du Village</strong> — ${MJ.residents.length} espèce(s) rencontrée(s) sur le périmètre Gén. 1–4 (493). Le Registre garde la trace de tous les habitants, pour toujours.</div>
    ${MJ.residents.map(r => {
      const st = residentStatus(r.id);
      return `<div class="resident-card">
        <img class="res-sprite" src="${villageSprite(r.dex)}" alt="${r.name}">
        <div class="fiche-body">
          <h4>${r.name} <span class="status-pill ${st === "mission" ? "mission" : ""}">${st === "mission" ? "En mission" : "Au village"}</span></h4>
          <p class="fiche-row"><span class="fiche-label">N°</span><span>${String(r.dex).padStart(3, "0")}</span></p>
          <p class="fiche-row"><span class="fiche-label">Espèce</span><span>${r.species}</span></p>
          <p class="fiche-row"><span class="fiche-label">Type</span><span>${axisIcon(r.axis, "ti-sm")} ${MJ.gauges[r.axis].label} · ${MJ.gauges[r.axis].lieu}</span></p>
          <p class="fiche-row"><span class="fiche-label">Compétence</span><span><strong>${r.skill}</strong> <span class="skill-dots">${"●".repeat(r.skillLevel)}${"○".repeat(3 - r.skillLevel)}</span> niv. ${r.skillLevel}/3</span></p>
          <p class="res-note">${r.arrivedNote}</p>
        </div></div>`;
    }).join("")}`;
}
function renderAbsents() {
  const enMission = MJ.residents.filter(r => residentStatus(r.id) === "mission");
  $("#vpanel-absents").innerHTML = `
    <div class="reg-head">${icon("house")} <strong>Absents</strong> — les habitants en mission, à la Réserve ou en attente de retour. Personne n'est jamais perdu.</div>
    ${enMission.length ? enMission.map(r => `<div class="resident-card"><img class="res-sprite" src="${villageSprite(r.dex)}" alt="${r.name}"><div><h4>${r.name}</h4><p class="res-meta">En mission pour le village — retour prévu très bientôt.</p></div></div>`).join("") : `<p class="empty-note">Aucun absent pour le moment : tout le monde est au village.</p>`}`;
}

/* ═══════════════ MISSIONS (3 catégories) ═══════════════ */
/* Durées RÉELLES et horodatées : la durée annoncée (durationMinutes
   de state.json) est la durée vraie — une mission de 3 h dure 3 vraies
   heures. Début et fin sont stockés en horodatages dans l'état local :
   fermer/rouvrir l'appli conserve le temps restant exact, et la
   mission ne se termine ni avant ni après son heure de fin. */
/* MISSIONS D'ÉQUIPE (demande du joueur, 2026-12-01 ; Bible §11bis) :
   chaque mission annonce une taille d'équipe requise (`teamSize`,
   défaut 1) et parfois une COMBINAISON de compétences à couvrir
   (`requiredSkills` : objet { compétence: nombre }, ex.
   { "Bâtisseur": 2, "Médiateur": 1 } — la forme liste ["Bâtisseur"]
   reste lue comme 1 de chaque). La somme des comptes ne dépasse
   jamais teamSize ; les places restantes sont libres. Le lancement
   est impossible tant que l'équipe est incomplète ou que la
   combinaison n'est pas entièrement couverte. AUCUN verrouillage
   vague : tout blocage est une exigence concrète et chiffrée
   affichée sur la carte (le Grand Chantier, par ex., exige 6 Pokémon
   alors que le village de départ n'en compte que 4 — il se débloque
   en grandissant). La durée, elle, reste FIXE : c'est la durée
   annoncée, quelle que soit l'équipe (modèle en vigueur —
   l'adéquation joue sur le récit, pas sur l'horloge). Un Pokémon en
   mission est indisponible, comme avant ; les missions lancées au
   format ancien (assignee unique) sont lues comme des équipes d'un
   seul et menées à terme telles quelles. */
const missionDurationMs = m => (m.durationMinutes || 180) * 60000;
const missionTeamSize = m => Math.max(1, m.teamSize || 1);
/* Combinaison requise normalisée : { compétence: nombre }. */
function missionReqCombo(m) {
  const rs = m && m.requiredSkills;
  if (!rs) return {};
  if (Array.isArray(rs)) { const o = {}; for (const sk of rs) o[sk] = (o[sk] || 0) + 1; return o; }
  return rs;
}
function skillCounts(teamIds) {
  const c = {};
  for (const id of teamIds) { const r = residentById(id); if (r && r.skill) c[r.skill] = (c[r.skill] || 0) + 1; }
  return c;
}
const skillsCoveredBy = (m, teamIds) => {
  const c = skillCounts(teamIds);
  return Object.entries(missionReqCombo(m)).every(([sk, n]) => (c[sk] || 0) >= n);
};
const teamNames = ids => ids.map(id => residentById(id)).filter(Boolean).map(r => r.name).join(", ");
/* Durée affichée : toujours la durée exacte ; le libellé ne la double
   que s'il dit autre chose (« Quelques heures (3 h) », « 3 jours »). */
function dureeMission(m) {
  const exact = fmtDurationExact(m.durationMinutes || 180);
  return m.durationLabel && m.durationLabel !== exact ? `${m.durationLabel} (${exact})` : exact;
}
/* Sélection d'équipe en cours de composition, par mission (non
   persistée : c'est un brouillon d'écran, l'état ne naît qu'au
   lancement). */
const assignSel = {};
function fmtDurationExact(min) {
  if (min >= 1440) { const j = Math.round(min / 1440); return j + (j > 1 ? " jours" : " jour"); }
  if (min >= 60) { const h = Math.floor(min / 60), r = min % 60; return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`; }
  return `${min} min`;
}
function fmtRemaining(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  if (d > 0) return `${d} j ${h} h ${String(m).padStart(2, "0")} min restantes`;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min restantes`;
  if (m > 0) return `${m} min ${String(sec).padStart(2, "0")} s restantes`;
  return `${sec} s restantes`;
}
function openMissions() { renderMissions(); $("#missions-overlay").classList.remove("hidden"); }
$("#btn-missions").addEventListener("click", openMissions);
$("#btn-close-missions").addEventListener("click", () => $("#missions-overlay").classList.add("hidden"));
$("#missions-overlay").addEventListener("click", e => { if (e.target.id === "missions-overlay") $("#missions-overlay").classList.add("hidden"); });

function missionState(m) { return P.missions[m.id] || { status: "dispo" }; }
function renderMissions() {
  const cats = { dispo: [], encours: [], terminee: [] };
  for (const m of MJ.missions) cats[missionState(m).status === "dispo" ? "dispo" : missionState(m).status].push(m);
  const dispoActives = MJ.missions.filter(m => missionState(m).status === "dispo").length;
  $("#missions-badge").textContent = dispoActives || "";
  const card = m => {
    const st = missionState(m);
    const reco = MJ.residents.filter(r => r.skill === m.suggestedSkill);
    const libres = MJ.residents.filter(r => residentStatus(r.id) === "resident");
    if (st.status === "encours") {
      const team = missionTeam(st);
      return `<div class="mission-card">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${m.title}</h4>
      <p class="mission-obj">${m.desc}</p>
      <p class="mission-meta"><span>${icon("town-map")} ${m.lieu}</span><span>${icon("clock")} ${dureeMission(m)}</span><span class="reward">+${m.rewardPotins} ${icon("nugget")}</span></p>
      <p class="mission-status">${icon("hammer")} En cours : ${teamNames(team)} ${team.length > 1 ? "sont" : "est"} sur le coup. <span class="mission-countdown" data-ends-at="${st.endsAt}">${icon("hourglass")} ${fmtRemaining(st.endsAt - Date.now())}</span></p></div></div>`;
    }
    if (st.status === "terminee") return `<div class="mission-card">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${icon("check")} ${m.title}</h4>
      <p class="mission-obj">${m.desc}</p>
      <p class="mission-done-note">Terminée le ${st.doneAt ? new Date(st.doneAt).toLocaleDateString("fr-FR") : ""} par ${teamNames(missionTeam(st))} · +${m.rewardPotins} ${icon("nugget")} versés</p></div></div>`;
    const size = missionTeamSize(m);
    const sel = (assignSel[m.id] || []).filter(id => libres.some(r => r.id === id));
    const manqueHabitants = size - MJ.residents.length;
    return `<div class="mission-card">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${m.title}</h4>
      <p class="mission-obj"><strong>Objectif :</strong> ${m.desc}</p>
      <p class="mission-meta"><span>${icon("town-map")} ${m.lieu}</span><span>${icon("clock")} Durée estimée : ${dureeMission(m)}</span><span class="reward">Récompense : +${m.rewardPotins} ${icon("nugget")}</span></p>
      ${reco.length ? `<div class="reco-row">Recommandé : ${reco.map(r => `<img src="${villageSprite(r.dex)}" alt="${r.name}">${r.name}`).join("")} <span class="reco-tag">${m.suggestedSkill}</span></div>` : ""}
      <div class="assign-row" data-assign-for="${m.id}">
        ${libres.map(r => `<button class="assign-chip${sel.includes(r.id) ? " selected" : ""}" data-mission="${m.id}" data-resident="${r.id}"><img src="${villageSprite(r.dex)}" alt="">${r.name}</button>`).join("") || `<span class="empty-note">Aucun habitant disponible.</span>`}
      </div>
      <div class="team-row">
        <span class="team-count" data-team-count="${m.id}">${icon("team")} Équipe : ${sel.length}/${size}</span>
        ${Object.keys(missionReqCombo(m)).map(sk => `<span class="req-skill" data-req-skill="${sk}" data-mission="${m.id}"></span>`).join("")}
        ${manqueHabitants > 0 ? `<span class="team-block">Équipe requise : ${size} Pokémon (village : ${MJ.residents.length}) — encore ${manqueHabitants} habitant${manqueHabitants > 1 ? "s" : ""} nécessaire${manqueHabitants > 1 ? "s" : ""}</span>` : ""}
      </div>
      <button class="assign-btn" data-assign-btn="${m.id}" disabled>Assigner et lancer la mission</button>
      </div></div>`;
  };
  $("#missions-list").innerHTML = `
    <h4 class="mission-cat">${icon("poke-ball")} Disponibles <span class="count">(${cats.dispo.length})</span></h4>
    ${cats.dispo.map(card).join("") || `<p class="empty-note">Rien de disponible — le MJ renouvellera le tableau.</p>`}
    <h4 class="mission-cat">${icon("hammer")} En cours <span class="count">(${cats.encours.length})</span></h4>
    ${cats.encours.map(card).join("") || `<p class="empty-note">Aucune mission en cours.</p>`}
    <h4 class="mission-cat">${icon("check")} Terminées <span class="count">(${cats.terminee.length})</span></h4>
    ${cats.terminee.map(card).join("") || `<p class="empty-note">Aucune mission terminée pour l'instant.</p>`}`;
  // sélection d'équipe (multi-clic jusqu'à la taille requise)
  $$("#missions-list .assign-chip").forEach(ch => ch.addEventListener("click", () => {
    const mid = ch.dataset.mission, rid = ch.dataset.resident;
    const m = MJ.missions.find(x => x.id === mid);
    const size = missionTeamSize(m);
    const sel = assignSel[mid] = assignSel[mid] || [];
    if (sel.includes(rid)) assignSel[mid] = sel.filter(id => id !== rid);
    else if (sel.length < size) sel.push(rid);
    else { toast(`👥 Équipe déjà complète pour cette mission (${size} Pokémon) — retire quelqu'un pour changer.`); return; }
    refreshAssignUI(mid);
  }));
  $$("#missions-list .assign-btn").forEach(b => b.addEventListener("click", () => {
    const mid = b.dataset.assignBtn;
    const m = MJ.missions.find(x => x.id === mid);
    const team = (assignSel[mid] || []).filter(id => residentStatus(id) === "resident");
    if (!m || team.length !== missionTeamSize(m) || !skillsCoveredBy(m, team)) return;
    const now = Date.now(); // un seul « maintenant » : fin − début = durée annoncée, à la ms près
    P.missions[mid] = { status: "encours", team: [...team], assignee: team[0], startedAt: now, endsAt: now + missionDurationMs(m) };
    logInput("assignation", { mission: mid, resident: team[0], residents: [...team], endsAt: P.missions[mid].endsAt });
    delete assignSel[mid];
    save(); renderMissions(); renderVillagePanels(); initWalkers();
    toast(`🔨 ${teamNames(team)} part${team.length > 1 ? "ent" : ""} en mission pour ${fmtDurationExact(m.durationMinutes || 180)}. Jamais d'échec à Bourg Pointage : seule la durée varie.`);
  }));
  for (const m of cats.dispo) refreshAssignUI(m.id);
}
/* Met à jour, sans re-render, l'état d'assignation d'une carte :
   sélection des chips, compteur « Équipe : x/y », état compté de la
   combinaison requise (« ✓ Bâtisseur 1/1 », « ✗ Médiateur 0/1 ») et
   activation du bouton de lancement (équipe complète ET combinaison
   entièrement couverte). */
function refreshAssignUI(mid) {
  const m = MJ.missions.find(x => x.id === mid);
  if (!m) return;
  const size = missionTeamSize(m);
  const libresIds = MJ.residents.filter(r => residentStatus(r.id) === "resident").map(r => r.id);
  const sel = assignSel[mid] = (assignSel[mid] || []).filter(id => libresIds.includes(id));
  $$(`#missions-list .assign-chip[data-mission="${mid}"]`).forEach(ch => {
    const on = sel.includes(ch.dataset.resident);
    ch.classList.toggle("selected", on);
    ch.classList.toggle("chip-off", !on && sel.length >= size);
  });
  const cnt = $(`#missions-list [data-team-count="${mid}"]`);
  if (cnt) cnt.innerHTML = `${icon("team")} Équipe : ${sel.length}/${size}`;
  let allCovered = true;
  const combo = missionReqCombo(m);
  const counts = skillCounts(sel);
  $$(`#missions-list [data-req-skill][data-mission="${mid}"]`).forEach(sp => {
    const sk = sp.dataset.reqSkill;
    const need = combo[sk] || 0, have = Math.min(counts[sk] || 0, need);
    if ((counts[sk] || 0) >= need) { sp.className = "req-skill ok"; sp.textContent = `✓ ${sk} ${have}/${need}`; }
    else { sp.className = "req-skill miss"; sp.textContent = `✗ ${sk} ${have}/${need}`; allCovered = false; }
  });
  const btn = $(`#missions-list [data-assign-btn="${mid}"]`);
  if (btn) btn.disabled = !(sel.length === size && allCovered);
}
/* Compte à rebours exact des missions en cours, rafraîchi chaque
   seconde sans re-render complet (aucune sélection n'est perdue). */
setInterval(() => {
  $$(".mission-countdown").forEach(el => {
    const left = +el.dataset.endsAt - Date.now();
    el.innerHTML = left > 0 ? `${icon("hourglass")} ${fmtRemaining(left)}` : `${icon("hourglass")} retour imminent…`;
  });
}, 1000);
setInterval(() => {
  let changed = false;
  for (const [mid, st] of Object.entries(P.missions)) {
    if (st.status === "encours" && Date.now() >= st.endsAt) {
      st.status = "terminee"; st.doneAt = new Date().toISOString(); changed = true;
      const m = MJ.missions.find(x => x.id === mid);
      if (m) { const team = missionTeam(st); P.potins += m.rewardPotins; toast(`✅ Mission terminée : « ${m.title} » — +${m.rewardPotins} 🪙 ! ${teamNames(team)} rentre${team.length > 1 ? "nt" : ""} au village.`, 5200); }
    }
  }
  if (changed) { save(); renderBandeau(); if (!$("#missions-overlay").classList.contains("hidden")) renderMissions(); renderVillagePanels(); initWalkers(); }
}, 2000);

/* ═══════════════ BOUTIQUE À APARTÉS — MODE « DEMANDE » ═══════════════
   Décidé par le joueur le 2026-12-01 : le choix du second Pokémon doit
   être LIBRE. Le MJ propose le premier personnage (l'offre) ; le joueur
   choisit le second parmi TOUS les résidents et paie à la demande :
   - si une scène de ce duo est déjà écrite (stock : les scripts publiés
     par le MJ dans aparte_scripts), elle est livrée IMMÉDIATEMENT dans
     les « apartés prêts » — aucune demande n'est envoyée au MJ (seul
     l'achat est journalisé, comme avant, avec instant: true) ;
   - sinon, la demande part dans player_inputs (kind aparte_request) et
     reste affichée en « Demandes en cours » ; le MJ écrit la scène de
     son côté et la dépose dans player_state (readyApartes, mjRevision
     incrémenté) — l'appli l'affiche à l'ouverture suivante et le MJ
     prévient le joueur dans le fil.
   Une scène déjà dans l'album de souvenirs se relit gratuitement,
   comme avant. Les prix restent les paliers de l'offre (15/25/35/45). */
let shopSelection = {}; // offerId -> partnerId choisi
function visibleOffers() {
  const pool = MJ.shop.offers, n = MJ.shop.visibleCount, out = [];
  for (let i = 0; i < Math.min(n, pool.length); i++) out.push(pool[(P.shopOffset + i) % pool.length]);
  return out;
}
/* Stock immédiat : cherche une scène déjà écrite pour ce duo.
   Les scripts publiés identifient leurs personnages par `pair`
   (deux ids de résidents, ordre indifférent). Si le script lié à
   l'offre correspond au duo, c'est lui qui est livré ; sinon le
   premier script publié dont la paire correspond (ordre des clés). */
function stockScriptFor(offer, partnerId) {
  const firstId = offer.imposed;
  const matches = Object.entries(MJ.scripts).filter(([, sc]) => sc && Array.isArray(sc.pair) && samePair(sc.pair[0], sc.pair[1], firstId, partnerId));
  if (!matches.length) return null;
  const own = matches.find(([id]) => id === offer.scriptId);
  const [scriptId, script] = own || matches[0];
  return { scriptId, script };
}
/* État d'un duo (offre + partenaire choisi), du plus « disponible »
   au plus « à écrire » : pret (livré, non vu) > vu (souvenirs) >
   encours (demande déjà envoyée) > stock (scène écrite, livrable
   tout de suite) > demande (le MJ devra écrire la scène). */
function aparteStateFor(offer, partnerId) {
  const firstId = offer.imposed;
  const ready = (P.readyApartes || []).find(r => r.firstId && r.secondId && samePair(r.firstId, r.secondId, firstId, partnerId));
  if (ready && !ready.watched) return { etat: "pret", ready };
  const stock = stockScriptFor(offer, partnerId);
  if (stock && P.watched.some(w => w.scriptId === stock.scriptId)) return { etat: "vu", action: () => playAparte(stock.scriptId) };
  if (ready && ready.watched) return { etat: "vu", action: () => playReadyAparte(ready.id) };
  if ((P.pendingApartes || []).some(p => p.offerId === offer.id && p.secondId === partnerId)) return { etat: "encours" };
  if (stock) return { etat: "stock", stock };
  return { etat: "demande" };
}
function duoNames(firstId, secondId) {
  return [residentById(firstId)?.name, residentById(secondId)?.name].filter(Boolean).join(" & ");
}
function renderShop() {
  renderShopReady();
  renderShopPending();
  $("#shop-list").innerHTML = visibleOffers().map(o => {
    const imp = residentById(o.imposed);
    const partners = MJ.residents.filter(r => r.id !== o.imposed); // TOUS les résidents actuels : choix libre
    const sel = shopSelection[o.id] && partners.some(r => r.id === shopSelection[o.id]) ? shopSelection[o.id] : partners[0]?.id;
    shopSelection[o.id] = sel;
    const st = aparteStateFor(o, sel);
    const badge = {
      pret: `<span class="scene-badge ready">${icon("curtains")} Prêt à regarder — il t'attend ci-dessus</span>`,
      vu: `<span class="scene-badge ready">${icon("heart-scale")} Déjà dans tes souvenirs — relecture gratuite</span>`,
      encours: `<span class="scene-badge pending">${icon("hourglass")} Demande déjà envoyée — le MJ écrit la scène</span>`,
      stock: `<span class="scene-badge ready">${icon("curtains")} Scène déjà écrite — livraison immédiate</span>`,
      demande: `<span class="scene-badge pending">${icon("book")} Sur demande — le MJ écrira ce duo de son côté</span>`
    }[st.etat];
    const bouton = {
      pret: `<button class="buy-btn" data-request="${o.id}">${icon("curtains")} Regarder cet aparté</button>`,
      vu: `<button class="buy-btn replay" data-request="${o.id}">↻ Rejouer cet aparté (déjà dans tes souvenirs)</button>`,
      encours: `<button class="buy-btn" data-request="${o.id}">${icon("hourglass")} Demande en cours…</button>`,
      stock: `<button class="buy-btn" data-request="${o.id}">Demander cet aparté — ${o.price} Potins ${icon("curtains")}</button>`,
      demande: `<button class="buy-btn" data-request="${o.id}">Demander cet aparté — ${o.price} Potins</button>`
    }[st.etat];
    return `<div class="aparte-card">
      <h4>« ${o.title} »</h4>
      <div class="aparte-imposed">
        <img src="${officialArt(imp.dex)}" alt="${imp.name}">
        <span><strong>${imp.name}</strong><br><small>proposé par le MJ — choisis LIBREMENT son partenaire de scène :</small></span>
        <span class="aparte-price">${o.price} ${icon("nugget")}</span>
      </div>
      <div class="partner-row">
        ${partners.map(r => `<button class="partner-chip ${r.id === sel ? "selected" : ""}" data-offer="${o.id}" data-partner="${r.id}"><img src="${villageSprite(r.dex)}" alt="">${r.name}</button>`).join("")}
      </div>
      ${badge}
      ${bouton}
    </div>`;
  }).join("");
  $$("#shop-list .partner-chip").forEach(ch => ch.addEventListener("click", () => { shopSelection[ch.dataset.offer] = ch.dataset.partner; renderShop(); }));
  $$("#shop-list .buy-btn").forEach(b => b.addEventListener("click", () => requestAparte(b.dataset.request)));
}
/* Sections « prêts » et « en cours » de la boutique. */
function renderShopReady() {
  const box = $("#shop-ready"); if (!box) return;
  const prets = P.readyApartes || [];
  box.innerHTML = prets.length ? `
    <h4 class="shop-section-title">${icon("curtains")} Apartés prêts à regarder</h4>
    ${prets.map(r => `<div class="aparte-card ready-card">
      <h4>« ${r.title} »</h4>
      <p class="res-meta">${duoNames(r.firstId, r.secondId)} · ${r.watched ? "déjà regardé — il reste relisible ici et dans tes souvenirs" : "livré par le MJ, il t'attendait !"}</p>
      <button class="buy-btn ${r.watched ? "replay" : ""}" data-ready-play="${r.id}">${r.watched ? "↻ Rejouer" : `${icon("curtains")} Regarder`}</button>
    </div>`).join("")}` : "";
  box.querySelectorAll("[data-ready-play]").forEach(b => b.addEventListener("click", () => playReadyAparte(b.dataset.readyPlay)));
}
function renderShopPending() {
  const box = $("#shop-pending"); if (!box) return;
  const demandes = P.pendingApartes || [];
  box.innerHTML = demandes.length ? `
    <h4 class="shop-section-title">${icon("hourglass")} Demandes en cours</h4>
    ${demandes.map(p => `<div class="aparte-card pending-card">
      <h4>« ${p.title} »</h4>
      <p class="res-meta">${duoNames(p.firstId, p.secondId)} · ${p.tier} ${icon("nugget")} payés · demandée le ${new Date(p.requestedAt).toLocaleDateString("fr-FR")}</p>
      <span class="scene-badge pending">${icon("book")} Le MJ écrit la scène de son côté — tu seras prévenu quand elle sera prête</span>
    </div>`).join("")}` : "";
}
/* Le cœur du mode demande : débit immédiat, puis livraison immédiate
   (stock) ou envoi de la demande au MJ (aparte_request). */
function requestAparte(offerId) {
  const o = MJ.shop.offers.find(x => x.id === offerId);
  const partner = shopSelection[offerId];
  // Jamais de clic sans réaction (retour du joueur, 2026-12-01) :
  // chaque issue de ce gestionnaire affiche un message visible.
  if (!o) { toast("⚠️ Cette offre n'est plus à la boutique — Okuba la remettra peut-être plus tard."); return; }
  if (!partner) { toast("👆 Choisis d'abord le partenaire de scène : touche un Pokémon dans la rangée de cet aparté."); return; }
  const st = aparteStateFor(o, partner);
  if (st.etat === "vu") { st.action(); return; }
  if (st.etat === "pret") { playReadyAparte(st.ready.id); return; }
  if (st.etat === "encours") { toast("⏳ Cette demande est déjà chez le MJ — encore un peu de patience."); return; }
  if (P.potins < o.price) { toast(`🪙 Il te manque ${o.price - P.potins} Potins. Les missions et la salle sont tes amies…`); return; }
  P.potins -= o.price; // débit immédiat, comme un achat
  if (st.etat === "stock") {
    const sc = st.stock.script;
    P.readyApartes.push({
      id: "stock-" + st.stock.scriptId,
      title: sc.title, firstId: o.imposed, secondId: partner, tier: o.price,
      script: { title: sc.title, pair: [...sc.pair], lines: sc.lines },
      readyAt: new Date().toISOString(), watched: false, fromStock: true
    });
    // Pas de aparte_request : rien à écrire pour le MJ. L'achat est
    // journalisé comme avant (instant: true = livraison immédiate).
    logInput("achat_aparte", { offer: offerId, scriptId: st.stock.scriptId, partner, price: o.price, instant: true });
    save(); renderBandeau(); renderShop(); renderHome();
    toast("🎬 Livré tout de suite : cette scène était déjà écrite ! Elle t'attend dans les apartés prêts de la boutique.", 5000);
    return;
  }
  const req = {
    id: "req-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    offerId, firstId: o.imposed, secondId: partner, tier: o.price, title: o.title,
    requestedAt: new Date().toISOString()
  };
  P.pendingApartes.push(req);
  logInput("aparte_request", { firstId: req.firstId, secondId: req.secondId, tier: req.tier, title: req.title, requestedAt: req.requestedAt });
  save(); renderBandeau(); renderShop(); renderHome();
  toast("🎭 Demande transmise à Okuba ! Le MJ écrira la scène de son côté, à son rythme — tu seras prévenu quand elle sera prête.", 5200);
}
$("#btn-reroll").addEventListener("click", () => {
  const cost = MJ.shop.rerollCost;
  if (P.potins < cost) { toast("🪙 Pas assez de Potins pour relancer la sélection."); return; }
  P.potins -= cost; P.shopOffset = (P.shopOffset + 2) % MJ.shop.offers.length;
  save(); renderBandeau(); renderShop();
  toast("🔀 Nouvelle sélection à la boutique. Okuba n'a rien vu, évidemment.");
});
function renderSouvenirs() {
  $("#vpanel-souvenirs").innerHTML = `
    <div class="reg-head">${icon("heart-scale")} <strong>Album de souvenirs</strong> — les apartés que tu as vécus restent ici, à revoir quand tu veux.</div>
    ${P.watched.length ? P.watched.map(w => `<div class="aparte-card"><h4>« ${w.title} »</h4><p class="res-meta">Vu le ${new Date(w.date).toLocaleDateString("fr-FR")}</p><button class="buy-btn replay" data-replay="${w.scriptId}">↻ Rejouer</button></div>`).join("") : `<p class="empty-note">Aucun souvenir pour l'instant. La Boutique à Apartés est ouverte, juste à côté.</p>`}`;
  $$("#vpanel-souvenirs [data-replay]").forEach(b => b.addEventListener("click", () => replayAparte(b.dataset.replay)));
}
/* Relecture depuis l'album : les souvenirs pointent soit un script
   publié par le MJ (MJ.scripts), soit un aparté livré (readyApartes,
   dont l'id sert de scriptId dans P.watched). */
function replayAparte(id) {
  if (MJ.scripts[id]) playAparte(id);
  else playReadyAparte(id);
}

/* ═══════════════ LECTEURS VISUAL NOVEL ═══════════════ */
function makePlayer(prefix, onEnd) {
  let lines = [], idx = 0, sides = {}, shown = { left: null, right: null };
  const artL = $("#" + prefix + "-art-left"), artR = $("#" + prefix + "-art-right");
  function speakerArt(sp) {
    if (sp === "narrateur") return null;
    if (sp === "okuba") return { src: OKUBA_ART, name: "Okuba" };
    const r = residentById(sp);
    return r ? { src: officialArt(r.dex), name: r.name } : null;
  }
  function show() {
    const line = lines[idx];
    if (!line) { end(); return; }
    const info = speakerArt(line.speaker);
    $("#" + prefix + "-name").textContent = line.speaker === "narrateur" ? "· · ·" : (info ? info.name : line.speaker);
    $("#" + prefix + "-text").textContent = line.text;
    // Le locuteur prend son côté, net ; le personnage de l'autre côté
    // reste visible en retrait — y compris pendant les lignes du
    // narrateur (les deux restent alors en retrait).
    if (info) shown[sides[line.speaker]] = line.speaker;
    for (const [el, side] of [[artL, "left"], [artR, "right"]]) {
      const sp = shown[side];
      if (!sp) { el.classList.add("hidden"); continue; }
      const a = speakerArt(sp);
      if (el.dataset.speaker !== sp) { el.src = a.src; el.dataset.speaker = sp; }
      el.classList.remove("hidden");
      el.classList.toggle("dim", sp !== line.speaker);
    }
  }
  function end() { $("#" + (prefix === "vn" ? "vn" : "aparte") + "-overlay").classList.add("hidden"); if (onEnd) onEnd(); }
  return {
    play(newLines, pairSides) {
      lines = newLines; idx = 0; shown = { left: null, right: null };
      sides = { ...(pairSides || {}) };
      // attribution auto des côtés : premier locuteur non-narrateur à gauche, deuxième à droite
      for (const l of lines) if (l.speaker !== "narrateur" && !sides[l.speaker]) {
        sides[l.speaker] = Object.values(sides).includes("left") ? "right" : "left";
      }
      artL.dataset.speaker = ""; artR.dataset.speaker = "";
      artL.removeAttribute("src"); artR.removeAttribute("src");
      $("#" + (prefix === "vn" ? "vn" : "aparte") + "-overlay").classList.remove("hidden");
      show();
    },
    next() { idx++; show(); }
  };
}
const vnPlayer = makePlayer("vn", () => { if (!P.openingSeen) { P.openingSeen = true; save(); } renderHome(); });
$("#vn-box").addEventListener("click", () => vnPlayer.next());
$("#vn-skip").addEventListener("click", () => { $("#vn-overlay").classList.add("hidden"); if (!P.openingSeen) { P.openingSeen = true; save(); } renderHome(); });
function playOpening() { vnPlayer.play(MJ.opening, { okuba: "right" }); }
$("#btn-opening").addEventListener("click", playOpening);
$("#btn-replay-opening").addEventListener("click", playOpening);

/* Lecture en cours : { kind: "mj", scriptId } pour un script publié,
   { kind: "ready", id } pour un aparté livré (stock ou écrit par le MJ).
   La lecture COMPLÈTE (onEnd du lecteur) marque l'aparté comme vu et
   l'ajoute à l'album de souvenirs ; fermer avant la fin ne marque rien. */
let currentPlay = null;
const apPlayer = makePlayer("ap", () => {
  if (currentPlay && currentPlay.kind === "mj" && !P.watched.some(w => w.scriptId === currentPlay.scriptId)) {
    P.watched.push({ scriptId: currentPlay.scriptId, title: MJ.scripts[currentPlay.scriptId].title, date: new Date().toISOString() });
    save(); toast("💭 Aparté ajouté à ton album de souvenirs.");
  }
  if (currentPlay && currentPlay.kind === "ready") {
    const entry = (P.readyApartes || []).find(r => r.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title, date: new Date().toISOString() });
      }
      save(); renderHome(); renderShop(); // la carte d'accueil « Un aparté t'attend » disparaît
      toast("💭 Aparté ajouté à ton album de souvenirs.");
    }
  }
  currentPlay = null;
});
function playScriptObject(sc, fallbackTitle) {
  const sides = {}; if (Array.isArray(sc.pair)) { sides[sc.pair[0]] = "left"; sides[sc.pair[1]] = "right"; }
  // carte de titre du plateau (première « ligne »)
  const lines = [{ speaker: "narrateur", text: `Aparté — « ${sc.title || fallbackTitle} »` }, ...sc.lines];
  apPlayer.play(lines, sides);
}
function playAparte(scriptId) {
  const sc = MJ.scripts[scriptId];
  if (!sc) return;
  currentPlay = { kind: "mj", scriptId };
  playScriptObject(sc);
}
function playReadyAparte(id) {
  const entry = (P.readyApartes || []).find(r => r.id === id);
  if (!entry || !entry.script) return;
  currentPlay = { kind: "ready", id };
  playScriptObject(entry.script, entry.title);
}
$("#ap-box").addEventListener("click", () => apPlayer.next());
$("#ap-close").addEventListener("click", () => { $("#aparte-overlay").classList.add("hidden"); currentPlay = null; });

/* ═══════════════ DÉMARRAGE ═══════════════ */
async function boot() {
  MJ = await loadMJState(); // Supabase d'abord, repli automatique sur state.json
  if (!MJ) {
    document.body.innerHTML = `<div style="color:#FAF5E9;padding:30px;font-family:sans-serif"><h1>Bourg Pointage</h1><p>Impossible de charger l'état du village (ni Supabase, ni state.json). L'appli doit être servie en HTTP (serveur local ou GitHub Pages), pas ouverte en fichier local.</p></div>`;
    return;
  }
  loadPlayer();
  await syncPlayerFromMJ(); // correction MJ éventuelle (mjRevision) : avant tout rendu, et avant la pousse initiale qui sinon l'écraserait
  renderBandeau(); renderHome(); renderDayLog();
  showScreen("home");
  if (!P.openingSeen) setTimeout(() => toast("🎬 Bienvenue ! Commence par la scène d'ouverture : Okuba t'attend devant la pointeuse."), 400);
  // Boucle MJ : retenter les écritures en attente et pousser l'état joueur.
  flushSbQueue(); pushPlayerState();
}
boot();
