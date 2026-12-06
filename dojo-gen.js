/* ════════════════════════════════════════════════════════════════════
   BOURG POINTAGE — Aventure du Dojo : GÉNÉRATEUR DE PLANS + VÉRIFICATEUR
   JS pur, sans DOM : utilisable dans le navigateur (window.DojoGen)
   et sous Node (module.exports) pour les tests unitaires.

   Règles implémentées (spec-aventure-dojo.md) :
   - Grilles 5×5, 5×5, 6×6, 6×6, 7×7, 7×7, 8×8 pour les dojos 1 à 7.
   - Côtés à deux états (ouvert / mur) ; connexité complète vérifiée.
   - Densification : chemin principal serpentin (DFS biaisé « tout
     droit »), renforts en impasses (détours nécessaires), entrée et
     objectif aux opposés (jamais même ligne ni même colonne).
   - Salle de boss sur le chemin, 1 à 3 pièces avant l'objectif ;
     Sentinelle dans la pièce juste avant le boss.
   - Coffres placés à l'avance dans des salles d'ambiance (quotas).
   - Ennemis par rang ; dojo 1 = roster exact de la spec ; dojos 2-7
     extrapolés et calibrés sur la taille d'équipe fournie.
   - Vérificateur : connexité, chemin entrée→objectif, composition
     exacte, et SIMULATION de faisabilité (joueur raisonnable : détours
     de renfort avant les combats durs, bains quand nécessaire) —
     une carte non faisable est retirée (nouvelle graine).
   ════════════════════════════════════════════════════════════════════ */
(function (global) {
  "use strict";

  /* ── RNG graine (mulberry32) ─────────────────────────────────── */
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rand, arr) { return arr[Math.floor(rand() * arr.length)]; }
  function shuffle(rand, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ── Statistiques d'équipe (spec §5) ─────────────────────────── */
  // 1 membre : 100 PV / Force 10 ; chaque membre ajoute +30 PV max
  // et +6 Force (croissance permanente, plafond 5 résidents).
  function teamStats(teamSize) {
    const t = Math.max(1, Math.min(5, teamSize | 0));
    return { pvMax: 70 + 30 * t, force: 4 + 6 * t };
  }

  /* ── Combat en rounds enchaînés (spec §7, décision du joueur) ── */
  // Assaut équipe = Force × 3 par round. L'ennemi riposte à CHAQUE
  // round, y compris celui où il tombe : PV perdus par round =
  // max(3, Force ennemie − moitié de la Force de l'équipe).
  function combatDamage(teamForce, enemy) {
    const assaut = teamForce * 3;
    const rounds = Math.max(1, Math.ceil(enemy.pv / assaut));
    const perRound = Math.max(3, Math.round(enemy.force - teamForce / 2));
    return { rounds: rounds, perRound: perRound, total: rounds * perRound };
  }

  /* ── Rosters ─────────────────────────────────────────────────── */
  // Dojo 1 : roster DÉFINITIF de la spec (PV / Force).
  const ROSTER_DOJO1 = {
    eleve: [
      { dex: 56, name: "Férosinge", pv: 20, force: 12 },
      { dex: 261, name: "Medhyèna", pv: 20, force: 14 },
      { dex: 302, name: "Ténéfix", pv: 20, force: 17 },
      { dex: 198, name: "Cornèbre", pv: 20, force: 20 },
      { dex: 262, name: "Grahyèna", pv: 20, force: 23 }
    ],
    confirme: [
      { dex: 57, name: "Colossinge", pv: 35, force: 26 },
      { dex: 297, name: "Hariyama", pv: 35, force: 30 },
      { dex: 229, name: "Démolosse", pv: 35, force: 34 }
    ],
    sentinelle: { dex: 248, name: "Tyranocif", pv: 35, force: 38 },
    gardien: { dex: 67, name: "Machopeur", pv: 60, force: 42 }
  };
  // Dojos 2-7 : pools d'espèces (Combat / Ténèbres, Gén. 1-3, planches
  // HGSS branchées) ; les chiffres sont calculés par enemyStats().
  const POOLS = {
    eleve: [
      { dex: 56, name: "Férosinge" }, { dex: 261, name: "Medhyèna" },
      { dex: 302, name: "Ténéfix" }, { dex: 198, name: "Cornèbre" },
      { dex: 262, name: "Grahyèna" }, { dex: 296, name: "Makuhita" },
      { dex: 236, name: "Debugant" }, { dex: 307, name: "Méditikka" }
    ],
    confirme: [
      { dex: 57, name: "Colossinge" }, { dex: 297, name: "Hariyama" },
      { dex: 229, name: "Démolosse" }, { dex: 248, name: "Tyranocif" },
      { dex: 106, name: "Kicklee" }, { dex: 107, name: "Tygnon" },
      { dex: 257, name: "Braségali" }, { dex: 308, name: "Charmina" },
      { dex: 214, name: "Scarhino" }
    ],
    sentinelle: [
      { dex: 248, name: "Tyranocif" }, { dex: 229, name: "Démolosse" },
      { dex: 297, name: "Hariyama" }
    ],
    gardien: [
      null, null,
      { dex: 106, name: "Kicklee" }, { dex: 107, name: "Tygnon" },
      { dex: 257, name: "Braségali" }, { dex: 297, name: "Hariyama" },
      { dex: 248, name: "Tyranocif" },
      // Dojo 7 : l'Écho de la colère de Courrousinge (thème proposé) —
      // forme sombre de Tyranocif, nom d'affichage dédié.
      { dex: 248, name: "Écho de la colère" }
    ]
  };
  // Calibrage dojos 2-7 : échelle de travail de la spec (Gardien
  // Force 42 → ~96, PV 60 → ~198), modulée par la taille d'équipe.
  function teamFactor(teamSize) { return 0.6 + 0.1 * Math.max(1, Math.min(5, teamSize | 0)); }
  function enemyStats(n, rank, teamSize, slot, count) {
    if (n === 1) return null; // dojo 1 : roster exact, voir buildEnemies
    const f = teamFactor(teamSize);
    const frac = count > 1 ? slot / (count - 1) : 0; // 0 = le plus faible
    let pv, force;
    if (rank === "eleve") {
      pv = Math.round((18 + n * 6) * f);
      force = Math.round((8 + 5 * n + frac * 6) * f);
    } else if (rank === "confirme") {
      pv = Math.round((30 + n * 12) * f);
      force = Math.round((18 + 7 * n + frac * 8) * f);
    } else if (rank === "sentinelle") {
      pv = Math.round((30 + n * 12) * f);
      force = Math.round((38 + (n - 1) * 9) * f);
    } else { // gardien
      pv = Math.round((60 + (n - 1) * 23) * f);
      force = Math.round((42 + (n - 1) * 9) * f);
    }
    return { pv: pv, force: force };
  }

  /* ── Configurations des 7 dojos (spec §8 + densification §13.1) ─ */
  const DOJO_CFG = {
    1: { size: 5, comp: { entrainement: 4, musculation: 2, combat: 9, soin: 2, ambiance: 5 }, coffres: 2, entreesCible: 12 },
    2: { size: 5, comp: { entrainement: 4, musculation: 2, combat: 11, soin: 2, ambiance: 3 }, coffres: 2, entreesCible: 15 },
    3: { size: 6, comp: { entrainement: 5, musculation: 3, combat: 14, soin: 3, ambiance: 8 }, coffres: 3, entreesCible: 17 },
    4: { size: 6, comp: { entrainement: 5, musculation: 3, combat: 16, soin: 2, ambiance: 7 }, coffres: 3, entreesCible: 19 },
    5: { size: 7, comp: { entrainement: 6, musculation: 4, combat: 20, soin: 3, ambiance: 13 }, coffres: 4, entreesCible: 21 },
    6: { size: 7, comp: { entrainement: 6, musculation: 4, combat: 23, soin: 3, ambiance: 10 }, coffres: 4, entreesCible: 23 },
    7: { size: 8, comp: { entrainement: 8, musculation: 5, combat: 28, soin: 4, ambiance: 16 }, coffres: 5, entreesCible: 25 }
  };

  /* ── Grille : utilitaires ────────────────────────────────────── */
  function rc(size, i) { return { r: Math.floor(i / size), c: i % size }; }
  function idx(size, r, c) { return r * size + c; }
  function neighbors(size, i) {
    const p = rc(size, i), out = [];
    if (p.r > 0) out.push(i - size);
    if (p.r < size - 1) out.push(i + size);
    if (p.c > 0) out.push(i - 1);
    if (p.c < size - 1) out.push(i + 1);
    return out;
  }
  function edgeKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }

  // Arbre couvrant par DFS randomisé avec biais « tout droit »
  // réglable : produit des couloirs en serpentin (densification
  // §13.1) ; un biais faible donne un arbre plus touffu, donc un
  // chemin principal plus court.
  function spanningTree(size, start, rand, bias) {
    const total = size * size;
    const visited = new Array(total).fill(false);
    const edges = new Set();
    const stack = [{ i: start, dir: null }];
    visited[start] = true;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const ns = neighbors(size, top.i).filter(function (j) { return !visited[j]; });
      if (!ns.length) { stack.pop(); continue; }
      let next = null;
      if (top.dir !== null && rand() < bias) {
        const p = rc(size, top.i);
        const cand = idx(size, p.r + top.dir.r, p.c + top.dir.c);
        if (ns.indexOf(cand) >= 0) next = cand;
      }
      if (next === null) next = pick(rand, ns);
      visited[next] = true;
      edges.add(edgeKey(top.i, next));
      const a = rc(size, top.i), b = rc(size, next);
      stack.push({ i: next, dir: { r: b.r - a.r, c: b.c - a.c } });
    }
    return edges;
  }

  // Plus court chemin (BFS) dans un graphe d'arêtes ouvertes.
  function bfsPath(size, edges, from, to) {
    const prev = new Map(); prev.set(from, -1);
    const q = [from];
    while (q.length) {
      const cur = q.shift();
      if (cur === to) break;
      for (const j of neighbors(size, cur)) {
        if (!prev.has(j) && edges.has(edgeKey(cur, j))) { prev.set(j, cur); q.push(j); }
      }
    }
    if (!prev.has(to)) return null;
    const path = [];
    for (let cur = to; cur !== -1; cur = prev.get(cur)) path.push(cur);
    return path.reverse();
  }
  function bfsDist(size, edges, from) {
    const dist = new Map(); dist.set(from, 0);
    const q = [from];
    while (q.length) {
      const cur = q.shift();
      for (const j of neighbors(size, cur)) {
        if (!dist.has(j) && edges.has(edgeKey(cur, j))) { dist.set(j, dist.get(cur) + 1); q.push(j); }
      }
    }
    return dist;
  }

  /* ── Génération d'une carte (un essai) ───────────────────────── */
  function buildMap(n, teamSize, rand) {
    const cfg = DOJO_CFG[n];
    const size = cfg.size, total = size * size;

    // Entrée : rangée du bas. Objectif : zone haute, jamais aligné.
    const entry = idx(size, size - 1, Math.floor(rand() * size));
    const ep = rc(size, entry);
    const objCands = [];
    for (let i = 0; i < total; i++) {
      const p = rc(size, i);
      if (p.r <= 1 && p.c !== ep.c && p.r !== ep.r) objCands.push(i);
    }
    const objectif = pick(rand, objCands);

    // Chemin principal : on cherche un arbre dont le chemin
    // entrée→objectif (APRÈS boucles) approche la longueur visée —
    // assez long pour serpenter et imposer des détours, assez court
    // pour tenir dans le budget d'entrées utiles du dojo (la cible
    // moins une marge pour les détours de renfort et les bains).
    const desired = cfg.entreesCible - 3;
    let best = null;
    for (let t = 0; t < 24; t++) {
      const bias = [0, 0.25, 0.45, 0.6][t % 4];
      const edges = spanningTree(size, entry, rand, bias);
      const treePath = bfsPath(size, edges, entry, objectif);
      if (!treePath) continue;
      const tPos = new Map(); treePath.forEach(function (room, k) { tPos.set(room, k); });
      // Boucles courtes : ouvertures extra entre pièces PROCHES sur
      // le chemin d'arbre (écart ≤ 2) — jamais de raccourci majeur,
      // l'ordre du chemin (boss, sentinelle) est préservé.
      for (let i = 0; i < total; i++) {
        for (const j of neighbors(size, i)) {
          if (j <= i || edges.has(edgeKey(i, j))) continue;
          if (tPos.has(i) && tPos.has(j) && Math.abs(tPos.get(i) - tPos.get(j)) <= 2 && rand() < 0.3) {
            edges.add(edgeKey(i, j));
          }
        }
      }
      const path = bfsPath(size, edges, entry, objectif);
      if (!path) continue;
      const score = Math.abs(path.length - desired) + (path.length > desired + 3 ? (path.length - desired) * 2 : 0);
      if (!best || score < best.score) best = { edges: edges, path: path, score: score };
      if (path.length >= desired - 2 && path.length <= desired + 2) break;
    }
    if (!best) return null;
    const edges = best.edges, path = best.path;
    const pathSet = new Set(path);
    const pathPos = new Map(); path.forEach(function (room, k) { pathPos.set(room, k); });

    // Degrés (impasses = degré 1 dans le graphe ouvert).
    function degree(i) {
      return neighbors(size, i).filter(function (j) { return edges.has(edgeKey(i, j)); }).length;
    }

    const type = new Array(total).fill(null);
    type[entry] = "entree";
    type[objectif] = "objectif";

    // Boss : sur le chemin, 1 à 3 pièces avant l'objectif.
    const L = path.length;
    const gap = 1 + Math.floor(rand() * 3); // pièces entre boss et objectif
    const bossPos = L - 2 - gap;
    if (bossPos < 3) return null; // chemin trop court : retirage
    const boss = path[bossPos];
    const sentinelle = path[bossPos - 1];
    type[boss] = "boss";

    // Profondeur d'une pièce = position sur le chemin, ou position de
    // son point d'attache + 1 pour les branches.
    const depth = new Map();
    path.forEach(function (room, k) { depth.set(room, k); });
    const distFromPath = bfsDist(size, edges, entry);
    for (let i = 0; i < total; i++) {
      if (!depth.has(i)) {
        // attache = voisin le plus proche du chemin
        let d = Infinity;
        for (const j of neighbors(size, i)) {
          if (edges.has(edgeKey(i, j)) && depth.has(j)) d = Math.min(d, depth.get(j) + 1);
        }
        depth.set(i, d === Infinity ? (distFromPath.get(i) || 0) : d);
      }
    }

    const comp = cfg.comp;
    const free = [];
    for (let i = 0; i < total; i++) if (!type[i]) free.push(i);
    const pathFree = free.filter(function (i) { return pathSet.has(i) && i !== sentinelle; });
    const branchFree = free.filter(function (i) { return !pathSet.has(i); });
    const deadEnds = branchFree.filter(function (i) { return degree(i) === 1; });

    function take(pool, want, into) {
      let n = 0;
      for (const i of pool) {
        if (n >= want) break;
        if (!type[i]) { type[i] = into; n++; }
      }
      return n;
    }
    // 1) Soins : le premier dans le premier tiers du chemin.
    const soinPathPos = Math.max(1, Math.floor(L * (0.22 + rand() * 0.1)));
    let soinDone = 0;
    const soinFirst = path[Math.min(soinPathPos, bossPos - 2)];
    if (soinFirst !== undefined && !type[soinFirst] && soinFirst !== sentinelle) {
      type[soinFirst] = "soin"; soinDone++;
    }
    // Un bain tardif avant le boss, quand le quota le permet :
    // l'équipe doit pouvoir se refaire une santé avant le Gardien.
    if (comp.soin >= 2) {
      const latePos = Math.floor(L * (0.68 + rand() * 0.12));
      const lateRoom = path[Math.min(latePos, bossPos - 2)];
      if (lateRoom !== undefined && !type[lateRoom] && lateRoom !== sentinelle && lateRoom !== soinFirst) {
        type[lateRoom] = "soin"; soinDone++;
      }
    }
    soinDone += take(shuffle(rand, pathFree), comp.soin - soinDone, "soin");
    soinDone += take(shuffle(rand, branchFree), comp.soin - soinDone, "soin");
    // 2) Renforts : le PREMIER entraînement est placé tôt (branche
    //    rattachée au premier quart du chemin, sinon sur le chemin,
    //    au plus tard en position 3) — et le PRÉFIXE du chemin
    //    jusqu'à lui est protégé : aucun combat avant ce premier
    //    renfort, les premiers combats ne se livrent jamais à force
    //    de base. Ensuite : impasses (détours nécessaires),
    //    branches, chemin.
    let done = 0;
    let anchorPos = 3;
    {
      const earlyLimit = Math.max(2, Math.floor(L / 4));
      const earlyBranch = branchFree.filter(function (i) {
        return neighbors(size, i).some(function (j) { return pathSet.has(j) && (pathPos.get(j) || 0) <= earlyLimit && edges.has(edgeKey(i, j)); });
      });
      const earlyPath = pathFree.filter(function (i) { return (pathPos.get(i) || 0) >= 1 && (pathPos.get(i) || 0) <= earlyLimit; });
      const earlyPool = shuffle(rand, earlyBranch).concat(shuffle(rand, earlyPath));
      const before = new Set();
      for (let i = 0; i < total; i++) if (type[i] === "entrainement") before.add(i);
      done = take(earlyPool, 1, "entrainement");
      if (!done) {
        // Repli garanti : une des trois premières pièces du chemin.
        for (let k = 1; k <= 3 && !done; k++) {
          const room = path[k];
          if (room !== undefined && !type[room] && room !== sentinelle) { type[room] = "entrainement"; done = 1; }
        }
      }
      if (done) {
        for (let i = 0; i < total; i++) {
          if (type[i] === "entrainement" && !before.has(i)) {
            if (pathPos.has(i)) anchorPos = pathPos.get(i);
            else {
              for (const j of neighbors(size, i)) if (pathPos.has(j)) anchorPos = Math.min(anchorPos, pathPos.get(j));
            }
          }
        }
      }
    }
    const protectedPrefix = new Set();
    for (let k = 1; k <= anchorPos + 1 && k < L; k++) protectedPrefix.add(path[k]);
    done += take(shuffle(rand, deadEnds), comp.entrainement - done, "entrainement");
    done += take(shuffle(rand, branchFree), comp.entrainement - done, "entrainement");
    done += take(shuffle(rand, pathFree), comp.entrainement - done, "entrainement");
    done = take(shuffle(rand, deadEnds), comp.musculation, "musculation");
    done += take(shuffle(rand, branchFree), comp.musculation - done, "musculation");
    done += take(shuffle(rand, pathFree), comp.musculation - done, "musculation");
    // 3) Combats : chemin d'abord (la Sentinelle est une salle de
    //    combat), puis branches — jamais dans le préfixe protégé
    //    (sauf repli ultime si le quota l'exige).
    type[sentinelle] = "combat";
    const pathCombatPool = pathFree.filter(function (i) { return !protectedPrefix.has(i); });
    done = 1 + take(shuffle(rand, pathCombatPool), comp.combat - 1, "combat");
    done += take(shuffle(rand, branchFree), comp.combat - done, "combat");
    done += take(shuffle(rand, free), comp.combat - done, "combat");
    // 4) Le reste : ambiance.
    for (let i = 0; i < total; i++) if (!type[i]) type[i] = "ambiance";

    // Coffres : salles d'ambiance, de préférence impasses / profondes.
    const amb = [];
    for (let i = 0; i < total; i++) if (type[i] === "ambiance") amb.push(i);
    amb.sort(function (a, b) {
      const da = (degree(a) === 1 ? 0 : 1) + (depth.get(a) || 0) * -0.01;
      const db = (degree(b) === 1 ? 0 : 1) + (depth.get(b) || 0) * -0.01;
      return da - db;
    });
    const chestRooms = shuffle(rand, amb.slice(0, Math.max(cfg.coffres, Math.ceil(amb.length / 2)))).slice(0, cfg.coffres);
    // Contenus : le fragment d'histoire du dojo dans le coffre le plus
    // profond ; les autres tournent souffle → réserve → potins.
    chestRooms.sort(function (a, b) { return (depth.get(b) || 0) - (depth.get(a) || 0); });
    const cycle = ["souffle", "reserve", "potins"];
    const chestContent = new Map();
    chestRooms.forEach(function (room, k) {
      chestContent.set(room, k === 0 ? "fragment" : cycle[(k - 1) % cycle.length]);
    });

    // Ennemis : rangs par profondeur croissante.
    const combatRooms = [];
    for (let i = 0; i < total; i++) if (type[i] === "combat") combatRooms.push(i);
    combatRooms.sort(function (a, b) { return (depth.get(a) || 0) - (depth.get(b) || 0); });
    const enemies = new Map();
    buildEnemies(n, teamSize, rand, combatRooms, sentinelle, boss, enemies);

    const rooms = [];
    for (let i = 0; i < total; i++) {
      const room = { i: i, type: type[i] };
      if (enemies.has(i)) room.enemy = enemies.get(i);
      if (chestContent.has(i)) room.chest = chestContent.get(i);
      rooms.push(room);
    }
    return {
      n: n, size: size, rooms: rooms,
      edges: Array.from(edges),
      entry: entry, boss: boss, objectif: objectif, sentinelle: sentinelle,
      pathLen: L, cfg: { coffres: cfg.coffres, entreesCible: cfg.entreesCible, comp: cfg.comp }
    };
  }

  function buildEnemies(n, teamSize, rand, combatRooms, sentinelle, boss, enemies) {
    const others = combatRooms.filter(function (i) { return i !== sentinelle; });
    // Répartition : ~60 % d'élèves, le reste de confirmés (dojo 1 :
    // 5 élèves, 3 confirmés, 1 sentinelle — le roster de la spec).
    let nEleve, nConf;
    if (n === 1) { nEleve = 5; nConf = 3; }
    else { nEleve = Math.ceil(others.length * 0.6); nConf = others.length - nEleve; }
    if (n === 1) {
      const el = shuffle(rand, ROSTER_DOJO1.eleve);
      const cf = shuffle(rand, ROSTER_DOJO1.confirme);
      others.forEach(function (room, k) {
        if (k < nEleve) enemies.set(room, Object.assign({ rank: "eleve" }, el[k % el.length]));
        else enemies.set(room, Object.assign({ rank: "confirme" }, cf[(k - nEleve) % cf.length]));
      });
      enemies.set(sentinelle, Object.assign({ rank: "sentinelle" }, ROSTER_DOJO1.sentinelle));
      enemies.set(boss, Object.assign({ rank: "gardien" }, ROSTER_DOJO1.gardien));
      return;
    }
    const elPool = shuffle(rand, POOLS.eleve);
    const cfPool = shuffle(rand, POOLS.confirme);
    others.forEach(function (room, k) {
      if (k < nEleve) {
        const s = enemyStats(n, "eleve", teamSize, k, nEleve);
        enemies.set(room, { rank: "eleve", dex: elPool[k % elPool.length].dex, name: elPool[k % elPool.length].name, pv: s.pv, force: s.force });
      } else {
        const s = enemyStats(n, "confirme", teamSize, k - nEleve, nConf);
        enemies.set(room, { rank: "confirme", dex: cfPool[(k - nEleve) % cfPool.length].dex, name: cfPool[(k - nEleve) % cfPool.length].name, pv: s.pv, force: s.force });
      }
    });
    const ss = enemyStats(n, "sentinelle", teamSize, 0, 1);
    const sp = pick(rand, POOLS.sentinelle);
    enemies.set(sentinelle, { rank: "sentinelle", dex: sp.dex, name: sp.name, pv: ss.pv, force: ss.force });
    const gs = enemyStats(n, "gardien", teamSize, 0, 1);
    const gp = POOLS.gardien[n];
    enemies.set(boss, { rank: "gardien", dex: gp.dex, name: gp.name, pv: gs.pv, force: gs.force });
  }

  /* ── VÉRIFICATEUR ────────────────────────────────────────────── */
  // Simulation du « joueur raisonnable » : il suit le chemin
  // principal, fait les détours de renfort accessibles avant les
  // combats durs, et se soigne aux bains rencontrés quand il le faut.
  // Renvoie { ok, problems, sim: { points, pvEnd, combats } }.
  function simulate(map, teamSize) {
    const size = map.size;
    const edges = new Set(map.edges);
    const base = teamStats(teamSize);
    let pvMax = base.pvMax, force = base.force, pv = pvMax;
    let points = 0; // entrées utiles consommées (premières visites + bains)
    const visited = new Set();
    const usedBoost = new Set();
    const bainRooms = map.rooms.filter(function (r) { return r.type === "soin"; }).map(function (r) { return r.i; });
    const visitedBains = [];
    let combats = 0;

    const path = bfsPath(size, edges, map.entry, map.objectif);
    if (!path) return { ok: false, problems: ["aucun chemin entrée→objectif"] };
    const pathSet = new Set(path);

    function visit(i) { if (!visited.has(i)) { visited.add(i); points++; } }
    function detoursAvailable() {
      // Pièces hors chemin reliées à une pièce déjà visitée.
      const out = [];
      for (const r of map.rooms) {
        if (visited.has(r.i) || pathSet.has(r.i)) continue;
        const linked = neighbors(size, r.i).some(function (j) { return visited.has(j) && edges.has(edgeKey(r.i, j)); });
        if (linked) out.push(r);
      }
      return out;
    }
    function applyRoom(r) {
      if (r.type === "entrainement" && !usedBoost.has(r.i)) { usedBoost.add(r.i); force += 5; }
      else if (r.type === "musculation" && !usedBoost.has(r.i)) { usedBoost.add(r.i); pvMax += 25; pv += 25; }
      else if (r.type === "soin" && visitedBains.indexOf(r.i) < 0) visitedBains.push(r.i);
    }
    function leadsToRenfort(fromRoom) {
      // Un renfort inutilisé est-il atteignable depuis cette pièce en
      // ne traversant que des salles sans combat ?
      const seen = new Set([fromRoom.i]);
      const q = [fromRoom.i];
      while (q.length) {
        const cur = q.shift();
        const r = map.rooms[cur];
        if (cur !== fromRoom.i && (r.type === "entrainement" || r.type === "musculation") && !usedBoost.has(cur)) return true;
        for (const j of neighbors(size, cur)) {
          if (seen.has(j) || visited.has(j) || !edges.has(edgeKey(cur, j))) continue;
          if (map.rooms[j].type === "combat" || map.rooms[j].type === "boss") continue;
          seen.add(j); q.push(j);
        }
      }
      return false;
    }
    function applyDetours() {
      // Le joueur raisonnable explore les salles sûres accessibles
      // (renforts, bains, couloirs d'ambiance) ; il livre aussi un
      // combat de branche survivable quand il débloque un renfort.
      let changed = true;
      while (changed) {
        changed = false;
        for (const r of detoursAvailable()) {
          if (r.type === "combat") continue;
          visit(r.i); applyRoom(r); changed = true;
        }
        if (changed) continue;
        for (const r of detoursAvailable()) {
          if (r.type !== "combat" || !r.enemy) continue;
          if (!leadsToRenfort(r)) continue;
          if (!survivable(r.enemy)) continue;
          visit(r.i); fight(r.enemy); changed = true; break;
        }
      }
    }
    function survivable(enemy) { return pv - combatDamage(force, enemy).total >= 1; }
    // Préparation « joueur raisonnable » avant un combat du chemin :
    // les salles sûres accessibles sont explorées d'office (c'est le
    // cœur du jeu : s'entraîner et se muscler AVANT les combats
    // durs), puis bain si les PV ne suffisent pas ou sont bas.
    function prepareFor(enemy) {
      applyDetours();
      if (survivable(enemy) && pv >= pvMax * 0.4) return true;
      if (visitedBains.length && pv < pvMax) {
        pv = pvMax; points++; // un bain = 1 point d'exploration
        applyDetours();
      }
      return survivable(enemy);
    }
    function fight(enemy) {
      const dmg = combatDamage(force, enemy).total;
      pv -= dmg; combats++;
      return pv >= 1;
    }

    visit(map.entry);
    for (let k = 1; k < path.length; k++) {
      const room = map.rooms[path[k]];
      if (room.type === "combat" || room.type === "boss") {
        if (!prepareFor(room.enemy)) {
          return { ok: false, problems: ["combat infaisable avant la pièce " + (room.i + 1) + " (" + (room.enemy ? room.enemy.name : "?") + ")"], sim: { points: points, pvEnd: pv, combats: combats } };
        }
        visit(room.i);
        if (!fight(room.enemy)) {
          return { ok: false, problems: ["équipe tombée à la pièce " + (room.i + 1)], sim: { points: points, pvEnd: pv, combats: combats } };
        }
      } else {
        visit(room.i);
        if (room.type === "entrainement" && !usedBoost.has(room.i)) { usedBoost.add(room.i); force += 5; }
        if (room.type === "musculation" && !usedBoost.has(room.i)) { usedBoost.add(room.i); pvMax += 25; pv += 25; }
        if (room.type === "soin" && visitedBains.indexOf(room.i) < 0) visitedBains.push(room.i);
      }
    }
    // Budget d'entrées utiles : la simulation ne doit pas exploser la
    // cible du dojo (marge ×1.6 — la réserve se constitue sur ~1 mois).
    const budget = Math.round(map.cfg.entreesCible * 1.6);
    if (points > budget) {
      return { ok: false, problems: ["budget d'entrées utiles dépassé : " + points + " > " + budget], sim: { points: points, pvEnd: pv, combats: combats } };
    }
    return { ok: true, problems: [], sim: { points: points, pvEnd: pv, combats: combats } };
  }

  function verifyMap(map, teamSize) {
    const problems = [];
    const size = map.size, total = size * size;
    const edges = new Set(map.edges);
    if (!map.rooms || map.rooms.length !== total) problems.push("nombre de pièces incorrect");
    // Connexité complète
    const dist = bfsDist(size, edges, map.entry);
    if (dist.size !== total) problems.push("connexité incomplète : " + dist.size + "/" + total);
    // Chemin entrée → objectif
    const path = bfsPath(size, edges, map.entry, map.objectif);
    if (!path) problems.push("pas de chemin entrée→objectif");
    // Géométrie aux opposés
    const ep = rc(size, map.entry), op = rc(size, map.objectif);
    if (ep.c === op.c || ep.r === op.r) problems.push("entrée et objectif alignés");
    // Boss : sur le chemin, 1 à 3 pièces avant l'objectif
    if (path) {
      const bi = path.indexOf(map.boss), oi = path.indexOf(map.objectif);
      if (bi < 0) problems.push("boss hors du chemin principal");
      else {
        const between = oi - bi - 1;
        if (between < 1 || between > 3) problems.push("boss à " + between + " pièces de l'objectif (attendu 1-3)");
      }
      const si = path.indexOf(map.sentinelle);
      if (si !== bi - 1) problems.push("sentinelle pas juste avant le boss");
    }
    // Composition exacte
    const counts = {};
    for (const r of map.rooms) counts[r.type] = (counts[r.type] || 0) + 1;
    const want = Object.assign({ entree: 1, boss: 1, objectif: 1 }, map.cfg.comp);
    for (const t of Object.keys(want)) {
      if ((counts[t] || 0) !== want[t]) problems.push("composition " + t + " : " + (counts[t] || 0) + " ≠ " + want[t]);
    }
    // Coffres : quota, uniquement en ambiance, fragment présent
    const chests = map.rooms.filter(function (r) { return r.chest; });
    if (chests.length !== map.cfg.coffres) problems.push("coffres : " + chests.length + " ≠ " + map.cfg.coffres);
    if (chests.some(function (r) { return r.type !== "ambiance"; })) problems.push("coffre hors salle d'ambiance");
    if (!chests.some(function (r) { return r.chest === "fragment"; })) problems.push("aucun coffre à fragment");
    // Ennemis : toutes les salles de combat + le boss en ont un
    for (const r of map.rooms) {
      if ((r.type === "combat" || r.type === "boss") && !r.enemy) problems.push("ennemi manquant pièce " + (r.i + 1));
      if (r.enemy && !(r.enemy.pv > 0 && r.enemy.force > 0)) problems.push("ennemi invalide pièce " + (r.i + 1));
    }
    if (problems.length) return { ok: false, problems: problems };
    // Faisabilité simulée
    const sim = simulate(map, teamSize);
    if (!sim.ok) return { ok: false, problems: sim.problems, sim: sim.sim };
    return { ok: true, problems: [], sim: sim.sim };
  }

  /* ── Point d'entrée : génère jusqu'à obtenir une carte faisable ─ */
  function generateDojo(n, teamSize, seed) {
    if (!DOJO_CFG[n]) throw new Error("dojo inconnu : " + n);
    let lastProblems = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      const rand = rng((seed >>> 0) + attempt * 7919 + n * 104729);
      const map = buildMap(n, teamSize, rand);
      if (!map) { lastProblems = ["construction impossible"]; continue; }
      const v = verifyMap(map, teamSize);
      if (v.ok) { map.attempts = attempt + 1; map.sim = v.sim; return map; }
      lastProblems = v.problems;
    }
    throw new Error("aucune carte faisable après 80 essais (dojo " + n + ", équipe " + teamSize + ") : " + (lastProblems || []).join(" ; "));
  }

  const api = {
    DOJO_CFG: DOJO_CFG, ROSTER_DOJO1: ROSTER_DOJO1,
    teamStats: teamStats, combatDamage: combatDamage,
    generateDojo: generateDojo, verifyMap: verifyMap, buildMap: buildMap,
    neighbors: neighbors, edgeKey: edgeKey, bfsPath: bfsPath, rc: rc, idx: idx
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DojoGen = api;
})(typeof window !== "undefined" ? window : globalThis);
